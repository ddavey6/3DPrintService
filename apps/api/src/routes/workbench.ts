import {
  LOW_STOCK_THRESHOLD_G,
  ORDER_STATUS_LABELS,
  adminQuoteApproveSchema,
  adminQuoteRecalculateSchema,
  calculateQuote,
  canTransitionOrderStatus,
  classifyProductAvailability,
  sanitizeDownloadFilename,
  type OrderStatus,
  type PricingRules,
  type QuoteCalculationInput,
  type QuoteCalculationResult,
} from '@cv3dp/core';
import { Hono } from 'hono';
import type { HonoEnv } from '../types.ts';
import { decryptToken, getRequiredSessionSecret } from '../lib/crypto.ts';
import { notifyCustomerOrderEvent } from '../lib/notifications.ts';
import { getBusinessSettings, writeAuditLog } from '../lib/seed.ts';
import { resolveFileStorage } from '../lib/storage.ts';

export const workbenchRoutes = new Hono<HonoEnv>();

interface InventoryCheckLine {
  plateIndex: number;
  plateName: string;
  materialCode: string;
  colourName?: string;
  matchedProductId: number | null;
  matchedProductName: string | null;
  estimatedGrams: number;
  requiredGrams: number;
  availableGrams: number;
  shortfallGrams: number;
  nominalWeightG: number;
  retailPriceCadCents: number | null;
  suggestedSpoolsToOrder: number;
  status: 'in_stock' | 'insufficient_stock' | 'special_order';
}

interface PrinterCompatibilityResult {
  id: number;
  code: string;
  name: string;
  isEnclosed: boolean;
  amsModel: string | null;
  compatible: boolean;
  reasons: string[];
}

