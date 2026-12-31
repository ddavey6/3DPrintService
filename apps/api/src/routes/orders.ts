import {
  ALLOWED_ORDER_TRANSITIONS,
  LOW_STOCK_THRESHOLD_G,
  MEASUREMENT_RELIABILITY,
  ORDER_STATUS_LABELS,
  PAYMENT_ENTRY_LABELS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATE_LABELS,
  adminManualNotifySchema,
  adminOrderReserveSchema,
  adminOrderTransitionSchema,
  adminRecordPaymentSchema,
  adminTestNotificationSchema,
  canTransitionOrderStatus,
  computePaymentSummary,
  computePickupDeadlineIso,
  formatCad,
  planSpoolAllocation,
  requiresDepositBeforeProduction,
  shouldReleasePickupAddress,
  type OrderStatus,
  type PaymentEntryType,
  type PaymentMethod,
  type PaymentSummary,
  type PricingRules,
  type QuoteCalculationInput,
  type SpoolLocation,
  type SpoolStatus,
} from '@cv3dp/core';
import { Hono } from 'hono';
import type { HonoEnv } from '../types.ts';
import { decryptToken, getRequiredSessionSecret } from '../lib/crypto.ts';
import {
  getNotificationProviderStatus,
  notifyAdminEvent,
  notifyCustomerOrderEvent,
} from '../lib/notifications.ts';
import { getBusinessSettings, writeAuditLog } from '../lib/seed.ts';
import { matchExactCatalogueProduct } from '../lib/stock-matching.ts';
import { base64UrlDecode, isValidPushEndpoint } from '../lib/web-push.ts';

export const orderRoutes = new Hono<HonoEnv>();

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export interface PaymentRecordRow {
  id: number;
  quoteId: number;
  quoteNumber?: string;
  entryType: PaymentEntryType;
  entryLabel: string;
  method: PaymentMethod;
  methodLabel: string;
  amountCents: number;
  currency: string;
  referenceCode: string;
  payerName: string;
  notes: string;
  receivedAt: string;
  createdAt: string;
}

export async function loadOrderPayments(
  db: D1Database,
  quoteId: number,
  orderTotalCents: number,
  requiredDepositCents: number,
): Promise<{ payments: PaymentRecordRow[]; paymentSummary: PaymentSummary }> {
  const res = await db
    .prepare(
      `SELECT id, quote_id, entry_type, method, amount_cents, currency,
              reference_code, payer_name, notes, received_at, created_at
       FROM payments
       WHERE quote_id = ?1
       ORDER BY received_at DESC, id DESC`,
    )
    .bind(quoteId)
    .all<{
      id: number;
      quote_id: number;
      entry_type: PaymentEntryType;
      method: PaymentMethod;
      amount_cents: number;
      currency: string;
      reference_code: string;
      payer_name: string;
      notes: string;
      received_at: string;
      created_at: string;
    }>();

  const payments: PaymentRecordRow[] = (res.results ?? []).map((p) => ({
    id: p.id,
    quoteId: p.quote_id,
    entryType: p.entry_type,
    entryLabel: PAYMENT_ENTRY_LABELS[p.entry_type] ?? p.entry_type,
    method: p.method,
    methodLabel: PAYMENT_METHOD_LABELS[p.method] ?? p.method,
    amountCents: Number(p.amount_cents),
    currency: p.currency,
    referenceCode: p.reference_code,
    payerName: p.payer_name,
    notes: p.notes,
    receivedAt: p.received_at,
    createdAt: p.created_at,
  }));

  const paymentSummary = computePaymentSummary(
    orderTotalCents,
    requiredDepositCents,
    payments.map((p) => ({ entryType: p.entryType, amountCents: p.amountCents })),
  );

  return { payments, paymentSummary };
}

export async function checkDepositGateForQuote(
  db: D1Database,
  quoteId: number,
  approvedTotalCents: number | null,
  approvedDepositCents: number | null,
): Promise<{ ok: boolean; paymentSummary: PaymentSummary }> {
  const total = approvedTotalCents ?? 0;
  const reqDeposit = approvedDepositCents ?? 0;
  const { paymentSummary } = await loadOrderPayments(db, quoteId, total, reqDeposit);
  if (approvedDepositCents === null && approvedTotalCents === null) {
    return { ok: false, paymentSummary };
  }
  return { ok: paymentSummary.depositSatisfied, paymentSummary };
}

