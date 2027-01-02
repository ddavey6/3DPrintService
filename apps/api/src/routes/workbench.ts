import {
  ORDER_STATUS_LABELS,
  adminQuoteApproveSchema,
  adminQuoteBreakdownToggleSchema,
  adminQuoteRecalculateSchema,
  calculateQuote,
  canTransitionOrderStatus,
  sanitizeDownloadFilename,
  type OrderStatus,
  type PricingRules,
  type PromoRuleSnapshot,
  type QuoteCalculationInput,
  type QuoteCalculationResult,
} from '@cv3dp/core';
import { Hono } from 'hono';
import type { HonoEnv } from '../types.ts';
import { decryptToken, getRequiredSessionSecret } from '../lib/crypto.ts';
import { notifyCustomerOrderEvent } from '../lib/notifications.ts';
import { normalizePromoCode, resolvePromoCodeForAdmin } from '../lib/promo.ts';
import { getBusinessSettings, writeAuditLog } from '../lib/seed.ts';
import {
  computeInventoryAndPrinterChecks,
  computeQuoteEstimatedProfitability,
  resolveEffectiveStockStatus,
} from '../lib/stock-matching.ts';
import { resolveFileStorage } from '../lib/storage.ts';

export const workbenchRoutes = new Hono<HonoEnv>();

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
  let failedCount = 0;

  for (const file of expired.results ?? []) {
    if (!storage || storage.provider !== file.storage_provider) {
      failedCount++;
      continue;
    }
    try {
      await storage.delete(file.storage_key);
    } catch {
      failedCount++;
      continue;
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
    details: { deletedCount, failedCount },
  });

  const remaining = await c.env.DB.prepare(
    'SELECT COUNT(*) AS n FROM quote_files WHERE deleted_at IS NULL AND expires_at <= ?1',
  ).bind(now).first<{ n: number }>();
  return c.json({ ok: true, deletedCount, failedCount, remainingCount: remaining?.n ?? 0 });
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
    `SELECT q.id, q.quote_number, q.status, q.updated_at, q.pricing_snapshot_json, q.promo_code, q.promo_snapshot_json,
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
      updated_at: string;
      pricing_snapshot_json: string;
      promo_code: string | null;
      promo_snapshot_json: string | null;
      pricing_version_number: number;
    }>();

  if (!quote) {
    return c.json({ error: 'Quote not found.' }, 404);
  }

  if (!['quote_requested','awaiting_review','awaiting_slicing','quote_prepared','quote_sent','awaiting_customer_acceptance'].includes(quote.status)) {
    return c.json({ error: 'This quote is no longer editable. Refresh to see its status.' }, 409);
  }

  const existingPromoSnapshot: PromoRuleSnapshot | null = quote.promo_snapshot_json
    ? (JSON.parse(quote.promo_snapshot_json) as PromoRuleSnapshot)
    : null;
  let effectivePromoSnapshot: PromoRuleSnapshot | null = existingPromoSnapshot;
  const requestedPromoCode =
    parsed.data.promoCode !== undefined
      ? parsed.data.promoCode
      : parsed.data.input.promoCode !== undefined && parsed.data.input.promoCode !== ''
        ? parsed.data.input.promoCode
        : undefined;

  if (requestedPromoCode !== undefined) {
    const norm = normalizePromoCode(requestedPromoCode);
    if (!norm) {
      effectivePromoSnapshot = null;
    } else {
      const resolved = await resolvePromoCodeForAdmin(c.env.DB, norm, existingPromoSnapshot);
      if (!resolved) {
        return c.json({ error: `Promo code "${norm}" was not found.` }, 400);
      }
      effectivePromoSnapshot = resolved;
    }
  }

  if (parsed.data.input.cadDesignHours > 0) {
    return c.json({ error: 'Custom CAD design is not offered.' }, 400);
  }
  const lockedRules = JSON.parse(quote.pricing_snapshot_json) as PricingRules;
  const { inventoryChecks, overallStockStatus, printerCompatibility } =
    await computeInventoryAndPrinterChecks(
      c.env.DB,
      parsed.data.input,
      lockedRules,
      parsed.data.filamentProductIds,
    );

  // Always pick the strictest status across explicit special orders, requested status, and live DB stock checks (P0-2).
  const effectiveStockStatus = resolveEffectiveStockStatus(
    parsed.data.input.stockStatus,
    overallStockStatus,
    parsed.data.input.specialOrders,
  );

  const calculationInput: QuoteCalculationInput = {
    ...parsed.data.input,
    promoRule: effectivePromoSnapshot,
    stockStatus: effectiveStockStatus,
    classification: 'reviewed_quote',
  };

  if (calculationInput.plates.some(p => p.printTimeMinutes <= 0 ||
      !p.filaments.every(f => lockedRules.materials.some(m => m.code === f.materialCode) &&
        (f.totalGrams ?? Object.values(f.breakdown ?? {}).reduce((n, g) => n + (g ?? 0), 0)) > 0))) {
    return c.json({ error: 'Every plate needs a print time and each filament needs a valid material and positive weight.' }, 400);
  }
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

  // A revision stays a preview until it is approved. Keep the sent offer intact.
  if (quote.status !== 'quote_sent' && quote.status !== 'awaiting_customer_acceptance') {
    const saved = await c.env.DB.prepare(
      `UPDATE quotes
       SET reviewed_input_json = ?1,
           estimate_json = ?2,
           estimated_total_cents = ?3,
           estimated_deposit_cents = ?4,
           assigned_printer_id = COALESCE(?5, assigned_printer_id),
           status = ?6,
           promo_code = ?7,
           promo_snapshot_json = ?8,
           updated_at = ?9
       WHERE id = ?10 AND updated_at = ?11 AND status = ?12 AND accepted_at IS NULL`,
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
        effectivePromoSnapshot?.code ?? '',
        effectivePromoSnapshot ? JSON.stringify(effectivePromoSnapshot) : null,
        now,
        id, quote.updated_at, quote.status,
      )
      .run();
    if (!saved.meta.changes) return c.json({ error: 'Quote changed. Refresh and review before continuing.' }, 409);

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
  }

  const estimatedProfitability = await computeQuoteEstimatedProfitability(
    c.env.DB,
    calculated,
    calculationInput,
    inventoryChecks,
    printerId,
  );

  return c.json({
    pricingVersionNumber: quote.pricing_version_number,
    status: nextStatus,
    statusLabel: ORDER_STATUS_LABELS[nextStatus],
    result: calculated,
    inventoryChecks,
    overallStockStatus,
    printerCompatibility,
    estimatedProfitability,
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
    `SELECT q.id, q.quote_number, q.status, q.updated_at, q.customer_name, q.customer_email, q.public_token_enc,
            q.pricing_snapshot_json, q.reviewed_input_json, q.promo_code, q.promo_snapshot_json,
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
      updated_at: string;
      customer_name: string;
      customer_email: string;
      public_token_enc: string;
      pricing_snapshot_json: string;
      reviewed_input_json: string | null;
      promo_code: string | null;
      promo_snapshot_json: string | null;
      pricing_version_number: number;
    }>();

  if (!quote) {
    return c.json({ error: 'Quote not found.' }, 404);
  }

  const existingPromoSnapshot: PromoRuleSnapshot | null = quote.promo_snapshot_json
    ? (JSON.parse(quote.promo_snapshot_json) as PromoRuleSnapshot)
    : null;
  let effectivePromoSnapshot: PromoRuleSnapshot | null = existingPromoSnapshot;
  const requestedPromoCode =
    parsed.data.promoCode !== undefined
      ? parsed.data.promoCode
      : parsed.data.input?.promoCode !== undefined && parsed.data.input.promoCode !== ''
        ? parsed.data.input.promoCode
        : undefined;

  if (requestedPromoCode !== undefined) {
    const norm = normalizePromoCode(requestedPromoCode);
    if (!norm) {
      effectivePromoSnapshot = null;
    } else {
      const resolved = await resolvePromoCodeForAdmin(c.env.DB, norm, existingPromoSnapshot);
      if (!resolved) {
        return c.json({ error: `Promo code "${norm}" was not found.` }, 400);
      }
      effectivePromoSnapshot = resolved;
    }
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

  if ((inputToUse.cadDesignHours ?? 0) > 0) {
    return c.json({ error: 'Custom CAD design is not offered.' }, 400);
  }

  const productIdsToUse: Array<number | null> =
    parsed.data.filamentProductIds ??
    (parsed.data.input ? undefined : storedProductIds) ??
    inputToUse.plates.flatMap((p) =>
      p.filaments.map((f) => (typeof f.productId === 'number' && f.productId > 0 ? f.productId : null)),
    );

  const { inventoryChecks, overallStockStatus } = await computeInventoryAndPrinterChecks(
    c.env.DB,
    inputToUse,
    lockedRules,
    productIdsToUse,
  );
  const effectiveStockStatus = resolveEffectiveStockStatus(
    inputToUse.stockStatus,
    overallStockStatus,
    inputToUse.specialOrders,
  );

  const effectiveInput: QuoteCalculationInput = {
    ...inputToUse,
    promoRule: effectivePromoSnapshot,
    stockStatus: effectiveStockStatus,
    classification: 'reviewed_quote',
  };
  if (effectiveInput.plates.some(p => p.printTimeMinutes <= 0 ||
      !p.filaments.every(f => lockedRules.materials.some(m => m.code === f.materialCode) &&
        (f.totalGrams ?? Object.values(f.breakdown ?? {}).reduce((n, g) => n + (g ?? 0), 0)) > 0))) {
    return c.json({ error: 'Every plate needs a print time and each filament needs a valid material and positive weight.' }, 400);
  }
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
        inventoryChecks,
        overallStockStatus,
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
    stockStatus: effectiveStockStatus,
    publicNote: parsed.data.publicNote ?? '',
    showFilamentBreakdown: Boolean(parsed.data.showFilamentBreakdown),
    bambuStudioReviewed: parsed.data.bambuStudioReviewed === true,
    pricingVersionNumber: quote.pricing_version_number,
  };

  const saved = await c.env.DB.prepare(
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
         promo_code = ?9,
         promo_snapshot_json = ?10,
         updated_at = ?6
     WHERE id = ?11 AND updated_at = ?12 AND status = ?13 AND accepted_at IS NULL`,
  )
    .bind(
      JSON.stringify({
        input: effectiveInput,
        filamentProductIds: productIdsToUse,
      }),
      JSON.stringify(result),
      result.grandTotalCents,
      result.depositCents,
      JSON.stringify(approvedPayload),
      nowIso,
      expiresAtIso,
      parsed.data.assignedPrinterId ?? null,
      effectivePromoSnapshot?.code ?? '',
      effectivePromoSnapshot ? JSON.stringify(effectivePromoSnapshot) : null,
      id, quote.updated_at, quote.status,
    )
    .run();
  if (!saved.meta.changes) return c.json({ error: 'Quote changed. Refresh and review before continuing.' }, 409);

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
      manualAdjustmentCents: result.manualAdjustmentCents,
      showFilamentBreakdown: approvedPayload.showFilamentBreakdown,
      bambuStudioReviewed: approvedPayload.bambuStudioReviewed,
      effectiveStockStatus,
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

  const estimatedProfitability = await computeQuoteEstimatedProfitability(
    c.env.DB,
    result,
    effectiveInput,
    inventoryChecks,
    parsed.data.assignedPrinterId ?? null,
  );

  return c.json({
    ok: true,
    id,
    quoteNumber: quote.quote_number,
    status: 'awaiting_customer_acceptance',
    statusLabel: ORDER_STATUS_LABELS.awaiting_customer_acceptance,
    approvedAt: nowIso,
    quoteExpiresAt: expiresAtIso,
    approvedQuote: approvedPayload,
    inventoryChecks,
    overallStockStatus,
    estimatedProfitability,
  });
});

workbenchRoutes.patch('/quotes/:id/breakdown-visibility', async (c) => {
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

  const parsed = adminQuoteBreakdownToggleSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'Invalid breakdown visibility setting.' }, 400);
  }

  const quote = await c.env.DB.prepare(
    `SELECT id, quote_number, approved_quote_json FROM quotes WHERE id = ?1`,
  )
    .bind(id)
    .first<{ id: number; quote_number: string; approved_quote_json: string | null }>();

  if (!quote) {
    return c.json({ error: 'Quote not found.' }, 404);
  }
  if (!quote.approved_quote_json) {
    return c.json({ error: 'Approve the quote first before sharing a filament breakdown.' }, 400);
  }

  const approvedObj = JSON.parse(quote.approved_quote_json) as Record<string, unknown>;
  approvedObj.showFilamentBreakdown = parsed.data.showFilamentBreakdown;
  const nowIso = new Date().toISOString();
  const user = c.get('adminUser')!;

  await c.env.DB.prepare(
    `UPDATE quotes SET approved_quote_json = ?1, updated_at = ?2 WHERE id = ?3`,
  )
    .bind(JSON.stringify(approvedObj), nowIso, id)
    .run();

  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'quote_breakdown_visibility_updated',
    entityType: 'quote',
    entityId: quote.quote_number,
    details: { showFilamentBreakdown: parsed.data.showFilamentBreakdown },
  });

  return c.json({
    ok: true,
    id,
    showFilamentBreakdown: parsed.data.showFilamentBreakdown,
    approvedQuote: approvedObj,
  });
});