async function computeInventoryAndPrinterChecks(
  db: D1Database,
  input: QuoteCalculationInput,
  lockedRules: PricingRules,
  filamentProductIds?: Array<number | null>,
): Promise<{
  inventoryChecks: InventoryCheckLine[];
  overallStockStatus: 'in_stock' | 'insufficient_stock' | 'special_order';
  printerCompatibility: PrinterCompatibilityResult[];
}> {
  const [productsRes, printersRes] = await Promise.all([
    db
      .prepare(
        `SELECT p.id, p.manufacturer, p.material_code, p.colour_name, p.nominal_weight_g,
                p.retail_price_cad_cents, p.special_orderable, p.is_active,
                COALESCE(SUM(CASE WHEN s.status = 'active' THEN s.remaining_g ELSE 0 END), 0) as physical_g,
                COALESCE(SUM(CASE WHEN s.status = 'active' THEN s.reserved_g ELSE 0 END), 0) as reserved_g
         FROM filament_products p
         LEFT JOIN spools s ON s.product_id = p.id AND s.status = 'active'
         WHERE p.is_active = 1
         GROUP BY p.id`,
      )
      .all<{
        id: number;
        manufacturer: string;
        material_code: string;
        colour_name: string;
        nominal_weight_g: number;
        retail_price_cad_cents: number | null;
        special_orderable: number;
        is_active: number;
        physical_g: number;
        reserved_g: number;
      }>(),
    db
      .prepare(
        `SELECT id, code, name, is_enclosed, ams_model, supported_materials_json
         FROM printers ORDER BY id ASC`,
      )
      .all<{
        id: number;
        code: string;
        name: string;
        is_enclosed: number;
        ams_model: string | null;
        supported_materials_json: string;
      }>(),
  ]);

  const products = productsRes.results ?? [];
  const byId = new Map(products.map((p) => [p.id, p]));
  const reserveFactor = 1 + lockedRules.inventoryReservePercent / 100;

  const inventoryChecks: InventoryCheckLine[] = [];
  let flatIdx = 0;

  input.plates.forEach((plate, plateIndex) => {
    const plateName = plate.name?.trim() || `Plate ${plateIndex + 1}`;
    const copies = Math.max(1, Math.floor(plate.copies ?? 1));
    const multiplier = plate.quantitiesAlreadyMultiplied ? 1 : copies;

    for (const item of plate.filaments) {
      const explicitPid = filamentProductIds?.[flatIdx] ?? null;
      flatIdx += 1;

      const breakdownSum = item.breakdown
        ? (item.breakdown.modelGrams ?? 0) +
          (item.breakdown.supportGrams ?? 0) +
          (item.breakdown.supportInterfaceGrams ?? 0) +
          (item.breakdown.flushedGrams ?? 0) +
          (item.breakdown.primeTowerGrams ?? 0) +
          (item.breakdown.brimGrams ?? 0) +
          (item.breakdown.otherGrams ?? 0)
        : 0;
      const baseGrams =
        typeof item.totalGrams === 'number' && Number.isFinite(item.totalGrams)
          ? Math.max(0, item.totalGrams)
          : Math.max(0, breakdownSum);
      const estimatedGrams = Math.round(baseGrams * multiplier * 100) / 100;
      const requiredGrams = Math.ceil(estimatedGrams * reserveFactor);

      let matched = explicitPid ? byId.get(explicitPid) ?? null : null;
      if (!matched) {
        const colourLower = (item.colourName ?? '').trim().toLowerCase();
        const sameMat = products.filter((p) => p.material_code === item.materialCode);
        if (colourLower) {
          matched =
            sameMat.find(
              (p) =>
                p.colour_name.toLowerCase() === colourLower ||
                colourLower.includes(p.colour_name.toLowerCase()),
            ) ?? null;
        }
        if (!matched && sameMat.length > 0) {
          // Pick the stocked product with the most available filament for this material
          const sorted = [...sameMat].sort(
            (a, b) => (b.physical_g - b.reserved_g) - (a.physical_g - a.reserved_g),
          );
          if ((sorted[0]!.physical_g - sorted[0]!.reserved_g) > 0) {
            matched = sorted[0]!;
          }
        }
      }

      if (matched) {
        const avail = classifyProductAvailability({
          isActive: matched.is_active === 1,
          specialOrderable: matched.special_orderable === 1,
          physicalGrams: Number(matched.physical_g || 0),
          reservedGrams: Number(matched.reserved_g || 0),
          lowStockThresholdG: LOW_STOCK_THRESHOLD_G,
        });
        const availableGrams = avail.availableGrams;
        const shortfallGrams = Math.max(0, Math.round((requiredGrams - availableGrams) * 100) / 100);
        const nominalWeightG = matched.nominal_weight_g || 1000;
        const suggestedSpoolsToOrder =
          shortfallGrams > 0 ? Math.max(1, Math.ceil(shortfallGrams / nominalWeightG)) : 0;
        const lineStatus: InventoryCheckLine['status'] =
          shortfallGrams <= 0
            ? 'in_stock'
            : avail.status === 'special_order'
              ? 'special_order'
              : 'insufficient_stock';

        inventoryChecks.push({
          plateIndex,
          plateName,
          materialCode: item.materialCode,
          colourName: item.colourName,
          matchedProductId: matched.id,
          matchedProductName: `${matched.manufacturer} ${matched.colour_name}`,
          estimatedGrams,
          requiredGrams,
          availableGrams,
          shortfallGrams,
          nominalWeightG,
          retailPriceCadCents: matched.retail_price_cad_cents,
          suggestedSpoolsToOrder,
          status: lineStatus,
        });
      } else {
        const sameMatPool = products.filter((p) => p.material_code === item.materialCode);
        const poolAvail = sameMatPool.reduce(
          (acc, p) => acc + Math.max(0, Number(p.physical_g || 0) - Number(p.reserved_g || 0)),
          0,
        );
        const availableGrams = Math.round(poolAvail * 10) / 10;
        const shortfallGrams = Math.max(0, Math.round((requiredGrams - availableGrams) * 100) / 100);
        const lineStatus: InventoryCheckLine['status'] =
          shortfallGrams <= 0
            ? 'in_stock'
            : item.colourName?.trim()
              ? 'special_order'
              : 'insufficient_stock';

        inventoryChecks.push({
          plateIndex,
          plateName,
          materialCode: item.materialCode,
          colourName: item.colourName,
          matchedProductId: null,
          matchedProductName: null,
          estimatedGrams,
          requiredGrams,
          availableGrams,
          shortfallGrams,
          nominalWeightG: 1000,
          retailPriceCadCents: null,
          suggestedSpoolsToOrder: shortfallGrams > 0 ? Math.max(1, Math.ceil(shortfallGrams / 1000)) : 0,
          status: lineStatus,
        });
      }
    }
  });

  let overallStockStatus: 'in_stock' | 'insufficient_stock' | 'special_order' = 'in_stock';
  if (inventoryChecks.some((c) => c.status === 'special_order')) {
    overallStockStatus = 'special_order';
  } else if (inventoryChecks.some((c) => c.status === 'insufficient_stock')) {
    overallStockStatus = 'insufficient_stock';
  }

  // Evaluate printer compatibility
  const matRuleMap = new Map(lockedRules.materials.map((m) => [m.code, m]));
  const usedMaterialCodes = Array.from(
    new Set(input.plates.flatMap((p) => p.filaments.map((f) => f.materialCode))),
  );
  const maxColoursOnPlate = Math.max(
    1,
    ...input.plates.map((p) => p.filaments.length),
  );

  const printerCompatibility: PrinterCompatibilityResult[] = (printersRes.results ?? []).map((pr) => {
    const supported = new Set(JSON.parse(pr.supported_materials_json) as string[]);
    const reasons: string[] = [];
    for (const code of usedMaterialCodes) {
      const rule = matRuleMap.get(code);
      if (rule?.requiresEnclosure && pr.is_enclosed !== 1) {
        reasons.push(`${rule.name} requires an enclosed heated chamber.`);
      }
      if (supported.size > 0 && !supported.has(code)) {
        reasons.push(`${rule?.name ?? code} is not listed as supported on ${pr.name}.`);
      }
    }
    if (maxColoursOnPlate > 1 && !pr.ams_model) {
      reasons.push(`Multi-colour plate (${maxColoursOnPlate} filaments) has no AMS attached.`);
    }
    return {
      id: pr.id,
      code: pr.code,
      name: pr.name,
      isEnclosed: pr.is_enclosed === 1,
      amsModel: pr.ams_model,
      compatible: reasons.length === 0,
      reasons,
    };
  });

  return { inventoryChecks, overallStockStatus, printerCompatibility };
}