async function autoReserveOrderFilament(
  db: D1Database,
  params: {
    quoteId: number;
    quoteNumber: string;
    reviewedInputJson: string | null;
    pricingSnapshotJson: string;
    reservePercent?: number;
    riskLevel?: 'standard' | 'high_risk' | 'custom';
    notes?: string;
    userId: number;
  },
): Promise<{
  alreadyReserved: boolean;
  reservedCount: number;
  totalReservedGrams: number;
  warnings: string[];
  allocations: Array<{ spoolId: number; spoolCode: string; grams: number }>;
}> {
  const existing = await db
    .prepare(`SELECT COUNT(*) as cnt FROM spool_reservations WHERE quote_id = ?1 AND status = 'active'`)
    .bind(params.quoteId)
    .first<{ cnt: number }>();

  if ((existing?.cnt ?? 0) > 0) {
    return { alreadyReserved: true, reservedCount: 0, totalReservedGrams: 0, warnings: [], allocations: [] };
  }

  if (!params.reviewedInputJson) {
    return {
      alreadyReserved: false,
      reservedCount: 0,
      totalReservedGrams: 0,
      warnings: ['No reviewed slicing breakdown saved yet; reserve manually in Inventory if needed.'],
      allocations: [],
    };
  }

  const parsed = JSON.parse(params.reviewedInputJson) as {
    input?: QuoteCalculationInput;
    filamentProductIds?: Array<number | null>;
  };
  const input = parsed.input;
  if (!input?.plates?.length) {
    return {
      alreadyReserved: false,
      reservedCount: 0,
      totalReservedGrams: 0,
      warnings: ['No sliced plates found to reserve.'],
      allocations: [],
    };
  }

  const lockedRules = JSON.parse(params.pricingSnapshotJson) as PricingRules;
  const reservePercent = params.reservePercent ?? lockedRules.inventoryReservePercent ?? 15;
  const productsRes = await db
    .prepare(
      `SELECT id, manufacturer, material_code, colour_name, nominal_weight_g
       FROM filament_products WHERE is_active = 1`,
    )
    .all<{
      id: number;
      manufacturer: string;
      material_code: string;
      colour_name: string;
      nominal_weight_g: number;
    }>();
  const products = productsRes.results ?? [];
  const byId = new Map(products.map((p) => [p.id, p]));

  // Aggregate estimated grams per filament product
  const requiredByProduct = new Map<number, number>();
  const warnings: string[] = [];
  let flatIdx = 0;

  for (const plate of input.plates) {
    const copies = Math.max(1, Math.floor(plate.copies ?? 1));
    const multiplier = plate.quantitiesAlreadyMultiplied ? 1 : copies;

    for (const f of plate.filaments) {
      const explicitPid = parsed.filamentProductIds?.[flatIdx] ?? null;
      flatIdx += 1;

      const breakdownSum = f.breakdown
        ? (f.breakdown.modelGrams ?? 0) +
          (f.breakdown.supportGrams ?? 0) +
          (f.breakdown.supportInterfaceGrams ?? 0) +
          (f.breakdown.flushedGrams ?? 0) +
          (f.breakdown.primeTowerGrams ?? 0) +
          (f.breakdown.brimGrams ?? 0) +
          (f.breakdown.otherGrams ?? 0)
        : 0;
      const baseG =
        typeof f.totalGrams === 'number' && Number.isFinite(f.totalGrams)
          ? Math.max(0, f.totalGrams)
          : Math.max(0, breakdownSum);
      const estG = round1(baseG * multiplier);
      if (estG <= 0) continue;

      const matched = matchExactCatalogueProduct(products, byId, {
        explicitProductId: explicitPid,
        materialCode: f.materialCode,
        colourName: f.colourName,
      });

      if (!matched) {
        warnings.push(
          `Could not match exact catalogue product for ${f.materialCode}${f.colourName ? ` (${f.colourName})` : ''} (${estG} g). Select the exact colour variant before reserving.`,
        );
        continue;
      }
      requiredByProduct.set(matched.id, round1((requiredByProduct.get(matched.id) ?? 0) + estG));
    }
  }

  if (requiredByProduct.size === 0) {
    return { alreadyReserved: false, reservedCount: 0, totalReservedGrams: 0, warnings, allocations: [] };
  }

  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];
  const allocations: Array<{ spoolId: number; spoolCode: string; grams: number }> = [];
  let totalReservedGrams = 0;

  for (const [productId, estG] of requiredByProduct.entries()) {
    const prod = byId.get(productId)!;
    const spoolRows = await db
      .prepare(
        `SELECT id, spool_code, location, status, remaining_g, reserved_g, ams_slot
         FROM spools WHERE product_id = ?1 AND status = 'active'`,
      )
      .bind(productId)
      .all<{
        id: number;
        spool_code: string;
        location: SpoolLocation;
        status: SpoolStatus;
        remaining_g: number;
        reserved_g: number;
        ams_slot: number | null;
      }>();

    const plan = planSpoolAllocation({
      spools: (spoolRows.results ?? []).map((s) => ({
        id: s.id,
        spoolCode: s.spool_code,
        location: s.location,
        status: s.status,
        remainingG: Number(s.remaining_g),
        reservedG: Number(s.reserved_g),
        amsSlot: s.ams_slot,
      })),
      nominalWeightG: prod.nominal_weight_g,
      estimatedGrams: estG,
      reservePercent,
      allowMultiSpoolSwap: true,
    });

    if (!plan.canFulfill || plan.allocations.length === 0) {
      warnings.push(
        `Insufficient stock for ${prod.manufacturer} ${prod.colour_name} (need ${plan.requiredGrams} g, shortfall ${plan.shortfallGrams} g).`,
      );
      continue;
    }

    for (const alloc of plan.allocations) {
      const shareEstG = Math.max(
        0.1,
        round1((alloc.allocateGrams / Math.max(1, plan.requiredGrams)) * estG),
      );
      statements.push(
        db
          .prepare(
            `INSERT INTO spool_reservations (
               quote_id, order_reference, spool_id, product_id,
               estimated_grams, reserve_percent, reserved_grams,
               status, risk_level, notes, created_by_user_id, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'active', ?8, ?9, ?10, ?11)`,
          )
          .bind(
            params.quoteId,
            params.quoteNumber,
            alloc.spoolId,
            productId,
            shareEstG,
            reservePercent,
            alloc.allocateGrams,
            params.riskLevel ?? 'standard',
            params.notes?.trim() || `Auto-reserved for order ${params.quoteNumber}`,
            params.userId,
            now,
          ),
      );
      allocations.push({ spoolId: alloc.spoolId, spoolCode: alloc.spoolCode, grams: alloc.allocateGrams });
      totalReservedGrams = round1(totalReservedGrams + alloc.allocateGrams);
    }
  }

  if (statements.length === 0) {
    return { alreadyReserved: false, reservedCount: 0, totalReservedGrams: 0, warnings, allocations: [] };
  }

  statements.push(
    db
      .prepare(
        `INSERT INTO audit_logs (actor_type, actor_id, action, entity_type, entity_id, details_json, ip_hash, created_at)
         VALUES ('admin', ?1, 'order_filament_reserved', 'quote', ?2, ?3, '', ?4)`,
      )
      .bind(
        params.userId,
        params.quoteNumber,
        JSON.stringify({ reservedCount: allocations.length, totalReservedGrams, reservePercent }),
        now,
      ),
  );

  await db.batch(statements);
  return {
    alreadyReserved: false,
    reservedCount: allocations.length,
    totalReservedGrams,
    warnings,
    allocations,
  };
}

async function consumeActiveOrderReservations(
  db: D1Database,
  params: {
    quoteId: number;
    quoteNumber: string;
    userId: number;
    actualConsumedGrams?: number;
  },
): Promise<{
  consumedCount: number;
  totalConsumedGrams: number;
  lowStockSpools: Array<{ spoolCode: string; colourName: string; remainingG: number }>;
}> {
  const activeRes = await db
    .prepare(
      `SELECT r.id, r.spool_id, r.estimated_grams, r.reserved_grams,
              s.spool_code, s.remaining_g, s.reserved_g, p.colour_name
       FROM spool_reservations r
       JOIN spools s ON s.id = r.spool_id
       JOIN filament_products p ON p.id = r.product_id
       WHERE r.quote_id = ?1 AND r.status = 'active'
       ORDER BY r.id ASC`,
    )
    .bind(params.quoteId)
    .all<{
      id: number;
      spool_id: number;
      estimated_grams: number;
      reserved_grams: number;
      spool_code: string;
      remaining_g: number;
      reserved_g: number;
      colour_name: string;
    }>();

  const rows = activeRes.results ?? [];
  if (rows.length === 0) {
    return { consumedCount: 0, totalConsumedGrams: 0, lowStockSpools: [] };
  }

  const now = new Date().toISOString();
  const totalEst = rows.reduce((acc, r) => acc + Number(r.estimated_grams), 0);
  const statements: D1PreparedStatement[] = [];
  const lowStockSpools: Array<{ spoolCode: string; colourName: string; remainingG: number }> = [];
  let totalConsumedGrams = 0;

  for (const r of rows) {
    const share =
      params.actualConsumedGrams !== undefined && totalEst > 0
        ? (Number(r.estimated_grams) / totalEst) * params.actualConsumedGrams
        : Number(r.estimated_grams);
    const consumeG = round1(Math.max(0, share));
    const prevG = Number(r.remaining_g);
    const newG = round1(Math.max(0, prevG - consumeG));
    const deltaG = round1(newG - prevG);
    totalConsumedGrams = round1(totalConsumedGrams + consumeG);

    // Do NOT manually decrement spools.reserved_g — Stage 2 trigger trg_spool_reservation_release handles it!
    statements.push(
      db
        .prepare(
          `UPDATE spool_reservations SET status = 'consumed', resolved_at = ?1 WHERE id = ?2 AND status = 'active'`,
        )
        .bind(now, r.id),
      db
        .prepare(
          `UPDATE spools SET
             remaining_g = ?1,
             status = CASE WHEN ?1 <= 0 THEN 'empty' ELSE status END,
             location = CASE WHEN ?1 <= 0 THEN 'empty_discarded' ELSE location END,
             last_measured_at = ?2,
             measurement_source = 'print_deduction',
             measurement_reliability = ?3,
             updated_at = ?2
           WHERE id = ?4`,
        )
        .bind(newG, now, MEASUREMENT_RELIABILITY.print_deduction, r.spool_id),
      db
        .prepare(
          `INSERT INTO spool_adjustments (
             spool_id, previous_g, new_g, delta_g, method, reason, is_personal_print,
             quote_id, actor_type, actor_id, created_at
           ) VALUES (?1, ?2, ?3, ?4, 'business_print', ?5, 0, ?6, 'admin', ?7, ?8)`,
        )
        .bind(
          r.spool_id,
          prevG,
          newG,
          deltaG,
          `Consumed for order ${params.quoteNumber}`,
          params.quoteId,
          params.userId,
          now,
        ),
    );

    const availAfter = Math.max(0, newG - Math.max(0, Number(r.reserved_g) - Number(r.reserved_grams)));
    if (availAfter < LOW_STOCK_THRESHOLD_G) {
      lowStockSpools.push({
        spoolCode: r.spool_code,
        colourName: r.colour_name,
        remainingG: availAfter,
      });
    }
  }

  statements.push(
    db
      .prepare(
        `INSERT INTO audit_logs (actor_type, actor_id, action, entity_type, entity_id, details_json, ip_hash, created_at)
         VALUES ('admin', ?1, 'order_filament_consumed', 'quote', ?2, ?3, '', ?4)`,
      )
      .bind(
        params.userId,
        params.quoteNumber,
        JSON.stringify({ consumedCount: rows.length, totalConsumedGrams }),
        now,
      ),
  );

  await db.batch(statements);
  return { consumedCount: rows.length, totalConsumedGrams, lowStockSpools };
}

