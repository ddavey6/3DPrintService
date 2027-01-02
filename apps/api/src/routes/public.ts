import {
  FILE_RETENTION_DAYS,
  LOW_STOCK_THRESHOLD_G,
  MAX_FILES_PER_QUOTE,
  MAX_UPLOAD_BYTES,
  PICKUP_ADDRESS_RELEASE_STATUSES,
  calculateQuote,
  classifyProductAvailability,
  computeBcSupplyDateIso,
  formatCad,
  modelDimensionsSchema,
  parseSlicerFile,
  publicPickupRequestSchema,
  publicPromoValidateSchema,
  publicQuoteAcceptSchema,
  publicQuoteRequestSchema,
  quoteCalculationInputSchema,
  shouldReleasePickupAddress,
  toCustomerFriendlyStatus,
  toPublicBusinessSettings,
  validateExternalModelUrl,
  validateUploadedModelFile,
  type OrderStatus,
  type PricingRules,
  type PromoRuleSnapshot,
  type QuoteCalculationResult,
} from '@cv3dp/core';
import { Hono } from 'hono';
import type { HonoEnv } from '../types.ts';
import {
  encryptToken,
  generateRandomHex,
  generateRandomToken,
  getClientIp,
  getRequiredSessionSecret,
  hashIp,
  maskEmail,
  sha256Hex,
  sha256HexBytes,
} from '../lib/crypto.ts';
import { notifyAdminEvent, notifyCustomerOrderEvent } from '../lib/notifications.ts';
import { resolvePromoCodeForPublic } from '../lib/promo.ts';
import { checkRateLimit } from '../lib/rate-limit.ts';
import { ensureSeeded, getActivePricingVersion, getBusinessSettings, writeAuditLog } from '../lib/seed.ts';
import { computeInventoryAndPrinterChecks, resolveEffectiveStockStatus } from '../lib/stock-matching.ts';
import { resolveFileStorage } from '../lib/storage.ts';
import { verifyTurnstileToken } from '../lib/turnstile.ts';
import { loadOrderPayments } from './orders.ts';

export const publicRoutes = new Hono<HonoEnv>();

publicRoutes.use('*', async (c, next) => {
  await ensureSeeded(c.env);
  await next();
});

publicRoutes.get('/config', async (c) => {
  const [settings, activePricing, printersResult] = await Promise.all([
    getBusinessSettings(c.env.DB),
    getActivePricingVersion(c.env.DB),
    c.env.DB.prepare(
      `SELECT code, name, model,
              build_volume_single_x, build_volume_single_y, build_volume_single_z,
              build_volume_dual_x, build_volume_dual_y, build_volume_dual_z,
              is_enclosed, max_nozzle_temp_c, max_chamber_temp_c, ams_model,
              supported_materials_json, notes
       FROM printers
       ORDER BY id ASC`,
    ).all<{
      code: string;
      name: string;
      model: string;
      build_volume_single_x: number;
      build_volume_single_y: number;
      build_volume_single_z: number;
      build_volume_dual_x: number | null;
      build_volume_dual_y: number | null;
      build_volume_dual_z: number | null;
      is_enclosed: number;
      max_nozzle_temp_c: number;
      max_chamber_temp_c: number;
      ams_model: string | null;
      supported_materials_json: string;
      notes: string;
    }>(),
  ]);

  const publicSettings = toPublicBusinessSettings(settings);
  const publicRules: PricingRules = {
    ...activePricing.rules,
    materials: activePricing.rules.materials.filter((m) => m.active),
  };

  const printers = (printersResult.results ?? []).map((p) => ({
    code: p.code,
    name: p.name,
    model: p.model,
    buildVolumeSingle: {
      x: p.build_volume_single_x,
      y: p.build_volume_single_y,
      z: p.build_volume_single_z,
    },
    buildVolumeDual:
      p.build_volume_dual_x !== null && p.build_volume_dual_y !== null && p.build_volume_dual_z !== null
        ? { x: p.build_volume_dual_x, y: p.build_volume_dual_y, z: p.build_volume_dual_z }
        : null,
    isEnclosed: p.is_enclosed === 1,
    maxNozzleTempC: p.max_nozzle_temp_c,
    maxChamberTempC: p.max_chamber_temp_c,
    amsModel: p.ams_model,
    supportedMaterials: JSON.parse(p.supported_materials_json) as string[],
    notes: p.notes,
  }));

  const turnstileSiteKey = c.env.TURNSTILE_SITE_KEY?.trim() ?? '';
  const turnstileBypass =
    (c.env.ENVIRONMENT === 'local' && c.env.TURNSTILE_BYPASS_LOCAL === 'true') ||
    (c.env.ENVIRONMENT === 'staging' &&
      Boolean(c.env.SITE_ACCESS_PASSWORD?.trim()) &&
      !c.env.TURNSTILE_SECRET_KEY?.trim());

  const storage = resolveFileStorage(c.env);
  c.header('Cache-Control', 'public, max-age=30');
  return c.json({
    business: publicSettings,
    pricing: {
      versionNumber: activePricing.versionNumber,
      rules: publicRules,
    },
    printers,
    features: {
      directFileUploadsEnabled: storage !== null,
      storageProvider: storage?.provider ?? 'unconfigured',
      maxUploadBytes: MAX_UPLOAD_BYTES,
      maxFilesPerQuote: MAX_FILES_PER_QUOTE,
      liveSpoolInventoryEnabled: true,
      turnstileEnabled: Boolean(turnstileSiteKey) && !turnstileBypass,
      turnstileSiteKey: turnstileBypass ? '' : turnstileSiteKey,
    },
  });
});

