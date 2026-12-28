import {
  calculateQuote,
  publicQuoteRequestSchema,
  quoteCalculationInputSchema,
  toCustomerFriendlyStatus,
  toPublicBusinessSettings,
  validateExternalModelUrl,
  type OrderStatus,
  type PricingRules,
  type QuoteCalculationResult,
} from '@cv3dp/core';
import { Hono } from 'hono';
import type { HonoEnv } from '../types.ts';
import {
  generateRandomHex,
  generateRandomToken,
  getClientIp,
  hashIp,
  maskEmail,
  sha256Hex,
} from '../lib/crypto.ts';
import { checkRateLimit } from '../lib/rate-limit.ts';
import { ensureSeeded, getActivePricingVersion, getBusinessSettings } from '../lib/seed.ts';
import { verifyTurnstileToken } from '../lib/turnstile.ts';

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
    c.env.ENVIRONMENT === 'local' && c.env.TURNSTILE_BYPASS_LOCAL === 'true';

  c.header('Cache-Control', 'public, max-age=30');
  return c.json({
    business: publicSettings,
    pricing: {
      versionNumber: activePricing.versionNumber,
      rules: publicRules,
    },
    printers,
    features: {
      directFileUploadsEnabled: false,
      liveSpoolInventoryEnabled: false,
      turnstileEnabled: Boolean(turnstileSiteKey) && !turnstileBypass,
      turnstileSiteKey: turnstileBypass ? '' : turnstileSiteKey,
    },
  });
});

publicRoutes.post('/estimate', async (c) => {
  const ipSalt = c.env.SESSION_SECRET ?? 'cv3dp-local-salt';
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

  const activePricing = await getActivePricingVersion(c.env.DB);
  // Public endpoint always produces non-binding instant_estimate regardless of client claim.
  const estimate = calculateQuote(
    { ...parsed.data, classification: 'instant_estimate' },
    activePricing.rules,
  );

  return c.json({
    pricingVersionNumber: activePricing.versionNumber,
    estimate,
  });
});

publicRoutes.post('/quotes', async (c) => {
  const ipSalt = c.env.SESSION_SECRET ?? 'cv3dp-local-salt';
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

  const activePricing = await getActivePricingVersion(c.env.DB);
  let estimate: QuoteCalculationResult | null = null;
  if (
    typeof data.knownGrams === 'number' &&
    data.knownGrams > 0 &&
    typeof data.knownPrintMinutes === 'number' &&
    data.knownPrintMinutes > 0
  ) {
    const primaryMaterial = data.materials[0]!;
    estimate = calculateQuote(
      {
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
                totalGrams: data.knownGrams,
              },
            ],
          },
        ],
        isRush: data.isRush,
        classification: 'instant_estimate',
      },
      activePricing.rules,
    );
  }

  const trackingToken = generateRandomToken(32);
  const trackingTokenHash = await sha256Hex(trackingToken);
  const now = new Date().toISOString();
  const year = new Date().getUTCFullYear();
  const countRow = await c.env.DB.prepare('SELECT COUNT(*) as cnt FROM quotes').first<{ cnt: number }>();
  const seq = String((countRow?.cnt ?? 0) + 1).padStart(4, '0');
  let quoteNumber = `CV-${year}-${seq}`;

  const insertQuote = async (numberToUse: string) =>
    c.env.DB.prepare(
      `INSERT INTO quotes (
        quote_number, public_token_hash, status,
        customer_name, customer_email, customer_phone,
        external_model_url, model_repository, model_description,
        materials_json, quantity, dimensions_scale, intended_use,
        quality_requirement, notes, is_rush,
        known_grams, known_print_minutes,
        pricing_version_id, pricing_snapshot_json,
        estimate_json, estimated_total_cents, estimated_deposit_cents,
        ip_rights_confirmed, policy_accepted, consent_recorded_at,
        ip_hash, admin_notes, created_at, updated_at
      ) VALUES (
        ?1, ?2, 'quote_requested',
        ?3, ?4, ?5,
        ?6, ?7, ?8,
        ?9, ?10, ?11, ?12,
        ?13, ?14, ?15,
        ?16, ?17,
        ?18, ?19,
        ?20, ?21, ?22,
        1, 1, ?23,
        ?24, '', ?23, ?23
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
        data.knownGrams ?? null,
        data.knownPrintMinutes !== undefined ? Math.round(data.knownPrintMinutes) : null,
        activePricing.id,
        JSON.stringify(activePricing.rules),
        estimate ? JSON.stringify(estimate) : null,
        estimate ? estimate.grandTotalCents : null,
        estimate ? estimate.depositCents : null,
        now,
        ipH,
      )
      .run();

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

  const quoteId = Number(result.meta.last_row_id);
  await c.env.DB.prepare(
    `INSERT INTO quote_events (quote_id, from_status, to_status, actor_type, note, created_at)
     VALUES (?1, NULL, 'quote_requested', 'public', 'Customer submitted quote request.', ?2)`,
  )
    .bind(quoteId, now)
    .run();

  return c.json(
    {
      quoteNumber,
      trackingToken,
      trackingPath: `/track/${trackingToken}`,
      status: 'quote_requested',
      customerStatus: toCustomerFriendlyStatus('quote_requested'),
      pricingVersionNumber: activePricing.versionNumber,
      estimate,
    },
    201,
  );
});

publicRoutes.get('/quotes/:token', async (c) => {
  const token = c.req.param('token')?.trim();
  if (!token || token.length < 24 || token.length > 128) {
    return c.json({ error: 'Invalid tracking link.' }, 404);
  }

  const tokenHash = await sha256Hex(token);
  const row = await c.env.DB.prepare(
    `SELECT q.quote_number, q.status, q.customer_name, q.customer_email,
            q.external_model_url, q.model_repository, q.model_description,
            q.materials_json, q.quantity, q.dimensions_scale, q.intended_use,
            q.quality_requirement, q.is_rush, q.estimate_json,
            q.created_at, q.updated_at, p.version_number as pricing_version_number
     FROM quotes q
     JOIN pricing_rule_versions p ON p.id = q.pricing_version_id
     WHERE q.public_token_hash = ?1`,
  )
    .bind(tokenHash)
    .first<{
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
      created_at: string;
      updated_at: string;
      pricing_version_number: number;
    }>();

  if (!row) {
    return c.json({ error: 'Quote or order not found.' }, 404);
  }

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
    estimate: row.estimate_json ? (JSON.parse(row.estimate_json) as QuoteCalculationResult) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
});