async function releaseActiveOrderReservations(
  db: D1Database,
  params: { quoteId: number; quoteNumber: string; nextStatus: 'released' | 'cancelled'; userId: number },
): Promise<number> {
  const activeCountRow = await db
    .prepare(`SELECT COUNT(*) as cnt FROM spool_reservations WHERE quote_id = ?1 AND status = 'active'`)
    .bind(params.quoteId)
    .first<{ cnt: number }>();
  const count = Number(activeCountRow?.cnt ?? 0);
  if (count === 0) return 0;

  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        `UPDATE spool_reservations SET status = ?1, resolved_at = ?2 WHERE quote_id = ?3 AND status = 'active'`,
      )
      .bind(params.nextStatus, now, params.quoteId),
    db
      .prepare(
        `INSERT INTO audit_logs (actor_type, actor_id, action, entity_type, entity_id, details_json, ip_hash, created_at)
         VALUES ('admin', ?1, 'order_reservations_released', 'quote', ?2, ?3, '', ?4)`,
      )
      .bind(
        params.userId,
        params.quoteNumber,
        JSON.stringify({ nextStatus: params.nextStatus, count }),
        now,
      ),
  ]);
  return count;
}

const ACTIVE_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  'awaiting_deposit',
  'deposit_received',
  'awaiting_filament_purchase',
  'filament_ordered',
  'awaiting_filament_delivery',
  'ready_to_print',
  'printing',
  'print_failed',
  'reprinting',
  'quality_inspection',
  'ready_for_pickup',
  'pickup_scheduled',
  'uncollected',
]);

const FILAMENT_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  'awaiting_filament_purchase',
  'filament_ordered',
  'awaiting_filament_delivery',
]);

const PRODUCTION_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  'deposit_received',
  'ready_to_print',
  'printing',
  'print_failed',
  'reprinting',
  'quality_inspection',
]);

const PICKUP_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  'ready_for_pickup',
  'pickup_scheduled',
  'uncollected',
]);