publicRoutes.get('/catalogue', async (c) => {
  const materialFilter = c.req.query('material')?.trim() || '';
  const availabilityFilter = c.req.query('availability')?.trim() || 'all';
  const search = c.req.query('q')?.trim().toLowerCase() || '';

  const [activePricing, rowsResult] = await Promise.all([
    getActivePricingVersion(c.env.DB),
    c.env.DB.prepare(
      `SELECT p.id, p.manufacturer, p.material_code, p.material_type, p.product_name,
              p.colour_name, p.colour_code, p.swatch_hex, p.swatch_hexes_json,
              p.nominal_weight_g, p.format, p.characteristics,
              p.printer_compatibility_json, p.ams_compatible, p.special_orderable, p.is_active,
              COALESCE(SUM(CASE WHEN s.status = 'active' THEN s.remaining_g ELSE 0 END), 0) as physical_g,
              COALESCE(SUM(CASE WHEN s.status = 'active' THEN s.reserved_g ELSE 0 END), 0) as reserved_g
       FROM filament_products p
       LEFT JOIN spools s ON s.product_id = p.id AND s.status = 'active'
       WHERE p.is_active = 1
         AND LOWER(p.colour_name) NOT LIKE '%support%'
         AND LOWER(p.product_name) NOT LIKE '%support%'
         AND UPPER(p.material_type) != 'PVA'
       GROUP BY p.id
       ORDER BY (COALESCE(SUM(CASE WHEN s.status = 'active' THEN s.remaining_g - s.reserved_g ELSE 0 END), 0) > 0) DESC,
                p.material_code ASC, p.manufacturer ASC, p.colour_name ASC`,
    ).all<{
      id: number;
      manufacturer: string;
      material_code: string;
      material_type: string;
      product_name: string;
      colour_name: string;
      colour_code: string;
      swatch_hex: string;
      swatch_hexes_json: string;
      nominal_weight_g: number;
      format: string;
      characteristics: string;
      printer_compatibility_json: string;
      ams_compatible: number;
      special_orderable: number;
      is_active: number;
      physical_g: number;
      reserved_g: number;
    }>(),
  ]);

  const rateMap = new Map(
    activePricing.rules.materials.map((m) => [m.code, m]),
  );

  let items = (rowsResult.results ?? []).map((row) => {
    const rate = rateMap.get(row.material_code);
    const avail = classifyProductAvailability({
      isActive: row.is_active === 1,
      specialOrderable: row.special_orderable === 1,
      physicalGrams: Number(row.physical_g || 0),
      reservedGrams: Number(row.reserved_g || 0),
      lowStockThresholdG: LOW_STOCK_THRESHOLD_G,
    });
    const isSpecial = avail.status === 'special_order';
    const isLimited = avail.status === 'limited_stock';
    const turnaroundMinDays = isSpecial
      ? activePricing.rules.specialOrderMinDays
      : isLimited
        ? activePricing.rules.inStockMinDays
        : activePricing.rules.inStockMinDays;
    const turnaroundMaxDays = isSpecial
      ? activePricing.rules.specialOrderMaxDays
      : activePricing.rules.inStockMaxDays;

    return {
      id: row.id,
      manufacturer: row.manufacturer,
      materialCode: row.material_code,
      materialType: row.material_type,
      materialName: rate?.name ?? row.product_name,
      productName: row.product_name,
      colourName: row.colour_name,
      colourCode: row.colour_code,
      swatchHex: row.swatch_hex,
      swatchHexes: JSON.parse(row.swatch_hexes_json) as string[],
      nominalWeightG: row.nominal_weight_g,
      format: row.format,
      characteristics: row.characteristics,
      printerCompatibility: JSON.parse(row.printer_compatibility_json) as string[],
      amsCompatible: row.ams_compatible === 1,
      specialOrderable: row.special_orderable === 1,
      ratePer100gCents: rate?.ratePer100gCents ?? 1200,
      availabilityStatus: avail.status,
      availableGrams: avail.availableGrams,
      turnaroundMinDays,
      turnaroundMaxDays,
    };
  });

  if (materialFilter) {
    items = items.filter((item) => item.materialCode === materialFilter);
  }
  if (availabilityFilter === 'in_stock') {
    items = items.filter(
      (item) => item.availabilityStatus === 'in_stock' || item.availabilityStatus === 'limited_stock',
    );
  } else if (availabilityFilter === 'special_order') {
    items = items.filter((item) => item.availabilityStatus === 'special_order');
  }
  if (search) {
    items = items.filter(
      (item) =>
        item.colourName.toLowerCase().includes(search) ||
        item.manufacturer.toLowerCase().includes(search) ||
        item.productName.toLowerCase().includes(search) ||
        item.materialName.toLowerCase().includes(search) ||
        item.colourCode.toLowerCase().includes(search),
    );
  }

  c.header('Cache-Control', 'public, max-age=15');
  return c.json({
    pricingVersionNumber: activePricing.versionNumber,
    count: items.length,
    items,
  });
});

publicRoutes.post('/promo/validate', async (c) => {
  const ipSalt = getRequiredSessionSecret(c.env);
  const ipH = await hashIp(c.req.raw, ipSalt);
  const rl = await checkRateLimit(c.env.DB, `promo_validate:${ipH}`, 30, 60);
  if (!rl.allowed) {
    return c.json({ error: 'Too many discount code checks. Please wait a moment.' }, 429);
  }

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }

  const parsed = publicPromoValidateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ valid: false, error: 'Enter a valid discount code.' }, 400);
  }

  const resolved = await resolvePromoCodeForPublic(c.env.DB, parsed.data.code);
  if (!resolved.valid) {
    return c.json({ valid: false, error: resolved.error }, 404);
  }

  return c.json({
    valid: true,
    code: resolved.snapshot.code,
    discountType: resolved.snapshot.discountType,
    summary: resolved.summary,
  });
});

publicRoutes.post('/estimate', async (c) => {
  const ipSalt = getRequiredSessionSecret(c.env);
  const ipH = await hashIp(c.req.raw, ipSalt);
  const rl = await checkRateLimit(c.env.DB, `estimate:${ipH}`, 60, 60);
  if (!rl.allowed) {
    return c.json({ error: 'Too many estimate requests. Please wait a moment.' }, 429);
  }

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }

  const parsed = quoteCalculationInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      { error: 'Invalid estimate parameters.', issues: parsed.error.flatten().fieldErrors },
      400,
    );
  }

  if (parsed.data.cadDesignHours > 0) {
    return c.json({ error: 'Custom CAD design is not offered.' }, 400);
  }

  let resolvedPromo: { code: string; summary: string; snapshot: PromoRuleSnapshot } | null = null;
  let promoError: string | null = null;
  if (parsed.data.promoCode && parsed.data.promoCode.trim()) {
    const check = await resolvePromoCodeForPublic(c.env.DB, parsed.data.promoCode);
    if (check.valid) {
      resolvedPromo = {
        code: check.snapshot.code,
        summary: check.summary,
        snapshot: check.snapshot,
      };
    } else {
      promoError = check.error;
    }
  }

  const activePricing = await getActivePricingVersion(c.env.DB);
  const filamentProductIds = parsed.data.plates.flatMap((p) =>
    p.filaments.map((f) => (typeof f.productId === 'number' && f.productId > 0 ? f.productId : null)),
  );
  const hasSpecificColourOrVariant = parsed.data.plates.some((p) =>
    p.filaments.some((f) => Boolean(f.productId) || Boolean(f.colourName?.trim())),
  );

  let effectiveStockStatus = parsed.data.stockStatus;
  let overallStockStatus: 'in_stock' | 'insufficient_stock' | 'special_order' = parsed.data.stockStatus;
  let inventoryChecks: Awaited<ReturnType<typeof computeInventoryAndPrinterChecks>>['inventoryChecks'] = [];
  if (hasSpecificColourOrVariant) {
    const checks = await computeInventoryAndPrinterChecks(
      c.env.DB,
      parsed.data,
      activePricing.rules,
      filamentProductIds,
    );
    inventoryChecks = checks.inventoryChecks;
    overallStockStatus = checks.overallStockStatus;
    effectiveStockStatus = resolveEffectiveStockStatus(
      parsed.data.stockStatus,
      checks.overallStockStatus,
      parsed.data.specialOrders,
    );
  }

  // Public endpoint always produces non-binding instant_estimate and ignores client-supplied manual discounts.
  const estimate = calculateQuote(
    {
      ...parsed.data,
      discountPercent: 0,
      discountFixedCents: 0,
      manualAdjustmentCents: 0,
      manualAdjustmentReason: '',
      promoRule: resolvedPromo?.snapshot ?? null,
      stockStatus: effectiveStockStatus,
      classification: 'instant_estimate',
    },
    activePricing.rules,
  );

  return c.json({
    pricingVersionNumber: activePricing.versionNumber,
    estimate,
    appliedPromo: resolvedPromo
      ? { code: resolvedPromo.code, summary: resolvedPromo.summary }
      : null,
    promoError,
    overallStockStatus,
    inventoryChecks: inventoryChecks.map((ck) => ({
      plateIndex: ck.plateIndex,
      plateName: ck.plateName,
      materialCode: ck.materialCode,
      colourName: ck.colourName,
      matchedProductId: ck.matchedProductId,
      matchedProductName: ck.matchedProductName,
      estimatedGrams: ck.estimatedGrams,
      requiredGrams: ck.requiredGrams,
      aggregatedRequiredGrams: ck.aggregatedRequiredGrams,
      shortfallGrams: ck.shortfallGrams,
      status: ck.status,
      requiresVariantSelection: ck.requiresVariantSelection,
    })),
  });
});