workbenchRoutes.get('/quotes/:id/files/:fileId/download', async (c) => {
  const quoteId = Number(c.req.param('id'));
  const fileId = Number(c.req.param('fileId'));
  if (!Number.isInteger(quoteId) || quoteId <= 0 || !Number.isInteger(fileId) || fileId <= 0) {
    return c.json({ error: 'Invalid quote or file ID.' }, 400);
  }

  const row = await c.env.DB.prepare(
    `SELECT id, sanitized_filename, mime_type, storage_provider, storage_key
     FROM quote_files
     WHERE id = ?1 AND quote_id = ?2 AND deleted_at IS NULL`,
  )
    .bind(fileId, quoteId)
    .first<{
      id: number;
      sanitized_filename: string;
      mime_type: string;
      storage_provider: string;
      storage_key: string;
    }>();

  if (!row) {
    return c.json({ error: 'File not found.' }, 404);
  }

  const storage = resolveFileStorage(c.env);
  if (!storage || storage.provider !== row.storage_provider) {
    return c.json({ error: `Storage backend "${row.storage_provider}" is not configured in this environment.` }, 503);
  }

  const bytes = await storage.download(row.storage_key);
  if (!bytes) {
    return c.json({ error: 'File data is missing from storage.' }, 404);
  }

  const safeBuf = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  safeBuf.set(bytes);

  return new Response(safeBuf, {
    status: 200,
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${sanitizeDownloadFilename(row.sanitized_filename)}"`,
      'Content-Length': String(safeBuf.byteLength),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
});

workbenchRoutes.delete('/quotes/:id/files/:fileId', async (c) => {
  const quoteId = Number(c.req.param('id'));
  const fileId = Number(c.req.param('fileId'));
  if (!Number.isInteger(quoteId) || quoteId <= 0 || !Number.isInteger(fileId) || fileId <= 0) {
    return c.json({ error: 'Invalid quote or file ID.' }, 400);
  }

  const row = await c.env.DB.prepare(
    `SELECT id, sanitized_filename, storage_provider, storage_key
     FROM quote_files
     WHERE id = ?1 AND quote_id = ?2 AND deleted_at IS NULL`,
  )
    .bind(fileId, quoteId)
    .first<{
      id: number;
      sanitized_filename: string;
      storage_provider: string;
      storage_key: string;
    }>();

  if (!row) {
    return c.json({ error: 'File not found.' }, 404);
  }

  const storage = resolveFileStorage(c.env);
  if (storage && storage.provider === row.storage_provider) {
    await storage.delete(row.storage_key);
  }

  const now = new Date().toISOString();
  const user = c.get('adminUser')!;
  await c.env.DB.prepare('UPDATE quote_files SET deleted_at = ?1 WHERE id = ?2')
    .bind(now, fileId)
    .run();

  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'quote_file_deleted',
    entityType: 'quote_file',
    entityId: String(fileId),
    details: { quoteId, filename: row.sanitized_filename },
  });

  return c.json({ ok: true, id: fileId });
});