orderRoutes.get('/orders', async (c) => {
  const view = c.req.query('view')?.trim() || 'active';
  const statusFilter = c.req.query('status')?.trim() || '';
  const printerIdFilter = Number(c.req.query('printerId') || '0');
  const search = c.req.query('q')?.trim().toLowerCase() || '';

  const [rowsRes, payAggRes, resAggRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT q.id, q.quote_number, q.status, q.customer_name, q.customer_email,
              q.is_rush, q.quantity, q.approved_total_cents, q.approved_deposit_cents,
              q.estimated_total_cents, q.assigned_printer_id, pr.name as printer_name,
              q.accepted_at, q.deposit_confirmed_at, q.ready_for_pickup_at,
              q.pickup_deadline_at, q.pickup_scheduled_at, q.filament_supplier_eta,
              q.completed_at, q.updated_at, q.created_at
       FROM quotes q
       LEFT JOIN printers pr ON pr.id = q.assigned_printer_id
       WHERE q.accepted_at IS NOT NULL
          OR q.status IN (
            'awaiting_deposit','deposit_received','awaiting_filament_purchase',
            'filament_ordered','awaiting_filament_delivery','ready_to_print',
            'printing','print_failed','reprinting','quality_inspection',
            'ready_for_pickup','pickup_scheduled','completed','uncollected','refunded'
          )
       ORDER BY q.updated_at DESC`,
    ).all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT quote_id, entry_type, amount_cents FROM payments`,
    ).all<{ quote_id: number; entry_type: PaymentEntryType; amount_cents: number }>(),
    c.env.DB.prepare(
      `SELECT quote_id, COUNT(*) as active_count, COALESCE(SUM(reserved_grams), 0) as reserved_g
       FROM spool_reservations
       WHERE status = 'active' AND quote_id IS NOT NULL
       GROUP BY quote_id`,
    ).all<{ quote_id: number; active_count: number; reserved_g: number }>(),
  ]);

  const payByQuote = new Map<number, Array<{ entryType: PaymentEntryType; amountCents: number }>>();
  for (const p of payAggRes.results ?? []) {
    const arr = payByQuote.get(p.quote_id) ?? [];
    arr.push({ entryType: p.entry_type, amountCents: Number(p.amount_cents) });
    payByQuote.set(p.quote_id, arr);
  }
  const resByQuote = new Map<number, { count: number; reservedG: number }>();
  for (const r of resAggRes.results ?? []) {
    resByQuote.set(r.quote_id, { count: Number(r.active_count), reservedG: round1(Number(r.reserved_g)) });
  }

  const nowMs = Date.now();
  let awaitingDepositCount = 0;
  let awaitingFilamentCount = 0;
  let inProductionCount = 0;
  let readyForPickupCount = 0;
  let overduePickupCount = 0;
  let outstandingBalanceCents = 0;
  let totalNetCollectedCents = 0;

  const allOrders = (rowsRes.results ?? []).map((row) => {
    const id = Number(row.id);
    const status = String(row.status) as OrderStatus;
    const orderTotalCents = Number(row.approved_total_cents ?? row.estimated_total_cents ?? 0);
    const requiredDepositCents = Number(row.approved_deposit_cents ?? 0);
    const paymentSummary = computePaymentSummary(
      orderTotalCents,
      requiredDepositCents,
      payByQuote.get(id) ?? [],
    );
    const deadlineAt = row.pickup_deadline_at ? String(row.pickup_deadline_at) : null;
    const isOverduePickup =
      PICKUP_ORDER_STATUSES.has(status) &&
      ((deadlineAt !== null && Date.parse(deadlineAt) < nowMs) || status === 'uncollected');
    const resInfo = resByQuote.get(id) ?? { count: 0, reservedG: 0 };

    if (status === 'awaiting_deposit') awaitingDepositCount += 1;
    if (FILAMENT_ORDER_STATUSES.has(status)) awaitingFilamentCount += 1;
    if (PRODUCTION_ORDER_STATUSES.has(status)) inProductionCount += 1;
    if (PICKUP_ORDER_STATUSES.has(status)) readyForPickupCount += 1;
    if (isOverduePickup) overduePickupCount += 1;
    if (status !== 'cancelled' && status !== 'refunded') {
      outstandingBalanceCents += paymentSummary.balanceDueCents;
    }
    totalNetCollectedCents += Math.max(0, paymentSummary.netPaidCents);

    return {
      id,
      quoteNumber: String(row.quote_number),
      status,
      statusLabel: ORDER_STATUS_LABELS[status] ?? status,
      customerName: String(row.customer_name),
      customerEmail: String(row.customer_email),
      isRush: row.is_rush === 1,
      quantity: Number(row.quantity),
      assignedPrinterId: row.assigned_printer_id === null ? null : Number(row.assigned_printer_id),
      printerName: row.printer_name ? String(row.printer_name) : null,
      paymentSummary,
      paymentStateLabel: PAYMENT_STATE_LABELS[paymentSummary.paymentState],
      activeReservationCount: resInfo.count,
      reservedGrams: resInfo.reservedG,
      filamentSupplierEta: row.filament_supplier_eta ? String(row.filament_supplier_eta) : null,
      pickupScheduledAt: row.pickup_scheduled_at ? String(row.pickup_scheduled_at) : null,
      pickupDeadlineAt: deadlineAt,
      isOverduePickup,
      acceptedAt: row.accepted_at ? String(row.accepted_at) : null,
      depositConfirmedAt: row.deposit_confirmed_at ? String(row.deposit_confirmed_at) : null,
      readyForPickupAt: row.ready_for_pickup_at ? String(row.ready_for_pickup_at) : null,
      completedAt: row.completed_at ? String(row.completed_at) : null,
      updatedAt: String(row.updated_at),
    };
  });

  const filtered = allOrders.filter((o) => {
    if (statusFilter && o.status !== statusFilter) return false;
    if (!statusFilter) {
      if (view === 'active' && !ACTIVE_ORDER_STATUSES.has(o.status)) return false;
      if (view === 'awaiting_deposit' && o.status !== 'awaiting_deposit') return false;
      if (view === 'awaiting_filament' && !FILAMENT_ORDER_STATUSES.has(o.status)) return false;
      if (view === 'production' && !PRODUCTION_ORDER_STATUSES.has(o.status)) return false;
      if (view === 'pickup' && !PICKUP_ORDER_STATUSES.has(o.status)) return false;
      if (view === 'overdue' && !o.isOverduePickup) return false;
      if (view === 'completed' && o.status !== 'completed') return false;
    }
    if (printerIdFilter > 0 && o.assignedPrinterId !== printerIdFilter) return false;
    if (search) {
      const hay = `${o.quoteNumber} ${o.customerName} ${o.customerEmail}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  return c.json({
    orders: filtered,
    summary: {
      totalOrders: allOrders.length,
      awaitingDepositCount,
      awaitingFilamentCount,
      inProductionCount,
      readyForPickupCount,
      overduePickupCount,
      outstandingBalanceCents,
      totalNetCollectedCents,
    },
  });
});

orderRoutes.get('/orders/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid order ID.' }, 400);

  const row = await c.env.DB.prepare(
    `SELECT q.*, pr.name as printer_name, p.version_number as pricing_version_number
     FROM quotes q
     JOIN pricing_rule_versions p ON p.id = q.pricing_version_id
     LEFT JOIN printers pr ON pr.id = q.assigned_printer_id
     WHERE q.id = ?1`,
  )
    .bind(id)
    .first<Record<string, unknown>>();

  if (!row) return c.json({ error: 'Order not found.' }, 404);

  const status = String(row.status) as OrderStatus;
  const orderTotalCents = Number(row.approved_total_cents ?? row.estimated_total_cents ?? 0);
  const requiredDepositCents = Number(row.approved_deposit_cents ?? 0);

  const [{ payments, paymentSummary }, reservationsRes, notifRes, eventsRes, settings] =
    await Promise.all([
      loadOrderPayments(c.env.DB, id, orderTotalCents, requiredDepositCents),
      c.env.DB.prepare(
        `SELECT r.id, r.spool_id, s.spool_code, s.location, p.colour_name, p.material_code, p.swatch_hex,
                r.estimated_grams, r.reserve_percent, r.reserved_grams, r.status, r.risk_level, r.created_at, r.resolved_at
         FROM spool_reservations r
         JOIN spools s ON s.id = r.spool_id
         JOIN filament_products p ON p.id = r.product_id
         WHERE r.quote_id = ?1
         ORDER BY (r.status = 'active') DESC, r.created_at DESC`,
      )
        .bind(id)
        .all<Record<string, unknown>>(),
      c.env.DB.prepare(
        `SELECT id, channel, recipient_role, recipient_target, event_type, subject, status, error_message, created_at
         FROM notification_logs
         WHERE quote_id = ?1
         ORDER BY created_at DESC, id DESC
         LIMIT 30`,
      )
        .bind(id)
        .all<Record<string, unknown>>(),
      c.env.DB.prepare(
        `SELECT id, from_status, to_status, actor_type, note, created_at
         FROM quote_events
         WHERE quote_id = ?1
         ORDER BY created_at DESC, id DESC`,
      )
        .bind(id)
        .all<Record<string, unknown>>(),
      getBusinessSettings(c.env.DB),
    ]);

  let customerTrackingPath: string | null = null;
  if (typeof row.public_token_enc === 'string' && row.public_token_enc) {
    const ipSalt = getRequiredSessionSecret(c.env);
    const dec = await decryptToken(row.public_token_enc, ipSalt);
    if (dec) customerTrackingPath = `/track/${dec}`;
  }

  return c.json({
    order: {
      id,
      quoteNumber: String(row.quote_number),
      status,
      statusLabel: ORDER_STATUS_LABELS[status] ?? status,
      allowedNextStatuses: [...ALLOWED_ORDER_TRANSITIONS[status]],
      customerName: String(row.customer_name),
      customerEmail: String(row.customer_email),
      customerPhone: String(row.customer_phone ?? ''),
      isRush: row.is_rush === 1,
      quantity: Number(row.quantity),
      materials: JSON.parse(String(row.materials_json)),
      pricingVersionNumber: Number(row.pricing_version_number),
      assignedPrinterId: row.assigned_printer_id === null ? null : Number(row.assigned_printer_id),
      printerName: row.printer_name ? String(row.printer_name) : null,
      approvedQuote: row.approved_quote_json ? JSON.parse(String(row.approved_quote_json)) : null,
      bcSupplyDate: row.bc_supply_date ? String(row.bc_supply_date) : null,
      acceptedAt: row.accepted_at ? String(row.accepted_at) : null,
      depositConfirmedAt: row.deposit_confirmed_at ? String(row.deposit_confirmed_at) : null,
      productionStartedAt: row.production_started_at ? String(row.production_started_at) : null,
      readyForPickupAt: row.ready_for_pickup_at ? String(row.ready_for_pickup_at) : null,
      pickupDeadlineAt: row.pickup_deadline_at ? String(row.pickup_deadline_at) : null,
      pickupScheduledAt: row.pickup_scheduled_at ? String(row.pickup_scheduled_at) : null,
      pickupNotes: String(row.pickup_notes ?? ''),
      filamentSupplierEta: row.filament_supplier_eta ? String(row.filament_supplier_eta) : null,
      completedAt: row.completed_at ? String(row.completed_at) : null,
      cancelledAt: row.cancelled_at ? String(row.cancelled_at) : null,
      cancellationReason: String(row.cancellation_reason ?? ''),
      customerTrackingPath,
      privatePickupAddress: settings.privatePickupAddress,
      interacEmail: settings.interacEmail,
    },
    payments,
    paymentSummary,
    reservations: (reservationsRes.results ?? []).map((r) => ({
      id: Number(r.id),
      spoolId: Number(r.spool_id),
      spoolCode: String(r.spool_code),
      location: String(r.location),
      materialCode: String(r.material_code),
      colourName: String(r.colour_name),
      swatchHex: String(r.swatch_hex ?? ''),
      estimatedGrams: round1(Number(r.estimated_grams)),
      reservePercent: Number(r.reserve_percent),
      reservedGrams: round1(Number(r.reserved_grams)),
      status: String(r.status),
      riskLevel: String(r.risk_level),
      createdAt: String(r.created_at),
      resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
    })),
    notifications: (notifRes.results ?? []).map((n) => ({
      id: Number(n.id),
      channel: String(n.channel),
      recipientRole: String(n.recipient_role),
      recipientTarget: String(n.recipient_target),
      eventType: String(n.event_type),
      subject: String(n.subject),
      status: String(n.status),
      errorMessage: String(n.error_message ?? ''),
      createdAt: String(n.created_at),
    })),
    events: (eventsRes.results ?? []).map((ev) => ({
      id: Number(ev.id),
      fromStatus: ev.from_status ? String(ev.from_status) : null,
      toStatus: String(ev.to_status),
      actorType: String(ev.actor_type),
      note: String(ev.note ?? ''),
      createdAt: String(ev.created_at),
    })),
  });
});

orderRoutes.post('/orders/:id/payments', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid order ID.' }, 400);

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = adminRecordPaymentSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'Invalid payment entry.', issues: parsed.error.flatten().fieldErrors }, 400);
  }

  const quote = await c.env.DB.prepare(
    `SELECT id, quote_number, status, customer_name, customer_email,
            approved_total_cents, approved_deposit_cents, estimated_total_cents,
            reviewed_input_json, pricing_snapshot_json, public_token_enc, deposit_confirmed_at
     FROM quotes WHERE id = ?1`,
  )
    .bind(id)
    .first<{
      id: number;
      quote_number: string;
      status: OrderStatus;
      customer_name: string;
      customer_email: string;
      approved_total_cents: number | null;
      approved_deposit_cents: number | null;
      estimated_total_cents: number | null;
      reviewed_input_json: string | null;
      pricing_snapshot_json: string;
      public_token_enc: string | null;
      deposit_confirmed_at: string | null;
    }>();

  if (!quote) return c.json({ error: 'Order not found.' }, 404);

  const d = parsed.data;
  const orderTotalCents = quote.approved_total_cents ?? quote.estimated_total_cents ?? 0;
  const requiredDepositCents = quote.approved_deposit_cents ?? 0;

  const before = await loadOrderPayments(c.env.DB, id, orderTotalCents, requiredDepositCents);
  if (d.entryType === 'refund' && d.amountCents > Math.max(0, before.paymentSummary.netPaidCents)) {
    return c.json(
      {
        error: `Refund amount (${formatCad(d.amountCents)}) exceeds net collected payments (${formatCad(Math.max(0, before.paymentSummary.netPaidCents))}).`,
        code: 'REFUND_EXCEEDS_PAID',
      },
      409,
    );
  }

  const user = c.get('adminUser')!;
  const now = new Date().toISOString();
  const receivedAt = d.receivedAt ?? now;

  const insertRes = await c.env.DB.prepare(
    `INSERT INTO payments (
       quote_id, entry_type, method, amount_cents, currency,
       reference_code, payer_name, notes, received_at, recorded_by_user_id, created_at
     ) VALUES (?1, ?2, ?3, ?4, 'CAD', ?5, ?6, ?7, ?8, ?9, ?10)`,
  )
    .bind(
      id,
      d.entryType,
      d.method,
      d.amountCents,
      d.referenceCode,
      d.payerName,
      d.notes,
      receivedAt,
      user.id,
      now,
    )
    .run();

  const paymentId = Number(insertRes.meta.last_row_id);
  const after = await loadOrderPayments(c.env.DB, id, orderTotalCents, requiredDepositCents);

  let nextStatus: OrderStatus = quote.status;
  let reservationResult: Awaited<ReturnType<typeof autoReserveOrderFilament>> | null = null;
  let notificationStatus: string | null = null;

  const settings = await getBusinessSettings(c.env.DB);
  let trackingPath: string | null = null;
  if (quote.public_token_enc) {
    const dec = await decryptToken(quote.public_token_enc, getRequiredSessionSecret(c.env));
    if (dec) trackingPath = `/track/${dec}`;
  }

  if (
    d.entryType !== 'refund' &&
    d.autoConfirmDeposit &&
    quote.status === 'awaiting_deposit' &&
    after.paymentSummary.depositSatisfied
  ) {
    nextStatus = 'deposit_received';
    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE quotes SET status = 'deposit_received', deposit_confirmed_at = COALESCE(deposit_confirmed_at, ?1), updated_at = ?1 WHERE id = ?2`,
      ).bind(now, id),
      c.env.DB.prepare(
        `INSERT INTO quote_events (quote_id, from_status, to_status, actor_type, actor_id, note, created_at)
         VALUES (?1, 'awaiting_deposit', 'deposit_received', 'admin', ?2, ?3, ?4)`,
      ).bind(
        id,
        user.id,
        `Confirmed ${PAYMENT_ENTRY_LABELS[d.entryType]} of ${formatCad(d.amountCents)} via ${PAYMENT_METHOD_LABELS[d.method]}${d.referenceCode ? ` (Ref: ${d.referenceCode})` : ''}.`,
        now,
      ),
    ]);

    if (d.autoReserveFilament) {
      try {
        reservationResult = await autoReserveOrderFilament(c.env.DB, {
          quoteId: id,
          quoteNumber: quote.quote_number,
          reviewedInputJson: quote.reviewed_input_json,
          pricingSnapshotJson: quote.pricing_snapshot_json,
          userId: user.id,
        });
      } catch (err) {
        reservationResult = {
          alreadyReserved: false,
          reservedCount: 0,
          totalReservedGrams: 0,
          warnings: [err instanceof Error ? err.message : 'Auto-reservation could not complete.'],
          allocations: [],
        };
      }
    }

    const notif = await notifyCustomerOrderEvent(c.env, settings, {
      quoteId: id,
      quoteNumber: quote.quote_number,
      customerName: quote.customer_name,
      customerEmail: quote.customer_email,
      eventType: 'deposit_confirmed',
      totalCents: orderTotalCents,
      depositCents: requiredDepositCents,
      balanceCents: after.paymentSummary.balanceDueCents,
      trackingPath,
    });
    notificationStatus = notif.status;
  } else if (
    d.entryType === 'refund' &&
    d.markRefunded &&
    after.paymentSummary.netPaidCents === 0 &&
    canTransitionOrderStatus(quote.status, 'refunded')
  ) {
    nextStatus = 'refunded';
    await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE quotes SET status = 'refunded', updated_at = ?1 WHERE id = ?2`).bind(now, id),
      c.env.DB.prepare(
        `INSERT INTO quote_events (quote_id, from_status, to_status, actor_type, actor_id, note, created_at)
         VALUES (?1, ?2, 'refunded', 'admin', ?3, ?4, ?5)`,
      ).bind(id, quote.status, user.id, `Full refund recorded (${formatCad(d.amountCents)}).`, now),
    ]);
    await releaseActiveOrderReservations(c.env.DB, {
      quoteId: id,
      quoteNumber: quote.quote_number,
      nextStatus: 'cancelled',
      userId: user.id,
    });
  } else {
    await c.env.DB.prepare(
      `INSERT INTO quote_events (quote_id, from_status, to_status, actor_type, actor_id, note, created_at)
       VALUES (?1, ?2, ?2, 'admin', ?3, ?4, ?5)`,
    )
      .bind(
        id,
        quote.status,
        user.id,
        `Recorded ${PAYMENT_ENTRY_LABELS[d.entryType]}: ${formatCad(d.amountCents)} (${PAYMENT_METHOD_LABELS[d.method]})${d.referenceCode ? ` · Ref ${d.referenceCode}` : ''}`,
        now,
      )
      .run();
  }

  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: d.entryType === 'refund' ? 'payment_refunded' : 'payment_recorded',
    entityType: 'quote',
    entityId: quote.quote_number,
    details: {
      paymentId,
      entryType: d.entryType,
      method: d.method,
      amountCents: d.amountCents,
      referenceCode: d.referenceCode,
      nextStatus,
    },
  });

  return c.json(
    {
      ok: true,
      paymentId,
      status: nextStatus,
      statusLabel: ORDER_STATUS_LABELS[nextStatus],
      paymentSummary: after.paymentSummary,
      payments: after.payments,
      reservationResult,
      notificationStatus,
    },
    201,
  );
});

orderRoutes.post('/orders/:id/reserve-filament', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid order ID.' }, 400);

  let rawBody: unknown = {};
  try {
    const text = await c.req.text();
    if (text.trim()) rawBody = JSON.parse(text);
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = adminOrderReserveSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'Invalid reservation request.' }, 400);
  }

  const quote = await c.env.DB.prepare(
    `SELECT id, quote_number, status, reviewed_input_json, pricing_snapshot_json
     FROM quotes WHERE id = ?1`,
  )
    .bind(id)
    .first<{
      id: number;
      quote_number: string;
      status: OrderStatus;
      reviewed_input_json: string | null;
      pricing_snapshot_json: string;
    }>();

  if (!quote) return c.json({ error: 'Order not found.' }, 404);

  const user = c.get('adminUser')!;
  try {
    const result = await autoReserveOrderFilament(c.env.DB, {
      quoteId: id,
      quoteNumber: quote.quote_number,
      reviewedInputJson: quote.reviewed_input_json,
      pricingSnapshotJson: quote.pricing_snapshot_json,
      reservePercent: parsed.data.reservePercent,
      riskLevel: parsed.data.riskLevel,
      notes: parsed.data.notes,
      userId: user.id,
    });
    if (result.alreadyReserved) {
      return c.json({ error: 'Active filament reservations already exist for this order.' }, 409);
    }
    if (result.reservedCount === 0 && result.warnings.length > 0) {
      return c.json({ error: result.warnings.join(' '), warnings: result.warnings }, 409);
    }
    return c.json({ ok: true, ...result }, 201);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (
      msg.includes('INSUFFICIENT_AVAILABLE_FILAMENT') ||
      msg.includes('SPOOL_NOT_ACTIVE')
    ) {
      return c.json({ error: 'Insufficient available filament on active spools to reserve atomically.' }, 409);
    }
    throw err;
  }
});

orderRoutes.post('/orders/:id/transition', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid order ID.' }, 400);

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = adminOrderTransitionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'Invalid transition request.', issues: parsed.error.flatten().fieldErrors }, 400);
  }

  const quote = await c.env.DB.prepare(
    `SELECT id, quote_number, status, customer_name, customer_email,
            approved_total_cents, approved_deposit_cents, estimated_total_cents,
            assigned_printer_id, public_token_enc, pickup_deadline_at,
            filament_supplier_eta, pickup_notes, pickup_scheduled_at
     FROM quotes WHERE id = ?1`,
  )
    .bind(id)
    .first<{
      id: number;
      quote_number: string;
      status: OrderStatus;
      customer_name: string;
      customer_email: string;
      approved_total_cents: number | null;
      approved_deposit_cents: number | null;
      estimated_total_cents: number | null;
      assigned_printer_id: number | null;
      public_token_enc: string | null;
      pickup_deadline_at: string | null;
      filament_supplier_eta: string | null;
      pickup_notes: string;
      pickup_scheduled_at: string | null;
    }>();

  if (!quote) return c.json({ error: 'Order not found.' }, 404);

  const d = parsed.data;
  const toStatus = d.toStatus;
  if (!canTransitionOrderStatus(quote.status, toStatus)) {
    return c.json(
      {
        error: `Invalid transition from "${ORDER_STATUS_LABELS[quote.status]}" to "${ORDER_STATUS_LABELS[toStatus]}".`,
      },
      409,
    );
  }

  const orderTotalCents = quote.approved_total_cents ?? quote.estimated_total_cents ?? 0;
  const requiredDepositCents = quote.approved_deposit_cents ?? 0;
  const { paymentSummary } = await loadOrderPayments(c.env.DB, id, orderTotalCents, requiredDepositCents);

  // Hard deposit gate before any production/deposit_received status
  if (requiresDepositBeforeProduction(toStatus) && !paymentSummary.depositSatisfied) {
    return c.json(
      {
        error: `Deposit of ${formatCad(requiredDepositCents)} must be confirmed before moving to "${ORDER_STATUS_LABELS[toStatus]}".`,
        code: 'DEPOSIT_REQUIRED',
        paymentSummary,
      },
      409,
    );
  }

  // Balance gate before completing order (owner may explicitly override)
  if (toStatus === 'completed' && paymentSummary.balanceDueCents > 0 && !d.allowUnpaidBalance) {
    return c.json(
      {
        error: `Remaining balance of ${formatCad(paymentSummary.balanceDueCents)} is still unpaid. Record final payment or confirm unpaid override.`,
        code: 'OUTSTANDING_BALANCE',
        paymentSummary,
      },
      409,
    );
  }

  const settings = await getBusinessSettings(c.env.DB);
  const user = c.get('adminUser')!;
  const now = new Date().toISOString();

  const nextPrinterId =
    d.assignedPrinterId !== undefined ? d.assignedPrinterId : quote.assigned_printer_id;
  const nextEta = d.filamentSupplierEta ? d.filamentSupplierEta : quote.filament_supplier_eta;
  const nextPickupNotes = d.pickupNotes ? d.pickupNotes : quote.pickup_notes;
  const nextPickupScheduled = d.pickupScheduledAt ? d.pickupScheduledAt : quote.pickup_scheduled_at;
  const nextDeadline =
    toStatus === 'ready_for_pickup'
      ? quote.pickup_deadline_at ?? computePickupDeadlineIso(now, settings.pickupDeadlineDays)
      : quote.pickup_deadline_at;

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE quotes SET
         status = ?1,
         assigned_printer_id = ?2,
         filament_supplier_eta = ?3,
         pickup_notes = ?4,
         pickup_scheduled_at = ?5,
         pickup_deadline_at = ?6,
         production_started_at = CASE WHEN ?1 IN ('printing','reprinting') AND production_started_at IS NULL THEN ?7 ELSE production_started_at END,
         ready_for_pickup_at = CASE WHEN ?1 = 'ready_for_pickup' THEN COALESCE(ready_for_pickup_at, ?7) ELSE ready_for_pickup_at END,
         completed_at = CASE WHEN ?1 = 'completed' THEN ?7 ELSE completed_at END,
         cancelled_at = CASE WHEN ?1 = 'cancelled' THEN ?7 ELSE cancelled_at END,
         cancellation_reason = CASE WHEN ?8 != '' THEN ?8 ELSE cancellation_reason END,
         updated_at = ?7
       WHERE id = ?9`,
    ).bind(
      toStatus,
      nextPrinterId,
      nextEta,
      nextPickupNotes,
      nextPickupScheduled,
      nextDeadline,
      now,
      d.cancellationReason,
      id,
    ),
    c.env.DB.prepare(
      `INSERT INTO quote_events (quote_id, from_status, to_status, actor_type, actor_id, note, created_at)
       VALUES (?1, ?2, ?3, 'admin', ?4, ?5, ?6)`,
    ).bind(
      id,
      quote.status,
      toStatus,
      user.id,
      d.note || d.cancellationReason || `Status changed to ${ORDER_STATUS_LABELS[toStatus]}.`,
      now,
    ),
  ]);

  let filamentSummary: Record<string, unknown> | null = null;
  if (toStatus === 'ready_for_pickup' && d.consumeReservations) {
    const consumed = await consumeActiveOrderReservations(c.env.DB, {
      quoteId: id,
      quoteNumber: quote.quote_number,
      userId: user.id,
      actualConsumedGrams: d.actualConsumedGrams,
    });
    filamentSummary = consumed;
    for (const low of consumed.lowStockSpools) {
      await notifyAdminEvent(c.env, settings, {
        quoteId: id,
        quoteNumber: quote.quote_number,
        eventType: 'low_inventory',
        title: `Low filament: ${low.spoolCode}`,
        message: `${low.colourName} (${low.spoolCode}) is down to ${low.remainingG} g available after ${quote.quote_number}.`,
        priority: 'high',
        tags: ['warning'],
        adminPath: '/admin/inventory?lowStock=1',
        dedupeKey: `low_stock:${low.spoolCode}`,
        cooldownMinutes: 60 * 12,
      });
    }
  } else if (toStatus === 'cancelled' || toStatus === 'refunded') {
    const releasedCount = await releaseActiveOrderReservations(c.env.DB, {
      quoteId: id,
      quoteNumber: quote.quote_number,
      nextStatus: 'cancelled',
      userId: user.id,
    });
    filamentSummary = { releasedCount };
  } else if (toStatus === 'print_failed' && d.wastedGrams && d.wastedGrams > 0) {
    // Log wasted filament against the first active reserved spool without releasing reservation
    const firstRes = await c.env.DB.prepare(
      `SELECT r.spool_id, s.remaining_g FROM spool_reservations r JOIN spools s ON s.id = r.spool_id
       WHERE r.quote_id = ?1 AND r.status = 'active' ORDER BY r.id ASC LIMIT 1`,
    )
      .bind(id)
      .first<{ spool_id: number; remaining_g: number }>();
    if (firstRes) {
      const prevG = Number(firstRes.remaining_g);
      const newG = round1(Math.max(0, prevG - d.wastedGrams));
      await c.env.DB.batch([
        c.env.DB.prepare(
          `UPDATE spools SET remaining_g = ?1, last_measured_at = ?2, measurement_source = 'print_deduction', measurement_reliability = ?3, updated_at = ?2 WHERE id = ?4`,
        ).bind(newG, now, MEASUREMENT_RELIABILITY.print_deduction, firstRes.spool_id),
        c.env.DB.prepare(
          `INSERT INTO spool_adjustments (
             spool_id, previous_g, new_g, delta_g, method, reason, is_personal_print,
             quote_id, actor_type, actor_id, created_at
           ) VALUES (?1, ?2, ?3, ?4, 'failed_print', ?5, 0, ?6, 'admin', ?7, ?8)`,
        ).bind(
          firstRes.spool_id,
          prevG,
          newG,
          round1(newG - prevG),
          `Failed print waste on ${quote.quote_number}${d.note ? `: ${d.note}` : ''}`,
          id,
          user.id,
          now,
        ),
      ]);
      filamentSummary = { wastedGramsLogged: d.wastedGrams };
    }
  }

  let trackingPath: string | null = null;
  if (quote.public_token_enc) {
    const dec = await decryptToken(quote.public_token_enc, getRequiredSessionSecret(c.env));
    if (dec) trackingPath = `/track/${dec}`;
  }

  let notificationStatus: string | null = null;
  if (d.notifyCustomer) {
    if (toStatus === 'filament_ordered') {
      const n = await notifyCustomerOrderEvent(c.env, settings, {
        quoteId: id,
        quoteNumber: quote.quote_number,
        customerName: quote.customer_name,
        customerEmail: quote.customer_email,
        eventType: 'filament_ordered',
        filamentEta: nextEta,
        trackingPath,
        customNote: d.note,
      });
      notificationStatus = n.status;
    } else if (toStatus === 'ready_for_pickup') {
      const n = await notifyCustomerOrderEvent(c.env, settings, {
        quoteId: id,
        quoteNumber: quote.quote_number,
        customerName: quote.customer_name,
        customerEmail: quote.customer_email,
        eventType: 'ready_for_pickup',
        balanceCents: paymentSummary.balanceDueCents,
        pickupAddress: settings.privatePickupAddress,
        pickupDeadline: nextDeadline,
        trackingPath,
        customNote: nextPickupNotes || d.note,
      });
      notificationStatus = n.status;
    } else if (toStatus === 'completed') {
      const n = await notifyCustomerOrderEvent(c.env, settings, {
        quoteId: id,
        quoteNumber: quote.quote_number,
        customerName: quote.customer_name,
        customerEmail: quote.customer_email,
        eventType: 'order_completed',
        trackingPath,
      });
      notificationStatus = n.status;
    } else if (toStatus === 'uncollected') {
      const n = await notifyCustomerOrderEvent(c.env, settings, {
        quoteId: id,
        quoteNumber: quote.quote_number,
        customerName: quote.customer_name,
        customerEmail: quote.customer_email,
        eventType: 'uncollected_reminder',
        balanceCents: paymentSummary.balanceDueCents,
        pickupAddress: settings.privatePickupAddress,
        pickupDeadline: nextDeadline,
        trackingPath,
        customNote: d.note,
      });
      notificationStatus = n.status;
    }
  }

  if (toStatus === 'print_failed') {
    await notifyAdminEvent(c.env, settings, {
      quoteId: id,
      quoteNumber: quote.quote_number,
      eventType: 'print_failed',
      title: `Print failed: ${quote.quote_number}`,
      message: `${quote.customer_name}'s print failed${d.wastedGrams ? ` (${d.wastedGrams} g wasted)` : ''}. ${d.note || ''}`.trim(),
      priority: 'high',
      tags: ['rotating_light'],
      adminPath: `/admin/orders?selected=${id}`,
    });
  }

  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'order_transitioned',
    entityType: 'quote',
    entityId: quote.quote_number,
    details: { fromStatus: quote.status, toStatus, filamentSummary },
  });

  return c.json({
    ok: true,
    id,
    status: toStatus,
    statusLabel: ORDER_STATUS_LABELS[toStatus],
    pickupDeadlineAt: nextDeadline,
    filamentSummary,
    notificationStatus,
  });
});