publicRoutes.post('/quotes', async (c) => {
  const ipSalt = getRequiredSessionSecret(c.env);
  const ipH = await hashIp(c.req.raw, ipSalt);
  const rl = await checkRateLimit(c.env.DB, `quote_submit:${ipH}`, 10, 3600);
  if (!rl.allowed) {
    return c.json(
      { error: 'Hourly quote submission limit reached. Please try again later.' },
      429,
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }

  const parsed = publicQuoteRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      {
        error: 'Please check the highlighted quote request fields.',
        issues: parsed.error.flatten().fieldErrors,
      },
      400,
    );
  }

  const data = parsed.data;
  if ((data.estimateInput?.cadDesignHours ?? 0) > 0) {
    return c.json({ error: 'Custom CAD design is not offered.' }, 400);
  }
  const turnstileCheck = await verifyTurnstileToken(
    data.turnstileToken,
    getClientIp(c.req.raw),
    c.env,
  );
  if (!turnstileCheck.success) {
    return c.json({ error: turnstileCheck.error ?? 'Bot verification failed.' }, 400);
  }

  const urlCheck = validateExternalModelUrl(data.externalModelUrl);
  if (!urlCheck.valid) {
    return c.json({ error: urlCheck.error ?? 'Invalid model URL.' }, 400);
  }

  const rawPromoCode = (data.promoCode || data.estimateInput?.promoCode || '').trim();
  let resolvedPromoRowId: number | null = null;
  let resolvedPromoSnapshot: PromoRuleSnapshot | null = null;
  if (rawPromoCode) {
    const promoCheck = await resolvePromoCodeForPublic(c.env.DB, rawPromoCode);
    if (!promoCheck.valid) {
      return c.json({ error: promoCheck.error }, 400);
    }
    resolvedPromoRowId = promoCheck.row.id;
    resolvedPromoSnapshot = promoCheck.snapshot;
  }

  const activePricing = await getActivePricingVersion(c.env.DB);
  let estimate: QuoteCalculationResult | null = null;
  let reviewedInputJson: string | null = null;
  let storedKnownGrams: number | null = data.knownGrams ?? null;
  let storedKnownMinutes: number | null =
    data.knownPrintMinutes !== undefined ? Math.round(data.knownPrintMinutes) : null;

  if (data.estimateInput) {
    // The imported plates already contain copy counts. Never multiply sliced totals again.
    const plates = data.estimateInput.plates;
    if (data.quantity !== (plates[0]!.copies ?? 1)) {
      return c.json({ error: 'Quantity changed. Update copies in the calculator or clear the imported estimate.' }, 409);
    }
    const filamentProductIds = data.estimateInput.plates.flatMap((p) =>
      p.filaments.map((f) => (typeof f.productId === 'number' && f.productId > 0 ? f.productId : null)),
    );
    const { overallStockStatus } = await computeInventoryAndPrinterChecks(
      c.env.DB,
      data.estimateInput,
      activePricing.rules,
      filamentProductIds,
    );
    const effectiveStockStatus = resolveEffectiveStockStatus(
      data.estimateInput.stockStatus,
      overallStockStatus,
      data.estimateInput.specialOrders,
    );
    const serverInput = {
      ...data.estimateInput,
      discountPercent: 0,
      discountFixedCents: 0,
      manualAdjustmentCents: 0,
      manualAdjustmentReason: '',
      promoRule: resolvedPromoSnapshot,
      isRush: data.isRush,
      stockStatus: effectiveStockStatus,
      classification: 'instant_estimate' as const,
    };
    estimate = calculateQuote(serverInput, activePricing.rules);
    storedKnownGrams = estimate.totalFilamentGrams > 0 ? estimate.totalFilamentGrams : storedKnownGrams;
    storedKnownMinutes = estimate.totalPrintMinutes > 0 ? estimate.totalPrintMinutes : storedKnownMinutes;
    reviewedInputJson = JSON.stringify({
      input: serverInput,
      filamentProductIds,
    });
  } else if (data.materials.length > 1) {
    // Do not prefill the first filament in the workbench with a combined weight.
    storedKnownGrams = null;
  } else if (
    typeof data.knownGrams === 'number' &&
    data.knownGrams > 0 &&
    typeof data.knownPrintMinutes === 'number' &&
    data.knownPrintMinutes > 0
  ) {
    const primaryMaterial = data.materials[0]!;
    const singleInput = {
      plates: [
        {
          name: 'Customer Estimate',
          copies: data.quantity,
          quantitiesAlreadyMultiplied: false,
          printTimeMinutes: data.knownPrintMinutes,
          filaments: [
            {
              materialCode: primaryMaterial.materialCode,
              colourName: primaryMaterial.colourName || undefined,
              productId: primaryMaterial.productId ?? null,
              totalGrams: data.knownGrams,
            },
          ],
        },
      ],
      cadDesignHours: 0,
      finishingHours: 0,
      isRush: data.isRush,
      specialOrders: [],
      discountPercent: 0,
      discountFixedCents: 0,
      promoRule: resolvedPromoSnapshot,
      stockStatus: 'in_stock' as const,
      classification: 'instant_estimate' as const,
    };
    const filamentProductIds = [primaryMaterial.productId ?? null];
    const { overallStockStatus } = await computeInventoryAndPrinterChecks(
      c.env.DB,
      singleInput,
      activePricing.rules,
      filamentProductIds,
    );
    const effectiveStockStatus = resolveEffectiveStockStatus(
      singleInput.stockStatus,
      overallStockStatus,
      [],
    );
    const serverInput = {
      ...singleInput,
      stockStatus: effectiveStockStatus,
    };
    estimate = calculateQuote(serverInput, activePricing.rules);
    reviewedInputJson = JSON.stringify({
      input: serverInput,
      filamentProductIds,
    });
  }

  const trackingToken = generateRandomToken(32);
  const trackingTokenHash = await sha256Hex(trackingToken);
  const trackingTokenEnc = await encryptToken(trackingToken, ipSalt);
  const now = new Date().toISOString();
  const year = new Date().getUTCFullYear();
  const countRow = await c.env.DB.prepare('SELECT COUNT(*) as cnt FROM quotes').first<{ cnt: number }>();
  const seq = String((countRow?.cnt ?? 0) + 1).padStart(4, '0');
  let quoteNumber = `CV-${year}-${seq}`;

  // D1 batches are transactional. Only consume a use for the row inserted by this request.
  const insertQuote = async (numberToUse: string) => {
    const insert = c.env.DB.prepare(
      `INSERT INTO quotes (
        quote_number, public_token_hash, public_token_enc, status,
        customer_name, customer_email, customer_phone,
        external_model_url, model_repository, model_description,
        materials_json, quantity, dimensions_scale, intended_use,
        quality_requirement, notes, is_rush,
        known_grams, known_print_minutes,
        pricing_version_id, pricing_snapshot_json,
        promo_code, promo_snapshot_json,
        reviewed_input_json,
        estimate_json, estimated_total_cents, estimated_deposit_cents,
        ip_rights_confirmed, policy_accepted, consent_recorded_at,
        ip_hash, admin_notes, created_at, updated_at
      ) SELECT
        ?1, ?2, ?25, 'quote_requested',
        ?3, ?4, ?5,
        ?6, ?7, ?8,
        ?9, ?10, ?11, ?12,
        ?13, ?14, ?15,
        ?16, ?17,
        ?18, ?19,
        ?27, ?28,
        ?26,
        ?20, ?21, ?22,
        1, 1, ?23,
        ?24, '', ?23, ?23
      WHERE ?29 IS NULL OR EXISTS (
        SELECT 1 FROM promo_codes WHERE id = ?29 AND code = ?27 AND is_active = 1
        AND (max_uses IS NULL OR times_used < max_uses)
        AND (expires_at IS NULL OR expires_at > ?23)
      )`,
    )
      .bind(
        numberToUse,
        trackingTokenHash,
        data.customerName,
        data.customerEmail.toLowerCase(),
        data.customerPhone ?? '',
        urlCheck.normalizedUrl,
        urlCheck.repository,
        data.modelDescription ?? '',
        JSON.stringify(data.materials),
        data.quantity,
        data.dimensionsScale ?? '',
        data.intendedUse ?? '',
        data.qualityRequirement,
        data.notes ?? '',
        data.isRush ? 1 : 0,
        storedKnownGrams,
        storedKnownMinutes,
        activePricing.id,
        JSON.stringify(activePricing.rules),
        estimate ? JSON.stringify(estimate) : null,
        estimate ? estimate.grandTotalCents : null,
        estimate ? estimate.depositCents : null,
        now,
        ipH,
        trackingTokenEnc,
        reviewedInputJson,
        resolvedPromoSnapshot?.code ?? '',
        resolvedPromoSnapshot ? JSON.stringify(resolvedPromoSnapshot) : null,
        resolvedPromoRowId,
      );
    if (resolvedPromoRowId === null) return insert.run();
    const consume = c.env.DB.prepare(
      `UPDATE promo_codes SET times_used = times_used + 1, updated_at = ?1
       WHERE id = ?2 AND EXISTS (SELECT 1 FROM quotes WHERE public_token_hash = ?3)`,
    ).bind(now, resolvedPromoRowId, trackingTokenHash);
    const [inserted] = await c.env.DB.batch([insert, consume]);
    return inserted!;
  };

  let result;
  try {
    result = await insertQuote(quoteNumber);
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (message.includes('UNIQUE')) {
      quoteNumber = `CV-${year}-${seq}-${generateRandomHex(2).toUpperCase()}`;
      result = await insertQuote(quoteNumber);
    } else {
      throw err;
    }
  }

  if (!result.meta.changes) {
    return c.json({ error: 'This discount is no longer available. Remove it and review the price before resubmitting.' }, 409);
  }

  const quoteId = Number(result.meta.last_row_id);
  await c.env.DB.prepare(
    `INSERT INTO quote_events (quote_id, from_status, to_status, actor_type, note, created_at)
     VALUES (?1, NULL, 'quote_requested', 'public', ?2, ?3)`,
  )
    .bind(
      quoteId,
      resolvedPromoSnapshot
        ? `Customer submitted quote request with discount code ${resolvedPromoSnapshot.code}.`
        : 'Customer submitted quote request.',
      now,
    )
    .run();

  const attachmentsPending = Boolean(data.hasPendingFiles);
  if (!attachmentsPending) {
    try {
      const settings = await getBusinessSettings(c.env.DB);
      await Promise.all([
        notifyCustomerOrderEvent(c.env, settings, {
          quoteId,
          quoteNumber,
          customerName: data.customerName,
          customerEmail: data.customerEmail.toLowerCase(),
          eventType: 'quote_requested',
          totalCents: estimate?.grandTotalCents ?? null,
          depositCents: estimate?.depositCents ?? null,
          balanceCents: estimate?.balanceAtPickupCents ?? null,
          trackingPath: `/track/${trackingToken}`,
        }),
        notifyAdminEvent(c.env, settings, {
          quoteId,
          quoteNumber,
          eventType: 'quote_requested',
          title: `${data.isRush ? '[RUSH] ' : ''}New Quote Request ${quoteNumber}`,
          message: `${data.customerName} submitted a ${data.isRush ? 'RUSH ' : ''}request (qty ${data.quantity}${estimate ? `, est. ${formatCad(estimate.grandTotalCents)}` : ', needs slicing'}).`,
          priority: data.isRush ? 'high' : 'default',
          tags: data.isRush ? ['rotating_light', 'incoming_envelope'] : ['incoming_envelope'],
          adminPath: `/admin/quotes?selected=${quoteId}`,
        }),
      ]);
    } catch {
      // Notifications must never break quote submissions
    }
  }

  return c.json(
    {
      quoteNumber,
      trackingToken,
      trackingPath: `/track/${trackingToken}`,
      status: 'quote_requested',
      customerStatus: toCustomerFriendlyStatus('quote_requested'),
      pricingVersionNumber: activePricing.versionNumber,
      estimate,
      attachmentsPending,
    },
    201,
  );
});