workbenchRoutes.post('/files/cleanup-expired', async (c) => {
  const now = new Date().toISOString();
  const expired = await c.env.DB.prepare(
    `SELECT id, sanitized_filename, storage_provider, storage_key
     FROM quote_files
     WHERE deleted_at IS NULL AND expires_at <= ?1
     ORDER BY expires_at ASC
     LIMIT 25`,
  )
    .bind(now)
    .all<{
      id: number;
      sanitized_filename: string;
      storage_provider: string;
      storage_key: string;
    }>();

  const storage = resolveFileStorage(c.env);
  let deletedCount = 0;

  for (const file of expired.results ?? []) {
    if (storage && storage.provider === file.storage_provider) {
      await storage.delete(file.storage_key);
    }
    await c.env.DB.prepare('UPDATE quote_files SET deleted_at = ?1 WHERE id = ?2')
      .bind(now, file.id)
      .run();
    deletedCount += 1;
  }

  const user = c.get('adminUser')!;
  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'expired_files_cleaned',
    entityType: 'quote_file',
    entityId: 'batch',
    details: { deletedCount },
  });

  return c.json({ ok: true, deletedCount });
});

workbenchRoutes.post('/quotes/:id/recalculate', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ error: 'Invalid quote ID.' }, 400);
  }

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }

  const parsed = adminQuoteRecalculateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      { error: 'Invalid quote calculation input.', issues: parsed.error.flatten().fieldErrors },
      400,
    );
  }

  const quote = await c.env.DB.prepare(
    `SELECT q.id, q.quote_number, q.status, q.pricing_snapshot_json, p.version_number as pricing_version_number
     FROM quotes q
     JOIN pricing_rule_versions p ON p.id = q.pricing_version_id
     WHERE q.id = ?1`,
  )
    .bind(id)
    .first<{
      id: number;
      quote_number: string;
      status: OrderStatus;
      pricing_snapshot_json: string;
      pricing_version_number: number;
    }>();

  if (!quote) {
    return c.json({ error: 'Quote not found.' }, 404);
  }

  const lockedRules = JSON.parse(quote.pricing_snapshot_json) as PricingRules;
  const { inventoryChecks, overallStockStatus, printerCompatibility } =
    await computeInventoryAndPrinterChecks(
      c.env.DB,
      parsed.data.input,
      lockedRules,
      parsed.data.filamentProductIds,
    );

  // Use explicit special-order lines or detected stock status
  const effectiveStockStatus =
    parsed.data.input.specialOrders && parsed.data.input.specialOrders.length > 0
      ? 'special_order'
      : parsed.data.input.stockStatus !== 'in_stock'
        ? parsed.data.input.stockStatus
        : overallStockStatus;

  const calculationInput: QuoteCalculationInput = {
    ...parsed.data.input,
    stockStatus: effectiveStockStatus,
    classification: 'reviewed_quote',
  };

  const calculated = calculateQuote(calculationInput, lockedRules);
  const now = new Date().toISOString();
  const user = c.get('adminUser')!;

  let nextStatus: OrderStatus = quote.status;
  if (
    parsed.data.saveAsPrepared &&
    (quote.status === 'quote_requested' ||
      quote.status === 'awaiting_review' ||
      quote.status === 'awaiting_slicing')
  ) {
    nextStatus = 'quote_prepared';
  }

  const printerId =
    parsed.data.assignedPrinterId !== undefined ? parsed.data.assignedPrinterId : null;

  await c.env.DB.prepare(
    `UPDATE quotes
     SET reviewed_input_json = ?1,
         estimate_json = ?2,
         estimated_total_cents = ?3,
         estimated_deposit_cents = ?4,
         assigned_printer_id = COALESCE(?5, assigned_printer_id),
         status = ?6,
         updated_at = ?7
     WHERE id = ?8`,
  )
    .bind(
      JSON.stringify({
        input: calculationInput,
        filamentProductIds: parsed.data.filamentProductIds ?? [],
      }),
      JSON.stringify(calculated),
      calculated.grandTotalCents,
      calculated.depositCents,
      printerId,
      nextStatus,
      now,
      id,
    )
    .run();

  if (parsed.data.slicerImport) {
    const si = parsed.data.slicerImport;
    await c.env.DB.prepare(
      `INSERT INTO slicer_imports (
        quote_id, source_type, filename, confidence, extracted_summary_json, warnings_json, created_by_user_id, created_at
      ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
    )
      .bind(
        id,
        si.sourceType,
        si.filename ?? '',
        si.confidence ?? null,
        JSON.stringify(si.extractedSummary ?? {}),
        JSON.stringify(si.warnings ?? []),
        user.id,
        now,
      )
      .run();
  }

  if (nextStatus !== quote.status) {
    await c.env.DB.prepare(
      `INSERT INTO quote_events (quote_id, from_status, to_status, actor_type, actor_id, note, created_at)
       VALUES (?1, ?2, ?3, 'admin', ?4, 'Quote prepared in workbench.', ?5)`,
    )
      .bind(id, quote.status, nextStatus, user.id, now)
      .run();
  }

  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'quote_recalculated',
    entityType: 'quote',
    entityId: quote.quote_number,
    details: {
      pricingVersionNumber: quote.pricing_version_number,
      grandTotalCents: calculated.grandTotalCents,
      overallStockStatus,
      saveAsPrepared: parsed.data.saveAsPrepared,
    },
  });

  return c.json({
    pricingVersionNumber: quote.pricing_version_number,
    status: nextStatus,
    statusLabel: ORDER_STATUS_LABELS[nextStatus],
    result: calculated,
    inventoryChecks,
    overallStockStatus,
    printerCompatibility,
  });
});

workbenchRoutes.post('/quotes/:id/approve', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ error: 'Invalid quote ID.' }, 400);
  }

  let rawBody: unknown = {};
  try {
    const text = await c.req.text();
    if (text.trim()) rawBody = JSON.parse(text);
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }

  const parsed = adminQuoteApproveSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      { error: 'Invalid approval parameters.', issues: parsed.error.flatten().fieldErrors },
      400,
    );
  }

  const quote = await c.env.DB.prepare(
    `SELECT q.id, q.quote_number, q.status, q.customer_name, q.customer_email, q.public_token_enc,
            q.pricing_snapshot_json, q.reviewed_input_json,
            p.version_number as pricing_version_number
     FROM quotes q
     JOIN pricing_rule_versions p ON p.id = q.pricing_version_id
     WHERE q.id = ?1`,
  )
    .bind(id)
    .first<{
      id: number;
      quote_number: string;
      status: OrderStatus;
      customer_name: string;
      customer_email: string;
      public_token_enc: string;
      pricing_snapshot_json: string;
      reviewed_input_json: string | null;
      pricing_version_number: number;
    }>();

  if (!quote) {
    return c.json({ error: 'Quote not found.' }, 404);
  }

  const lockedRules = JSON.parse(quote.pricing_snapshot_json) as PricingRules;
  let storedInput: QuoteCalculationInput | null = null;
  let storedProductIds: Array<number | null> | undefined;
  if (quote.reviewed_input_json) {
    const parsedStored = JSON.parse(quote.reviewed_input_json) as {
      input?: QuoteCalculationInput;
      filamentProductIds?: Array<number | null>;
    };
    storedInput = parsedStored.input ?? null;
    storedProductIds = parsedStored.filamentProductIds;
  }

  const inputToUse = parsed.data.input ?? storedInput;
  if (!inputToUse) {
    return c.json(
      { error: 'Recalculate slicing values in the workbench before approving this quote.' },
      400,
    );
  }

  const effectiveInput: QuoteCalculationInput = {
    ...inputToUse,
    classification: 'reviewed_quote',
  };
  const result: QuoteCalculationResult = calculateQuote(effectiveInput, lockedRules);

  if (result.warnings.some((w) => w.code === 'NO_SLICER_DATA') || result.grandTotalCents <= 0) {
    return c.json(
      { error: 'Cannot approve a quote with no slicer grams/time or a $0.00 total.' },
      400,
    );
  }

  if (
    result.warnings.some((w) => w.code === 'PROCUREMENT_EXCEEDS_TOTAL') &&
    !parsed.data.allowProcurementExceedsTotal
  ) {
    return c.json(
      {
        error:
          'Special-order procurement cost exceeds the total quote price. Adjust pricing or explicitly confirm override before approving.',
        code: 'PROCUREMENT_EXCEEDS_TOTAL',
        result,
      },
      409,
    );
  }

  // Validate state-machine path to awaiting_customer_acceptance
  const transitionPath: OrderStatus[] = [];
  if (quote.status === 'awaiting_customer_acceptance') {
    // Allow re-approving updated terms before customer accepts
  } else if (quote.status === 'quote_sent') {
    transitionPath.push('awaiting_customer_acceptance');
  } else if (quote.status === 'quote_prepared') {
    transitionPath.push('quote_sent', 'awaiting_customer_acceptance');
  } else if (
    quote.status === 'quote_requested' ||
    quote.status === 'awaiting_review' ||
    quote.status === 'awaiting_slicing'
  ) {
    transitionPath.push('quote_prepared', 'quote_sent', 'awaiting_customer_acceptance');
  } else {
    return c.json(
      {
        error: `Cannot approve quote from current status "${ORDER_STATUS_LABELS[quote.status]}".`,
      },
      409,
    );
  }

  // Sanity-check every step against ALLOWED_ORDER_TRANSITIONS
  let cursor: OrderStatus = quote.status;
  for (const step of transitionPath) {
    if (!canTransitionOrderStatus(cursor, step)) {
      return c.json({ error: `Invalid workflow transition ${cursor} → ${step}.` }, 409);
    }
    cursor = step;
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAtIso = new Date(
    now.getTime() + (parsed.data.expiryDays ?? 14) * 24 * 60 * 60 * 1000,
  ).toISOString();
  const user = c.get('adminUser')!;

  const approvedPayload = {
    ...result,
    publicNote: parsed.data.publicNote ?? '',
    pricingVersionNumber: quote.pricing_version_number,
  };

  await c.env.DB.prepare(
    `UPDATE quotes
     SET status = 'awaiting_customer_acceptance',
         reviewed_input_json = ?1,
         estimate_json = ?2,
         estimated_total_cents = ?3,
         estimated_deposit_cents = ?4,
         approved_quote_json = ?5,
         approved_total_cents = ?3,
         approved_deposit_cents = ?4,
         approved_at = ?6,
         quote_expires_at = ?7,
         assigned_printer_id = COALESCE(?8, assigned_printer_id),
         updated_at = ?6
     WHERE id = ?9`,
  )
    .bind(
      JSON.stringify({
        input: effectiveInput,
        filamentProductIds: parsed.data.filamentProductIds ?? storedProductIds ?? [],
      }),
      JSON.stringify(result),
      result.grandTotalCents,
      result.depositCents,
      JSON.stringify(approvedPayload),
      nowIso,
      expiresAtIso,
      parsed.data.assignedPrinterId ?? null,
      id,
    )
    .run();

  let fromState: OrderStatus = quote.status;
  for (const step of transitionPath) {
    await c.env.DB.prepare(
      `INSERT INTO quote_events (quote_id, from_status, to_status, actor_type, actor_id, note, created_at)
       VALUES (?1, ?2, ?3, 'admin', ?4, ?5, ?6)`,
    )
      .bind(
        id,
        fromState,
        step,
        user.id,
        step === 'awaiting_customer_acceptance'
          ? 'Quote approved and ready for customer acceptance.'
          : 'Quote prepared and sent.',
        nowIso,
      )
      .run();
    fromState = step;
  }

  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'quote_approved',
    entityType: 'quote',
    entityId: quote.quote_number,
    details: {
      pricingVersionNumber: quote.pricing_version_number,
      approvedTotalCents: result.grandTotalCents,
      approvedDepositCents: result.depositCents,
      expiresAt: expiresAtIso,
    },
  });

  try {
    const settings = await getBusinessSettings(c.env.DB);
    const ipSalt = getRequiredSessionSecret(c.env);
    const rawToken = quote.public_token_enc
      ? await decryptToken(quote.public_token_enc, ipSalt)
      : null;
    await notifyCustomerOrderEvent(c.env, settings, {
      quoteId: id,
      quoteNumber: quote.quote_number,
      customerName: quote.customer_name,
      customerEmail: quote.customer_email,
      eventType: 'quote_ready',
      totalCents: result.grandTotalCents,
      depositCents: result.depositCents,
      balanceCents: result.balanceAtPickupCents,
      trackingPath: rawToken ? `/track/${rawToken}` : null,
      customNote: parsed.data.publicNote,
    });
  } catch {
    // Notification errors must not fail quote approval
  }

  return c.json({
    ok: true,
    id,
    quoteNumber: quote.quote_number,
    status: 'awaiting_customer_acceptance',
    statusLabel: ORDER_STATUS_LABELS.awaiting_customer_acceptance,
    approvedAt: nowIso,
    quoteExpiresAt: expiresAtIso,
    approvedQuote: approvedPayload,
  });
});