orderRoutes.post('/orders/:id/notify', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid order ID.' }, 400);

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = adminManualNotifySchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'Invalid notification payload.' }, 400);
  }

  const quote = await c.env.DB.prepare(
    `SELECT id, quote_number, status, customer_name, customer_email,
            approved_total_cents, approved_deposit_cents, estimated_total_cents,
            public_token_enc, pickup_deadline_at, filament_supplier_eta
     FROM quotes WHERE id = ?1`,
  )
    .bind(id)
    .first<{
      id: number;
      quote_number: string;
      status: OrderStatus;
      customer_name: string;
      customer_email: string;
      approved_total_cents: number | null;
      approved_deposit_cents: number | null;
      estimated_total_cents: number | null;
      public_token_enc: string | null;
      pickup_deadline_at: string | null;
      filament_supplier_eta: string | null;
    }>();
  if (!quote) return c.json({ error: 'Order not found.' }, 404);

  const settings = await getBusinessSettings(c.env.DB);
  const { paymentSummary } = await loadOrderPayments(
    c.env.DB,
    id,
    quote.approved_total_cents ?? quote.estimated_total_cents ?? 0,
    quote.approved_deposit_cents ?? 0,
  );
  const isPickupEmail =
    parsed.data.eventType === 'ready_for_pickup' ||
    parsed.data.eventType === 'pickup_reminder' ||
    parsed.data.eventType === 'uncollected_reminder';
  if (isPickupEmail && !shouldReleasePickupAddress(quote.status, paymentSummary.depositSatisfied)) {
    return c.json(
      {
        error:
          'Pickup address emails can only be sent after the deposit is confirmed and the order is ready for pickup.',
        code: 'PICKUP_NOT_READY',
      },
      409,
    );
  }
  let trackingPath: string | null = null;
  if (quote.public_token_enc) {
    const dec = await decryptToken(quote.public_token_enc, getRequiredSessionSecret(c.env));
    if (dec) trackingPath = `/track/${dec}`;
  }

  const res = await notifyCustomerOrderEvent(c.env, settings, {
    quoteId: id,
    quoteNumber: quote.quote_number,
    customerName: quote.customer_name,
    customerEmail: quote.customer_email,
    eventType: parsed.data.eventType,
    totalCents: quote.approved_total_cents ?? quote.estimated_total_cents,
    depositCents: quote.approved_deposit_cents,
    balanceCents: paymentSummary.balanceDueCents,
    trackingPath,
    pickupAddress: settings.privatePickupAddress,
    pickupDeadline: quote.pickup_deadline_at,
    filamentEta: quote.filament_supplier_eta,
    customNote: parsed.data.customNote,
    force: parsed.data.force,
  });

  return c.json({ ok: true, status: res.status, logId: res.logId, error: res.error });
});