publicRoutes.post('/quotes/:token/files', async (c) => {
  const ipSalt = getRequiredSessionSecret(c.env);
  const ipH = await hashIp(c.req.raw, ipSalt);
  const rl = await checkRateLimit(c.env.DB, `file_upload:${ipH}`, 20, 3600);
  if (!rl.allowed) {
    return c.json({ error: 'Hourly file upload limit reached. Please try again later.' }, 429);
  }

  const storage = resolveFileStorage(c.env);
  if (!storage) {
    return c.json({ error: 'Direct file storage is not configured on this server yet.' }, 503);
  }

  const token = c.req.param('token')?.trim();
  if (!token || token.length < 24 || token.length > 128) {
    return c.json({ error: 'Invalid tracking link.' }, 404);
  }

  const tokenHash = await sha256Hex(token);
  const quote = await c.env.DB.prepare(
    `SELECT id, quote_number, status, created_at FROM quotes WHERE public_token_hash = ?1`,
  )
    .bind(tokenHash)
    .first<{ id: number; quote_number: string; status: OrderStatus; created_at: string }>();

  if (!quote) {
    return c.json({ error: 'Quote request not found.' }, 404);
  }

  const uploadableStatuses: readonly OrderStatus[] = [
    'quote_requested',
    'awaiting_review',
    'awaiting_slicing',
  ];
  if (!uploadableStatuses.includes(quote.status)) {
    return c.json({ error: 'Files can no longer be uploaded to this quote.' }, 409);
  }
  const ageMs = Date.now() - Date.parse(quote.created_at);
  if (Number.isFinite(ageMs) && ageMs > 24 * 60 * 60 * 1000) {
    return c.json({ error: 'File upload window for this quote request has closed (24 hours).' }, 409);
  }

  const countRow = await c.env.DB.prepare(
    `SELECT COUNT(*) as cnt FROM quote_files WHERE quote_id = ?1 AND deleted_at IS NULL`,
  )
    .bind(quote.id)
    .first<{ cnt: number }>();
  if ((countRow?.cnt ?? 0) >= MAX_FILES_PER_QUOTE) {
    return c.json({ error: `Maximum of ${MAX_FILES_PER_QUOTE} files per quote reached.` }, 400);
  }

  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    return c.json({ error: 'Expected multipart/form-data upload.' }, 400);
  }

  const maybeFile = form.get('file');
  if (
    !maybeFile ||
    typeof maybeFile !== 'object' ||
    !('arrayBuffer' in maybeFile) ||
    !('name' in maybeFile)
  ) {
    return c.json({ error: 'No model file provided in form field "file".' }, 400);
  }
  const file = maybeFile as File;
  if (file.size > MAX_UPLOAD_BYTES) {
    return c.json(
      { error: `File exceeds the ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB upload limit.` },
      400,
    );
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const validation = validateUploadedModelFile(file.name, bytes);
  if (!validation.valid || !validation.fileKind) {
    return c.json({ error: validation.error ?? 'Invalid model file.' }, 400);
  }

  let dimensionsJson: string | null = null;
  let parsedDims: Record<string, unknown> | null = null;
  const rawDims = form.get('dimensionsJson');
  if (typeof rawDims === 'string' && rawDims.trim()) {
    try {
      const dimsCheck = modelDimensionsSchema.safeParse(JSON.parse(rawDims));
      if (dimsCheck.success) {
        dimensionsJson = JSON.stringify(dimsCheck.data);
        parsedDims = dimsCheck.data;
      }
    } catch {
      // Ignore invalid client-side hint dimensions
    }
  }

  let metadata: Record<string, unknown> = {};
  if (validation.extension === '.3mf') {
    try {
      const summary = parseSlicerFile(validation.sanitizedFilename, bytes);
      metadata = {
        fileFormat: summary.fileFormat,
        hasSlicingStats: summary.hasSlicingStats,
        slicerApp: summary.metadata.slicerApp,
        slicerVersion: summary.metadata.slicerVersion,
        printerModel: summary.metadata.printerModel,
        printSettingsId: summary.metadata.printSettingsId,
        faceCount: summary.metadata.faceCount,
        plateCount: summary.plateDetails.length,
        configuredFilamentCount: summary.metadata.configuredFilaments.length,
      };
    } catch {
      // Keep non-fatal summary empty
    }
  }

  const sha256 = await sha256HexBytes(bytes);
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAtIso = new Date(
    now.getTime() + FILE_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  const insertRes = await c.env.DB.prepare(
    `INSERT INTO quote_files (
      quote_id, original_filename, sanitized_filename, file_ext, file_kind,
      mime_type, size_bytes, sha256_hex, storage_provider, storage_key,
      dimensions_json, metadata_json, expires_at, created_at
    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'pending', ?10, ?11, ?12, ?13)`,
  )
    .bind(
      quote.id,
      file.name.slice(0, 200),
      validation.sanitizedFilename,
      validation.extension,
      validation.fileKind,
      validation.mimeType,
      validation.sizeBytes,
      sha256,
      storage.provider,
      dimensionsJson,
      JSON.stringify(metadata),
      expiresAtIso,
      nowIso,
    )
    .run();

  const fileId = Number(insertRes.meta.last_row_id);
  try {
    const uploaded = await storage.upload({
      fileIdHint: fileId,
      filename: validation.sanitizedFilename,
      mimeType: validation.mimeType,
      bytes,
      quoteNumber: quote.quote_number,
      sha256Hex: sha256,
    });
    await c.env.DB.prepare(
      `UPDATE quote_files SET storage_provider = ?1, storage_key = ?2 WHERE id = ?3`,
    )
      .bind(uploaded.storageProvider, uploaded.storageKey, fileId)
      .run();
  } catch (err) {
    await c.env.DB.prepare('DELETE FROM quote_files WHERE id = ?1').bind(fileId).run();
    throw err;
  }

  await c.env.DB.prepare(
    `INSERT INTO quote_events (quote_id, from_status, to_status, actor_type, note, created_at)
     VALUES (?1, ?2, ?2, 'public', ?3, ?4)`,
  )
    .bind(
      quote.id,
      quote.status,
      `Uploaded model file: ${validation.sanitizedFilename} (${Math.max(1, Math.round(validation.sizeBytes / 1024))} KB)`,
      nowIso,
    )
    .run();

  await writeAuditLog(c.env.DB, {
    actorType: 'public',
    action: 'quote_file_uploaded',
    entityType: 'quote_file',
    entityId: String(fileId),
    details: {
      quoteNumber: quote.quote_number,
      filename: validation.sanitizedFilename,
      fileKind: validation.fileKind,
      sizeBytes: validation.sizeBytes,
      storageProvider: storage.provider,
    },
    ipHash: ipH,
  });

  // Never expose internal storageKey or download URL to public callers.
  return c.json(
    {
      file: {
        id: fileId,
        originalFilename: validation.sanitizedFilename,
        fileExt: validation.extension,
        fileKind: validation.fileKind,
        sizeBytes: validation.sizeBytes,
        dimensions: parsedDims,
        metadata,
        expiresAt: expiresAtIso,
        createdAt: nowIso,
      },
    },
    201,
  );
});

publicRoutes.post('/quotes/:token/finalize', async (c) => {
  const ipSalt = getRequiredSessionSecret(c.env);
  const ipH = await hashIp(c.req.raw, ipSalt);
  const rl = await checkRateLimit(c.env.DB, `quote_finalize:${ipH}`, 20, 3600);
  if (!rl.allowed) {
    return c.json({ error: 'Too many finalize requests. Please wait a moment.' }, 429);
  }

  const token = c.req.param('token')?.trim();
  if (!token || token.length < 24 || token.length > 128) {
    return c.json({ error: 'Invalid tracking link.' }, 404);
  }

  let rawBody: Record<string, unknown> = {};
  try {
    const parsedJson = await c.req.json();
    if (parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson)) {
      rawBody = parsedJson as Record<string, unknown>;
    }
  } catch {
    rawBody = {};
  }

  const expectedFileCount =
    typeof rawBody.expectedFileCount === 'number' && Number.isFinite(rawBody.expectedFileCount)
      ? Math.max(0, Math.floor(rawBody.expectedFileCount))
      : 0;
  const proceedWithoutMissingFiles = rawBody.proceedWithoutMissingFiles === true;

  const tokenHash = await sha256Hex(token);
  const quote = await c.env.DB.prepare(
    `SELECT id, quote_number, status, customer_name, customer_email,
            external_model_url, model_description, quantity, is_rush,
            estimated_total_cents, estimated_deposit_cents
     FROM quotes WHERE public_token_hash = ?1`,
  )
    .bind(tokenHash)
    .first<{
      id: number;
      quote_number: string;
      status: OrderStatus;
      customer_name: string;
      customer_email: string;
      external_model_url: string | null;
      model_description: string;
      quantity: number;
      is_rush: number;
      estimated_total_cents: number | null;
      estimated_deposit_cents: number | null;
    }>();

  if (!quote) {
    return c.json({ error: 'Quote request not found.' }, 404);
  }

  const uploadableStatuses: readonly OrderStatus[] = [
    'quote_requested',
    'awaiting_review',
    'awaiting_slicing',
  ];
  if (!uploadableStatuses.includes(quote.status)) {
    return c.json({ error: 'This quote request can no longer be finalized.' }, 409);
  }

  const countRow = await c.env.DB.prepare(
    `SELECT COUNT(*) as cnt FROM quote_files WHERE quote_id = ?1 AND deleted_at IS NULL`,
  )
    .bind(quote.id)
    .first<{ cnt: number }>();
  const uploadedCount = Number(countRow?.cnt ?? 0);

  if (expectedFileCount > 0 && uploadedCount < expectedFileCount && !proceedWithoutMissingFiles) {
    return c.json(
      {
        error: `Only ${uploadedCount} of ${expectedFileCount} model file(s) finished uploading. Please retry failed uploads or choose to submit without missing files.`,
        code: 'ATTACHMENTS_INCOMPLETE',
        uploadedCount,
        expectedFileCount,
      },
      409,
    );
  }

  const hasUrl = Boolean(quote.external_model_url?.trim());
  const hasDesc = Boolean(quote.model_description?.trim());
  if (uploadedCount === 0 && !hasUrl && !hasDesc) {
    return c.json(
      {
        error: 'At least one uploaded model file, external link, or description is required before finishing this quote request.',
        code: 'NO_MODEL_CONTENT',
        uploadedCount,
      },
      400,
    );
  }

  const existingNotif = await c.env.DB.prepare(
    `SELECT id FROM notification_logs WHERE quote_id = ?1 AND event_type = 'quote_requested' LIMIT 1`,
  )
    .bind(quote.id)
    .first<{ id: number }>();

  if (existingNotif) {
    return c.json({
      ok: true,
      uploadedCount,
      notified: false,
      alreadyNotified: true,
    });
  }

  const nowIso = new Date().toISOString();
  const balanceCents =
    quote.estimated_total_cents !== null && quote.estimated_deposit_cents !== null
      ? Math.max(0, quote.estimated_total_cents - quote.estimated_deposit_cents)
      : null;

  await c.env.DB.prepare(
    `INSERT INTO quote_events (quote_id, from_status, to_status, actor_type, note, created_at)
     VALUES (?1, ?2, ?2, 'public', ?3, ?4)`,
  )
    .bind(
      quote.id,
      quote.status,
      `Quote submission finalized with ${uploadedCount} attached file(s)${
        expectedFileCount > uploadedCount ? ` (customer proceeded without ${expectedFileCount - uploadedCount} failed file(s))` : ''
      }.`,
      nowIso,
    )
    .run();

  try {
    const settings = await getBusinessSettings(c.env.DB);
    await Promise.all([
      notifyCustomerOrderEvent(c.env, settings, {
        quoteId: quote.id,
        quoteNumber: quote.quote_number,
        customerName: quote.customer_name,
        customerEmail: quote.customer_email,
        eventType: 'quote_requested',
        totalCents: quote.estimated_total_cents,
        depositCents: quote.estimated_deposit_cents,
        balanceCents,
        trackingPath: `/track/${token}`,
      }),
      notifyAdminEvent(c.env, settings, {
        quoteId: quote.id,
        quoteNumber: quote.quote_number,
        eventType: 'quote_requested',
        title: `${quote.is_rush === 1 ? '[RUSH] ' : ''}New Quote Request ${quote.quote_number}`,
        message: `${quote.customer_name} finalized a ${quote.is_rush === 1 ? 'RUSH ' : ''}request (qty ${quote.quantity}, ${uploadedCount} file(s) attached${quote.estimated_total_cents !== null ? `, est. ${formatCad(quote.estimated_total_cents)}` : ', needs slicing'}).`,
        priority: quote.is_rush === 1 ? 'high' : 'default',
        tags: quote.is_rush === 1 ? ['rotating_light', 'incoming_envelope'] : ['incoming_envelope'],
        adminPath: `/admin/quotes?selected=${quote.id}`,
      }),
    ]);
  } catch {
    // Notifications must never break finalize flow
  }

  return c.json({
    ok: true,
    uploadedCount,
    notified: true,
  });
});