orderRoutes.get('/payments', async (c) => {
  const res = await c.env.DB.prepare(
    `SELECT pay.id, pay.quote_id, q.quote_number, q.customer_name, pay.entry_type, pay.method,
            pay.amount_cents, pay.currency, pay.reference_code, pay.payer_name, pay.notes,
            pay.received_at, pay.created_at
     FROM payments pay
     JOIN quotes q ON q.id = pay.quote_id
     ORDER BY pay.received_at DESC, pay.id DESC
     LIMIT 150`,
  ).all<Record<string, unknown>>();

  let grossCollectedCents = 0;
  let totalRefundedCents = 0;
  const payments = (res.results ?? []).map((p) => {
    const amt = Number(p.amount_cents);
    const type = String(p.entry_type) as PaymentEntryType;
    if (type === 'refund') totalRefundedCents += amt;
    else grossCollectedCents += amt;
    return {
      id: Number(p.id),
      quoteId: Number(p.quote_id),
      quoteNumber: String(p.quote_number),
      customerName: String(p.customer_name),
      entryType: type,
      entryLabel: PAYMENT_ENTRY_LABELS[type] ?? type,
      method: String(p.method) as PaymentMethod,
      methodLabel: PAYMENT_METHOD_LABELS[String(p.method) as PaymentMethod] ?? String(p.method),
      amountCents: amt,
      currency: String(p.currency),
      referenceCode: String(p.reference_code),
      payerName: String(p.payer_name),
      notes: String(p.notes),
      receivedAt: String(p.received_at),
      createdAt: String(p.created_at),
    };
  });

  return c.json({
    payments,
    summary: {
      grossCollectedCents,
      totalRefundedCents,
      netCollectedCents: grossCollectedCents - totalRefundedCents,
    },
  });
});