publicRoutes.get('/quotes/:token', async (c) => {
  const ipSalt = getRequiredSessionSecret(c.env);
  const ipH = await hashIp(c.req.raw, ipSalt);
  const rl = await checkRateLimit(c.env.DB, `quote_track:${ipH}`, 120, 300);
  if (!rl.allowed) {
    return c.json({ error: 'Too many tracking requests. Please wait a moment.' }, 429);
  }

  const token = c.req.param('token')?.trim();
  if (!token || token.length < 24 || token.length > 128) {
    return c.json({ error: 'Invalid tracking link.' }, 404);
  }

  const tokenHash = await sha256Hex(token);
  const row = await c.env.DB.prepare(
    `SELECT q.id, q.quote_number, q.status, q.customer_name, q.customer_email,
            q.external_model_url, q.model_repository, q.model_description,
            q.materials_json, q.quantity, q.dimensions_scale, q.intended_use,
            q.quality_requirement, q.is_rush, q.estimate_json,
            q.approved_quote_json, q.approved_total_cents, q.approved_deposit_cents,
            q.approved_at, q.quote_expires_at, q.accepted_at,
            q.deposit_confirmed_at, q.ready_for_pickup_at, q.pickup_scheduled_at,
            q.pickup_deadline_at, q.pickup_notes, q.completed_at,
            q.filament_supplier_eta, q.bc_supply_date, q.acceptance_snapshot_json,
            q.created_at, q.updated_at, p.version_number as pricing_version_number
     FROM quotes q
     JOIN pricing_rule_versions p ON p.id = q.pricing_version_id
     WHERE q.public_token_hash = ?1`,
  )
    .bind(tokenHash)
    .first<{
      id: number;
      quote_number: string;
      status: OrderStatus;
      customer_name: string;
      customer_email: string;
      external_model_url: string | null;
      model_repository: string | null;
      model_description: string;
      materials_json: string;
      quantity: number;
      dimensions_scale: string;
      intended_use: string;
      quality_requirement: string;
      is_rush: number;
      estimate_json: string | null;
      approved_quote_json: string | null;
      approved_total_cents: number | null;
      approved_deposit_cents: number | null;
      approved_at: string | null;
      quote_expires_at: string | null;
      accepted_at: string | null;
      deposit_confirmed_at: string | null;
      ready_for_pickup_at: string | null;
      pickup_scheduled_at: string | null;
      pickup_deadline_at: string | null;
      pickup_notes: string;
      completed_at: string | null;
      filament_supplier_eta: string | null;
      bc_supply_date: string | null;
      acceptance_snapshot_json: string | null;
      created_at: string;
      updated_at: string;
      pricing_version_number: number;
    }>();

  if (!row) {
    return c.json({ error: 'Quote or order not found.' }, 404);
  }

  const [filesRes, eventsRes, settings, paymentsLoaded] = await Promise.all([
    c.env.DB.prepare(
      `SELECT id, sanitized_filename, file_ext, file_kind, size_bytes, dimensions_json, metadata_json, expires_at, created_at
       FROM quote_files
       WHERE quote_id = ?1 AND deleted_at IS NULL
       ORDER BY created_at ASC`,
    )
      .bind(row.id)
      .all<{
        id: number;
        sanitized_filename: string;
        file_ext: string;
        file_kind: string;
        size_bytes: number;
        dimensions_json: string | null;
        metadata_json: string;
        expires_at: string;
        created_at: string;
      }>(),
    c.env.DB.prepare(
      `SELECT from_status, to_status, created_at
       FROM quote_events
       WHERE quote_id = ?1
       ORDER BY created_at ASC, id ASC`,
    )
      .bind(row.id)
      .all<{ from_status: string | null; to_status: OrderStatus; created_at: string }>(),
    getBusinessSettings(c.env.DB),
    loadOrderPayments(
      c.env.DB,
      row.id,
      Number(row.approved_total_cents ?? 0),
      Number(row.approved_deposit_cents ?? 0),
    ),
  ]);

  const { payments, paymentSummary } = paymentsLoaded;
  const approvedQuoteParsed = row.approved_quote_json
    ? (JSON.parse(row.approved_quote_json) as QuoteCalculationResult & { publicNote?: string; bambuStudioReviewed?: boolean })
    : null;

  let depositInstructions: {
    interacEmail: string;
    depositCents: number;
    reference: string;
    instructions: string;
  } | null = null;
  if (
    row.status === 'awaiting_deposit' &&
    row.approved_deposit_cents !== null &&
    !paymentSummary.depositSatisfied
  ) {
    const amountDueNow = Math.max(0, paymentSummary.depositRemainingCents);
    const amountStr = `$${(amountDueNow / 100).toFixed(2)} CAD`;
    const renderedInstructions = settings.eTransferInstructionsTemplate
      .replace(/\{\{AMOUNT\}\}/g, amountStr)
      .replace(/\{\{INTERAC_EMAIL\}\}/g, settings.interacEmail)
      .replace(/\{\{REFERENCE\}\}/g, row.quote_number);
    depositInstructions = {
      interacEmail: settings.interacEmail,
      depositCents: amountDueNow,
      reference: row.quote_number,
      instructions: renderedInstructions,
    };
  }

  // Strict privacy gate: private residential pickup address is released ONLY
  // in ready_for_pickup / pickup_scheduled / uncollected AND after deposit is satisfied.
  const canReleasePickupAddress = shouldReleasePickupAddress(
    row.status,
    paymentSummary.depositSatisfied,
  );
  const pickupDetails = canReleasePickupAddress
    ? {
        address: settings.privatePickupAddress,
        pickupArea: settings.publicPickupArea,
        pickupNotes: row.pickup_notes || '',
        scheduledAt: row.pickup_scheduled_at,
        deadlineAt: row.pickup_deadline_at,
        balanceDueCents: paymentSummary.balanceDueCents,
        interacEmail: paymentSummary.balanceDueCents > 0 ? settings.interacEmail : null,
        reference: row.quote_number,
        contactEmail: settings.contactEmail,
        contactPhone: settings.contactPhone,
      }
    : null;

  const isFilamentStage =
    row.status === 'awaiting_filament_purchase' ||
    row.status === 'filament_ordered' ||
    row.status === 'awaiting_filament_delivery';

  const bcDisclosure = row.acceptance_snapshot_json
    ? JSON.parse(row.acceptance_snapshot_json)
    : approvedQuoteParsed
      ? {
          businessName: settings.businessName,
          contactEmail: settings.contactEmail,
          publicPickupArea: settings.publicPickupArea,
          totalCents: approvedQuoteParsed.grandTotalCents,
          depositCents: approvedQuoteParsed.depositCents,
          balanceCents: approvedQuoteParsed.balanceAtPickupCents,
          turnaroundMinDays: approvedQuoteParsed.turnaroundMinDays,
          turnaroundMaxDays: approvedQuoteParsed.turnaroundMaxDays,
          bcSupplyDate:
            row.bc_supply_date ??
            computeBcSupplyDateIso(
              row.approved_at ?? row.created_at,
              approvedQuoteParsed.turnaroundMaxDays ?? 3,
            ),
          pickupDeadlineDays: settings.pickupDeadlineDays,
          cancellationSummary:
            'Custom 3D prints are made to order. Deposits may be refunded if cancelled before printing or special-order filament purchase begins (BC BPCPA disclosure).',
        }
      : null;

  // Build customer-friendly milestone timeline without leaking internal notes/transitions.
  const customerTimeline: Array<{ label: string; stage: string; createdAt: string }> = [];
  for (const ev of eventsRes.results ?? []) {
    if (ev.from_status === ev.to_status) continue;
    const friendly = toCustomerFriendlyStatus(ev.to_status);
    const last = customerTimeline[customerTimeline.length - 1];
    if (!last || last.label !== friendly.label) {
      customerTimeline.push({
        label: friendly.label,
        stage: friendly.stage,
        createdAt: ev.created_at,
      });
    }
  }

  const rawEstimateParsed = row.estimate_json
    ? (JSON.parse(row.estimate_json) as QuoteCalculationResult)
    : null;
  const publicEstimate = rawEstimateParsed
    ? {
        ...rawEstimateParsed,
        filamentLines: [],
        inventoryReserveByMaterial: [],
      }
    : null;

  const showBreakdown = Boolean(
    approvedQuoteParsed &&
      (approvedQuoteParsed as { showFilamentBreakdown?: boolean }).showFilamentBreakdown === true,
  );
  const publicApprovedQuote = approvedQuoteParsed
    ? {
        ...approvedQuoteParsed,
        showFilamentBreakdown: showBreakdown,
        bambuStudioReviewed: approvedQuoteParsed.bambuStudioReviewed === true,
        filamentLines: showBreakdown ? approvedQuoteParsed.filamentLines ?? [] : [],
        inventoryReserveByMaterial: [],
      }
    : null;

  return c.json({
    quoteNumber: row.quote_number,
    status: row.status,
    customerStatus: toCustomerFriendlyStatus(row.status),
    customerName: row.customer_name,
    customerEmailMasked: maskEmail(row.customer_email),
    externalModelUrl: row.external_model_url,
    modelRepository: row.model_repository,
    modelDescription: row.model_description,
    materials: JSON.parse(row.materials_json),
    quantity: row.quantity,
    dimensionsScale: row.dimensions_scale,
    intendedUse: row.intended_use,
    qualityRequirement: row.quality_requirement,
    isRush: row.is_rush === 1,
    pricingVersionNumber: row.pricing_version_number,
    estimate: publicEstimate,
    approvedQuote: publicApprovedQuote,
    approvedAt: row.approved_at,
    quoteExpiresAt: row.quote_expires_at,
    acceptedAt: row.accepted_at,
    depositConfirmedAt: row.deposit_confirmed_at,
    readyForPickupAt: row.ready_for_pickup_at,
    completedAt: row.completed_at,
    depositInstructions,
    paymentSummary: row.approved_total_cents !== null ? paymentSummary : null,
    paymentHistory: payments.map((p) => ({
      id: p.id,
      entryType: p.entryType,
      entryLabel: p.entryLabel,
      methodLabel: p.methodLabel,
      amountCents: p.amountCents,
      referenceCode: p.referenceCode,
      receivedAt: p.receivedAt,
    })),
    pickupDetails,
    filamentSupplierEta: isFilamentStage ? row.filament_supplier_eta : null,
    // Preserve the historical acceptance snapshot; only substitute today's contact
    // for the known invalid placeholder in the customer-facing projection.
    bcDisclosure: bcDisclosure ? {
      ...bcDisclosure,
      contactEmail: bcDisclosure.contactEmail === 'quotes@example.invalid'
        ? settings.contactEmail
        : bcDisclosure.contactEmail,
      ipHash: undefined,
    } : null,
    customerTimeline,
    // Public file metadata only (never storageKey, sha256, or download URL)
    files: (filesRes.results ?? []).map((f) => ({
      id: f.id,
      originalFilename: f.sanitized_filename,
      fileExt: f.file_ext,
      fileKind: f.file_kind,
      sizeBytes: f.size_bytes,
      dimensions: f.dimensions_json ? JSON.parse(f.dimensions_json) : null,
      metadata: JSON.parse(f.metadata_json || '{}'),
      expiresAt: f.expires_at,
      createdAt: f.created_at,
    })),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
});

publicRoutes.post('/quotes/:token/accept', async (c) => {
  const ipSalt = getRequiredSessionSecret(c.env);
  const ipH = await hashIp(c.req.raw, ipSalt);
  const rl = await checkRateLimit(c.env.DB, `quote_accept:${ipH}`, 15, 3600);
  if (!rl.allowed) {
    return c.json({ error: 'Too many requests. Please wait a moment.' }, 429);
  }

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }

  const parsed = publicQuoteAcceptSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      { error: 'Refresh the page and confirm the reviewed quote and deposit policy.' },
      400,
    );
  }

  const token = c.req.param('token')?.trim();
  if (!token || token.length < 24 || token.length > 128) {
    return c.json({ error: 'Invalid tracking link.' }, 404);
  }

  const tokenHash = await sha256Hex(token);
  const row = await c.env.DB.prepare(
    `SELECT id, quote_number, status, customer_name, customer_email,
            approved_quote_json, approved_total_cents, approved_deposit_cents,
            quote_expires_at, approved_at, updated_at, notes
     FROM quotes WHERE public_token_hash = ?1`,
  )
    .bind(tokenHash)
    .first<{
      id: number;
      quote_number: string;
      status: OrderStatus;
      customer_name: string;
      customer_email: string;
      approved_quote_json: string | null;
      approved_total_cents: number | null;
      approved_deposit_cents: number | null;
      quote_expires_at: string | null;
      approved_at: string | null;
      updated_at: string;
      notes: string;
    }>();

  if (!row) {
    return c.json({ error: 'Quote or order not found.' }, 404);
  }

  if (row.status !== 'quote_sent' && row.status !== 'awaiting_customer_acceptance') {
    return c.json({ error: 'This quote is not currently awaiting acceptance.' }, 409);
  }
  if (!row.approved_quote_json || row.approved_deposit_cents === null) {
    return c.json({ error: 'Reviewed quote pricing is not ready yet.' }, 409);
  }
  if (parsed.data.approvedAt !== row.approved_at) {
    return c.json({ error: 'This quote changed. Refresh and review the new offer before accepting.' }, 409);
  }
  if (row.quote_expires_at && Date.parse(row.quote_expires_at) <= Date.now()) {
    return c.json({ error: 'This reviewed quote has expired. Please contact us for an updated quote.' }, 409);
  }

  const settings = await getBusinessSettings(c.env.DB);
  const nowIso = new Date().toISOString();
  const approvedObj = JSON.parse(row.approved_quote_json) as QuoteCalculationResult & {
    publicNote?: string;
    showFilamentBreakdown?: boolean;
  };
  const confirmedObj = {
    ...approvedObj,
    classification: 'confirmed_order' as const,
    isBindingQuote: true,
  };
  const bcSupplyDate = computeBcSupplyDateIso(nowIso, approvedObj.turnaroundMaxDays ?? 3);
  const acceptanceSnapshot = {
    businessName: settings.businessName,
    contactEmail: settings.contactEmail,
    publicPickupArea: settings.publicPickupArea,
    totalCents: row.approved_total_cents ?? approvedObj.grandTotalCents,
    depositCents: row.approved_deposit_cents,
    balanceCents: Math.max(0, (row.approved_total_cents ?? approvedObj.grandTotalCents) - row.approved_deposit_cents),
    turnaroundMinDays: approvedObj.turnaroundMinDays,
    turnaroundMaxDays: approvedObj.turnaroundMaxDays,
    bcSupplyDate,
    pickupDeadlineDays: settings.pickupDeadlineDays,
    cancellationSummary:
      'Custom 3D prints are made to order. Deposits may be refunded if cancelled before printing or special-order filament purchase begins (BC BPCPA disclosure).',
    acceptedAt: nowIso,
    ipHash: ipH,
  };

  const stepEvents: Array<{ from: OrderStatus; to: OrderStatus }> =
    row.status === 'quote_sent'
      ? [
          { from: 'quote_sent', to: 'awaiting_customer_acceptance' },
          { from: 'awaiting_customer_acceptance', to: 'awaiting_deposit' },
        ]
      : [{ from: 'awaiting_customer_acceptance', to: 'awaiting_deposit' }];

  const updatedNotes = parsed.data.customerNote
    ? `${row.notes ? `${row.notes}\n` : ''}[Acceptance note] ${parsed.data.customerNote}`
    : row.notes;

  const saved = await c.env.DB.prepare(
    `UPDATE quotes
     SET status = 'awaiting_deposit',
         approved_quote_json = ?1,
         accepted_at = ?2,
         bc_supply_date = ?3,
         acceptance_snapshot_json = ?4,
         notes = ?5,
         updated_at = ?2
     WHERE id = ?6 AND status = ?7 AND approved_at = ?8 AND accepted_at IS NULL
       AND approved_quote_json = ?9 AND updated_at = ?10
       AND (quote_expires_at IS NULL OR quote_expires_at > ?2)`,
  )
    .bind(
      JSON.stringify(confirmedObj),
      nowIso,
      bcSupplyDate,
      JSON.stringify(acceptanceSnapshot),
      updatedNotes,
      row.id, row.status, row.approved_at, row.approved_quote_json, row.updated_at,
    )
    .run();
  if (!saved.meta.changes) return c.json({ error: 'Quote changed. Refresh before continuing.' }, 409);

  for (const ev of stepEvents) {
    await c.env.DB.prepare(
      `INSERT INTO quote_events (quote_id, from_status, to_status, actor_type, note, created_at)
       VALUES (?1, ?2, ?3, 'public', 'Customer accepted reviewed quote.', ?4)`,
    )
      .bind(row.id, ev.from, ev.to, nowIso)
      .run();
  }

  await writeAuditLog(c.env.DB, {
    actorType: 'public',
    action: 'quote_accepted',
    entityType: 'quote',
    entityId: row.quote_number,
    details: { depositCents: row.approved_deposit_cents, bcSupplyDate },
    ipHash: ipH,
  });

  try {
    await notifyAdminEvent(c.env, settings, {
      quoteId: row.id,
      quoteNumber: row.quote_number,
      eventType: 'quote_accepted',
      title: `Quote Accepted: ${row.quote_number}`,
      message: `${row.customer_name} accepted ${formatCad(acceptanceSnapshot.totalCents)}. Awaiting ${formatCad(row.approved_deposit_cents)} e-Transfer deposit.`,
      priority: 'high',
      tags: ['white_check_mark', 'dollar'],
      adminPath: `/admin/orders?selected=${row.id}`,
    });
  } catch {
    // Non-fatal
  }

  const amountStr = `$${(row.approved_deposit_cents / 100).toFixed(2)} CAD`;
  const renderedInstructions = settings.eTransferInstructionsTemplate
    .replace(/\{\{AMOUNT\}\}/g, amountStr)
    .replace(/\{\{INTERAC_EMAIL\}\}/g, settings.interacEmail)
    .replace(/\{\{REFERENCE\}\}/g, row.quote_number);
  return c.json({
    ok: true,
    status: 'awaiting_deposit',
    customerStatus: toCustomerFriendlyStatus('awaiting_deposit'),
    acceptedAt: nowIso,
    bcDisclosure: { ...acceptanceSnapshot, ipHash: undefined },
    approvedQuote: {
      ...confirmedObj,
      inventoryReserveByMaterial: [],
      filamentLines: approvedObj.showFilamentBreakdown ? confirmedObj.filamentLines : [],
    },
    depositInstructions: {
      interacEmail: settings.interacEmail,
      depositCents: row.approved_deposit_cents,
      reference: row.quote_number,
      instructions: renderedInstructions,
    },
  });
});

publicRoutes.post('/quotes/:token/pickup-request', async (c) => {
  const ipSalt = getRequiredSessionSecret(c.env);
  const ipH = await hashIp(c.req.raw, ipSalt);
  const rl = await checkRateLimit(c.env.DB, `pickup_req:${ipH}`, 10, 3600);
  if (!rl.allowed) {
    return c.json({ error: 'Too many pickup requests. Please try again later.' }, 429);
  }

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }

  const parsed = publicPickupRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      { error: 'Please provide a preferred pickup day/time window.' },
      400,
    );
  }

  const token = c.req.param('token')?.trim();
  if (!token || token.length < 24 || token.length > 128) {
    return c.json({ error: 'Invalid tracking link.' }, 404);
  }

  const tokenHash = await sha256Hex(token);
  const row = await c.env.DB.prepare(
    `SELECT id, quote_number, status, customer_name, pickup_notes
     FROM quotes WHERE public_token_hash = ?1`,
  )
    .bind(tokenHash)
    .first<{
      id: number;
      quote_number: string;
      status: OrderStatus;
      customer_name: string;
      pickup_notes: string;
    }>();

  if (!row) {
    return c.json({ error: 'Order not found.' }, 404);
  }

  const allowedSet = new Set<OrderStatus>(PICKUP_ADDRESS_RELEASE_STATUSES);
  if (!allowedSet.has(row.status)) {
    return c.json(
      { error: 'Pickup window requests are only available once your print is ready for pickup.' },
      409,
    );
  }

  const nowIso = new Date().toISOString();
  const preferredWindow = parsed.data.preferredWindow.trim();
  const extraNote = parsed.data.note?.trim() ?? '';
  const mergedNotes = extraNote
    ? `${row.pickup_notes ? `${row.pickup_notes}\n` : ''}[Customer pickup note] ${extraNote}`
    : row.pickup_notes;

  await c.env.DB.prepare(
    `UPDATE quotes
     SET pickup_scheduled_at = ?1,
         pickup_notes = ?2,
         updated_at = ?3
     WHERE id = ?4`,
  )
    .bind(preferredWindow, mergedNotes, nowIso, row.id)
    .run();

  await c.env.DB.prepare(
    `INSERT INTO quote_events (quote_id, from_status, to_status, actor_type, note, created_at)
     VALUES (?1, ?2, ?2, 'public', ?3, ?4)`,
  )
    .bind(row.id, row.status, `Customer requested pickup window: ${preferredWindow}`, nowIso)
    .run();

  try {
    const settings = await getBusinessSettings(c.env.DB);
    await notifyAdminEvent(c.env, settings, {
      quoteId: row.id,
      quoteNumber: row.quote_number,
      eventType: 'pickup_requested',
      title: `Pickup Requested: ${row.quote_number}`,
      message: `${row.customer_name} requested pickup: ${preferredWindow}${extraNote ? ` (${extraNote})` : ''}.`,
      priority: 'default',
      tags: ['calendar'],
      adminPath: `/admin/orders?selected=${row.id}`,
      dedupeKey: `admin:pickup_requested:${row.quote_number}:${preferredWindow}`,
      cooldownMinutes: 15,
    });
  } catch {
    // Non-fatal
  }

  return c.json({ ok: true, scheduledAt: preferredWindow });
});