orderRoutes.get('/notifications', async (c) => {
  const [providerStatus, logsRes, devicesRes] = await Promise.all([
    getNotificationProviderStatus(c.env, c.env.DB),
    c.env.DB.prepare(
      `SELECT n.id, n.quote_id, q.quote_number, n.channel, n.recipient_role,
              n.recipient_target, n.event_type, n.subject, n.body_preview,
              n.status, n.provider_message_id, n.error_message, n.created_at
       FROM notification_logs n
       LEFT JOIN quotes q ON q.id = n.quote_id
       ORDER BY n.created_at DESC, n.id DESC
       LIMIT 100`,
    ).all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT id, endpoint, device_label, is_active, last_success_at, last_error, created_at, updated_at
       FROM admin_push_subscriptions
       WHERE is_active = 1
       ORDER BY updated_at DESC, id DESC
       LIMIT 25`,
    )
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] as Record<string, unknown>[] })),
  ]);

  return c.json({
    providers: providerStatus,
    pushDevices: (devicesRes.results ?? []).map((d) => {
      let endpointHost = '';
      try {
        endpointHost = new URL(String(d.endpoint ?? '')).hostname;
      } catch {
        endpointHost = 'unknown';
      }
      return {
        id: Number(d.id),
        deviceLabel: String(d.device_label || endpointHost || 'Subscribed Device'),
        endpointHost,
        lastSuccessAt: d.last_success_at ? String(d.last_success_at) : null,
        lastError: String(d.last_error ?? ''),
        createdAt: String(d.created_at),
      };
    }),
    logs: (logsRes.results ?? []).map((l) => ({
      id: Number(l.id),
      quoteId: l.quote_id === null ? null : Number(l.quote_id),
      quoteNumber: l.quote_number ? String(l.quote_number) : null,
      channel: String(l.channel),
      recipientRole: String(l.recipient_role),
      recipientTarget: String(l.recipient_target),
      eventType: String(l.event_type),
      subject: String(l.subject),
      bodyPreview: String(l.body_preview),
      status: String(l.status),
      providerMessageId: String(l.provider_message_id ?? ''),
      errorMessage: String(l.error_message ?? ''),
      createdAt: String(l.created_at),
    })),
  });
});

orderRoutes.post('/notifications/push-subscriptions', async (c) => {
  const adminUser = c.get('adminUser')!;
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const body = rawBody as {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
    deviceLabel?: unknown;
  };
  const endpoint = typeof body?.endpoint === 'string' ? body.endpoint.trim() : '';
  const p256dh = typeof body?.keys?.p256dh === 'string' ? body.keys.p256dh.trim() : '';
  const auth = typeof body?.keys?.auth === 'string' ? body.keys.auth.trim() : '';
  const deviceLabel =
    typeof body?.deviceLabel === 'string' ? body.deviceLabel.trim().slice(0, 120) : '';

  if (!endpoint || endpoint.length > 2000 || !isValidPushEndpoint(endpoint)) {
    return c.json({ error: 'A valid public HTTPS push endpoint is required.' }, 400);
  }
  try {
    const pubBytes = base64UrlDecode(p256dh);
    const authBytes = base64UrlDecode(auth);
    if (pubBytes.length !== 65 || pubBytes[0] !== 0x04 || authBytes.length !== 16) {
      return c.json({ error: 'Invalid Web Push encryption keys (p256dh/auth).' }, 400);
    }
  } catch {
    return c.json({ error: 'Invalid Web Push encryption keys (base64url decode failed).' }, 400);
  }

  const ua = (c.req.header('user-agent') ?? '').slice(0, 240);
  const label =
    deviceLabel ||
    (/iPhone/i.test(ua)
      ? 'iPhone'
      : /iPad/i.test(ua)
        ? 'iPad'
        : /Android/i.test(ua)
          ? 'Android Device'
          : /Windows/i.test(ua)
            ? 'Windows Browser'
            : /Macintosh|Mac OS/i.test(ua)
              ? 'Mac Browser'
              : 'Web Browser');
  const nowIso = new Date().toISOString();

  await c.env.DB.prepare(
    `INSERT INTO admin_push_subscriptions (
       admin_user_id, endpoint, p256dh, auth, device_label, user_agent,
       is_active, last_error, created_at, updated_at
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, '', ?7, ?7)
     ON CONFLICT(endpoint) DO UPDATE SET
       admin_user_id = excluded.admin_user_id,
       p256dh = excluded.p256dh,
       auth = excluded.auth,
       device_label = excluded.device_label,
       user_agent = excluded.user_agent,
       is_active = 1,
       last_error = '',
       updated_at = excluded.updated_at`,
  )
    .bind(adminUser.id, endpoint, p256dh, auth, label, ua, nowIso)
    .run();

  const row = await c.env.DB.prepare('SELECT id FROM admin_push_subscriptions WHERE endpoint = ?1')
    .bind(endpoint)
    .first<{ id: number }>();

  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: adminUser.id,
    action: 'web_push_subscribed',
    entityType: 'push_subscription',
    entityId: String(row?.id ?? ''),
    details: { deviceLabel: label, endpointHost: new URL(endpoint).hostname },
  });

  return c.json({ ok: true, id: Number(row?.id ?? 0), deviceLabel: label }, 201);
});

orderRoutes.post('/notifications/push-subscriptions/unsubscribe', async (c) => {
  const adminUser = c.get('adminUser')!;
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const endpoint =
    typeof (rawBody as { endpoint?: unknown })?.endpoint === 'string'
      ? (rawBody as { endpoint: string }).endpoint.trim()
      : '';
  if (!endpoint) {
    return c.json({ error: 'Endpoint is required.' }, 400);
  }
  await c.env.DB.prepare('DELETE FROM admin_push_subscriptions WHERE endpoint = ?1')
    .bind(endpoint)
    .run();
  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: adminUser.id,
    action: 'web_push_unsubscribed',
    entityType: 'push_subscription',
    entityId: 'endpoint',
    details: {},
  });
  return c.json({ ok: true });
});

orderRoutes.delete('/notifications/push-subscriptions/:id', async (c) => {
  const adminUser = c.get('adminUser')!;
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ error: 'Invalid subscription ID.' }, 400);
  }
  const res = await c.env.DB.prepare('DELETE FROM admin_push_subscriptions WHERE id = ?1')
    .bind(id)
    .run();
  if ((res.meta?.changes ?? 0) === 0) {
    return c.json({ error: 'Push device not found.' }, 404);
  }
  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: adminUser.id,
    action: 'web_push_deleted',
    entityType: 'push_subscription',
    entityId: String(id),
    details: {},
  });
  return c.json({ ok: true });
});

orderRoutes.post('/notifications/test', async (c) => {
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = adminTestNotificationSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'Invalid test notification request.' }, 400);
  }

  const settings = await getBusinessSettings(c.env.DB);
  const { channel, toEmail } = parsed.data;
  const adminEmail = toEmail || c.env.ADMIN_NOTIFICATION_EMAIL?.trim() || settings.contactEmail;
  const results: Record<string, unknown> = {};

  if (channel === 'email' || channel === 'both') {
    const emailRes = await notifyAdminEvent(c.env, {
      ...settings,
      notifications: {
        ...(settings.notifications!),
        adminEmailEnabled: true,
        adminPushEnabled: false,
      },
      contactEmail: adminEmail,
    }, {
      eventType: 'test_notification',
      title: `[Test] ${settings.businessName} Email Notification`,
      message: 'This is a test email from your Comox Valley 3D Printing Admin Dashboard.',
      adminPath: '/admin/notifications',
      force: true,
    });
    results.email = emailRes.email;
  }

  if (channel === 'push' || channel === 'both') {
    const pushRes = await notifyAdminEvent(c.env, {
      ...settings,
      notifications: {
        ...(settings.notifications!),
        adminEmailEnabled: false,
        adminPushEnabled: true,
      },
    }, {
      eventType: 'test_notification',
      title: 'Comox Valley 3D Printing',
      message: 'Test push notification — your device alerts are live!',
      priority: 'high',
      tags: ['white_check_mark'],
      adminPath: '/admin/notifications',
      force: true,
    });
    results.push = pushRes.push;
  }

  return c.json({ ok: true, results });
});
