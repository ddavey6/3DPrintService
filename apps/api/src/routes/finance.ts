import {
  DEFAULT_FINANCE_SETTINGS,
  EXPENSE_CATEGORY_LABELS,
  EXPENSE_PAYMENT_METHOD_LABELS,
  LABOUR_TASK_LABELS,
  MAINTENANCE_COMPONENT_LABELS,
  REPORT_PERIODS,
  calculateDepreciationPerHourCents,
  calculateElectricityCostCents,
  calculateEstimatedJobProfitability,
  calculateFilamentCostCents,
  calculateLabourCostCents,
  calculateRealizedPeriodProfitability,
  evaluateTaxThresholds,
  expenseCreateSchema,
  expenseUpdateSchema,
  labourLogCreateSchema,
  maintenanceLogCreateSchema,
  resolveReportDateRange,
  type ExpenseCategory,
  type ExpensePaymentMethod,
  type LabourTaskType,
  type MaintenanceComponentType,
  type QuoteCalculationResult,
  type ReportPeriod,
} from '@cv3dp/core';
import { Hono } from 'hono';
import type { HonoEnv } from '../types.ts';
import { getBusinessSettings, writeAuditLog } from '../lib/seed.ts';

export const financeRoutes = new Hono<HonoEnv>();

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function estimateTotalMinutesFromQuote(approved: QuoteCalculationResult | null, fallbackMinutes: number | null): number {
  if (approved && typeof approved.totalPrintMinutes === 'number' && approved.totalPrintMinutes > 0) {
    return approved.totalPrintMinutes;
  }
  return fallbackMinutes && fallbackMinutes > 0 ? fallbackMinutes : 0;
}

function resolveSpoolCosts(
  row: {
    purchase_cost_cad_cents: number | null;
    retail_replacement_cad_cents: number | null;
    product_retail_cents: number | null;
    original_weight_g: number | null;
    nominal_weight_g: number | null;
  },
  fallbackRetailPerKgCents: number,
): { actualPerSpoolCents: number; retailPerSpoolCents: number; nominalWeightG: number } {
  const nominalWeightG = Number(row.nominal_weight_g || row.original_weight_g || 1000) || 1000;
  const fallbackForSpool = Math.round((nominalWeightG / 1000) * fallbackRetailPerKgCents);
  const retailPerSpoolCents = Number(
    row.retail_replacement_cad_cents ?? row.product_retail_cents ?? fallbackForSpool,
  );
  const actualPerSpoolCents = Number(row.purchase_cost_cad_cents ?? retailPerSpoolCents);
  return {
    actualPerSpoolCents: Math.max(0, actualPerSpoolCents),
    retailPerSpoolCents: Math.max(0, retailPerSpoolCents),
    nominalWeightG,
  };
}

function mapExpenseRow(e: Record<string, unknown>) {
  const category = String(e.category) as ExpenseCategory;
  const paymentMethod = String(e.payment_method) as ExpensePaymentMethod;
  return {
    id: Number(e.id),
    expenseDate: String(e.expense_date),
    category,
    categoryLabel: EXPENSE_CATEGORY_LABELS[category] ?? category,
    vendor: String(e.vendor ?? ''),
    description: String(e.description ?? ''),
    amountCents: Number(e.amount_cents ?? 0),
    taxCents: Number(e.tax_cents ?? 0),
    totalCents: Number(e.amount_cents ?? 0) + Number(e.tax_cents ?? 0),
    currency: String(e.currency ?? 'CAD'),
    paymentMethod,
    paymentMethodLabel: EXPENSE_PAYMENT_METHOD_LABELS[paymentMethod] ?? paymentMethod,
    printerId: e.printer_id === null || e.printer_id === undefined ? null : Number(e.printer_id),
    printerName: e.printer_name ? String(e.printer_name) : null,
    quoteId: e.quote_id === null || e.quote_id === undefined ? null : Number(e.quote_id),
    quoteNumber: e.quote_number ? String(e.quote_number) : null,
    spoolId: e.spool_id === null || e.spool_id === undefined ? null : Number(e.spool_id),
    spoolCode: e.spool_code ? String(e.spool_code) : null,
    receiptReference: String(e.receipt_reference ?? ''),
    isDeductible: e.is_deductible === 1,
    notes: String(e.notes ?? ''),
    createdAt: String(e.created_at),
    updatedAt: String(e.updated_at),
  };
}

// ============================================================
// EXPENSES CRUD
// ============================================================
financeRoutes.get('/expenses', async (c) => {
  const category = c.req.query('category')?.trim() || '';
  const startDate = c.req.query('startDate')?.trim() || '';
  const endDate = c.req.query('endDate')?.trim() || '';
  const printerIdParam = c.req.query('printerId')?.trim() || '';
  const q = c.req.query('q')?.trim().toLowerCase() || '';

  const conds: string[] = [];
  const binds: unknown[] = [];

  if (category) {
    conds.push(`e.category = ?${binds.length + 1}`);
    binds.push(category);
  }
  if (startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    conds.push(`e.expense_date >= ?${binds.length + 1}`);
    binds.push(startDate);
  }
  if (endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    conds.push(`e.expense_date <= ?${binds.length + 1}`);
    binds.push(endDate);
  }
  if (printerIdParam && Number.isInteger(Number(printerIdParam))) {
    conds.push(`e.printer_id = ?${binds.length + 1}`);
    binds.push(Number(printerIdParam));
  }
  if (q) {
    conds.push(`(LOWER(e.vendor) LIKE ?${binds.length + 1} OR LOWER(e.description) LIKE ?${binds.length + 1} OR LOWER(e.receipt_reference) LIKE ?${binds.length + 1})`);
    binds.push(`%${q}%`);
  }

  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await c.env.DB.prepare(
    `SELECT e.*, p.name as printer_name, qu.quote_number, s.spool_code
     FROM expenses e
     LEFT JOIN printers p ON p.id = e.printer_id
     LEFT JOIN quotes qu ON qu.id = e.quote_id
     LEFT JOIN spools s ON s.id = e.spool_id
     ${where}
     ORDER BY e.expense_date DESC, e.id DESC
     LIMIT 500`,
  )
    .bind(...binds)
    .all<Record<string, unknown>>();

  const expenses = (res.results ?? []).map(mapExpenseRow);
  const byCategory: Record<string, number> = {};
  let totalAmountCents = 0;
  let totalTaxCents = 0;
  for (const e of expenses) {
    const lineTotal = e.amountCents + e.taxCents;
    totalAmountCents += e.amountCents;
    totalTaxCents += e.taxCents;
    byCategory[e.category] = (byCategory[e.category] ?? 0) + lineTotal;
  }

  return c.json({
    expenses,
    summary: {
      count: expenses.length,
      totalAmountCents,
      totalTaxCents,
      totalWithTaxCents: totalAmountCents + totalTaxCents,
      byCategory,
    },
  });
});

financeRoutes.post('/expenses', async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = expenseCreateSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid expense details.', issues: parsed.error.flatten().fieldErrors }, 400);
  }

  const d = parsed.data;
  const nowIso = new Date().toISOString();
  const user = c.get('adminUser')!;

  const ins = await c.env.DB.prepare(
    `INSERT INTO expenses (
       expense_date, category, vendor, description, amount_cents, tax_cents, currency,
       payment_method, printer_id, quote_id, spool_id, receipt_reference, is_deductible,
       notes, created_by_user_id, created_at, updated_at
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'CAD', ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?15)`,
  )
    .bind(
      d.expenseDate,
      d.category,
      d.vendor,
      d.description,
      d.amountCents,
      d.taxCents,
      d.paymentMethod,
      d.printerId ?? null,
      d.quoteId ?? null,
      d.spoolId ?? null,
      d.receiptReference,
      d.isDeductible ? 1 : 0,
      d.notes,
      user.id,
      nowIso,
    )
    .run();

  const id = Number(ins.meta.last_row_id);
  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'expense_created',
    entityType: 'expense',
    entityId: String(id),
    details: { category: d.category, amountCents: d.amountCents, taxCents: d.taxCents, vendor: d.vendor },
  });

  return c.json({ ok: true, id }, 201);
});

financeRoutes.patch('/expenses/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid expense ID.' }, 400);

  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = expenseUpdateSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid expense update.', issues: parsed.error.flatten().fieldErrors }, 400);
  }

  const existing = await c.env.DB.prepare('SELECT id FROM expenses WHERE id = ?1').bind(id).first();
  if (!existing) return c.json({ error: 'Expense not found.' }, 404);

  const d = parsed.data;
  const sets: string[] = [];
  const binds: unknown[] = [];
  const map: Array<[keyof typeof d, string, (v: unknown) => unknown]> = [
    ['expenseDate', 'expense_date', (v) => v],
    ['category', 'category', (v) => v],
    ['vendor', 'vendor', (v) => v],
    ['description', 'description', (v) => v],
    ['amountCents', 'amount_cents', (v) => v],
    ['taxCents', 'tax_cents', (v) => v],
    ['paymentMethod', 'payment_method', (v) => v],
    ['printerId', 'printer_id', (v) => v ?? null],
    ['quoteId', 'quote_id', (v) => v ?? null],
    ['spoolId', 'spool_id', (v) => v ?? null],
    ['receiptReference', 'receipt_reference', (v) => v],
    ['isDeductible', 'is_deductible', (v) => (v ? 1 : 0)],
    ['notes', 'notes', (v) => v],
  ];
  for (const [k, col, transform] of map) {
    if (d[k] !== undefined) {
      sets.push(`${col} = ?${binds.length + 1}`);
      binds.push(transform(d[k]));
    }
  }
  if (sets.length === 0) return c.json({ ok: true, id });

  const nowIso = new Date().toISOString();
  sets.push(`updated_at = ?${binds.length + 1}`);
  binds.push(nowIso, id);

  await c.env.DB.prepare(`UPDATE expenses SET ${sets.join(', ')} WHERE id = ?${binds.length}`)
    .bind(...binds)
    .run();

  const user = c.get('adminUser')!;
  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'expense_updated',
    entityType: 'expense',
    entityId: String(id),
    details: d,
  });

  return c.json({ ok: true, id, updatedAt: nowIso });
});

financeRoutes.delete('/expenses/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid expense ID.' }, 400);
  const existing = await c.env.DB.prepare('SELECT id, description, amount_cents FROM expenses WHERE id = ?1')
    .bind(id)
    .first<{ id: number; description: string; amount_cents: number }>();
  if (!existing) return c.json({ error: 'Expense not found.' }, 404);

  await c.env.DB.prepare('DELETE FROM expenses WHERE id = ?1').bind(id).run();
  const user = c.get('adminUser')!;
  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'expense_deleted',
    entityType: 'expense',
    entityId: String(id),
    details: { description: existing.description, amountCents: existing.amount_cents },
  });
  return c.json({ ok: true, id });
});

// ============================================================
// MAINTENANCE LOGS CRUD
// ============================================================
financeRoutes.get('/maintenance', async (c) => {
  const printerIdParam = c.req.query('printerId')?.trim() || '';
  const startDate = c.req.query('startDate')?.trim() || '';
  const endDate = c.req.query('endDate')?.trim() || '';

  const conds: string[] = [];
  const binds: unknown[] = [];
  if (printerIdParam && Number.isInteger(Number(printerIdParam))) {
    conds.push(`m.printer_id = ?${binds.length + 1}`);
    binds.push(Number(printerIdParam));
  }
  if (startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    conds.push(`m.performed_at >= ?${binds.length + 1}`);
    binds.push(startDate);
  }
  if (endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    conds.push(`m.performed_at <= ?${binds.length + 1}`);
    binds.push(endDate);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await c.env.DB.prepare(
    `SELECT m.*, p.name as printer_name, p.code as printer_code
     FROM maintenance_logs m
     JOIN printers p ON p.id = m.printer_id
     ${where}
     ORDER BY m.performed_at DESC, m.id DESC
     LIMIT 300`,
  )
    .bind(...binds)
    .all<Record<string, unknown>>();

  const logs = (res.results ?? []).map((m) => {
    const componentType = String(m.component_type) as MaintenanceComponentType;
    return {
      id: Number(m.id),
      printerId: Number(m.printer_id),
      printerName: String(m.printer_name),
      printerCode: String(m.printer_code),
      performedAt: String(m.performed_at),
      componentType,
      componentLabel: MAINTENANCE_COMPONENT_LABELS[componentType] ?? componentType,
      title: String(m.title),
      costCents: Number(m.cost_cents ?? 0),
      printerHoursAtService:
        m.printer_hours_at_service === null || m.printer_hours_at_service === undefined
          ? null
          : Number(m.printer_hours_at_service),
      expenseId: m.expense_id === null || m.expense_id === undefined ? null : Number(m.expense_id),
      notes: String(m.notes ?? ''),
      createdAt: String(m.created_at),
    };
  });

  return c.json({
    logs,
    summary: {
      count: logs.length,
      totalCostCents: logs.reduce((s, l) => s + l.costCents, 0),
    },
  });
});

financeRoutes.post('/maintenance', async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = maintenanceLogCreateSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid maintenance log.', issues: parsed.error.flatten().fieldErrors }, 400);
  }

  const d = parsed.data;
  const printer = await c.env.DB.prepare('SELECT id, name, operating_hours FROM printers WHERE id = ?1')
    .bind(d.printerId)
    .first<{ id: number; name: string; operating_hours: number }>();
  if (!printer) return c.json({ error: 'Printer not found.' }, 404);

  const nowIso = new Date().toISOString();
  const user = c.get('adminUser')!;
  const hours = d.printerHoursAtService ?? Number(printer.operating_hours ?? 0);

  let expenseId: number | null = null;
  if (d.costCents > 0 && d.recordExpense) {
    const expIns = await c.env.DB.prepare(
      `INSERT INTO expenses (
         expense_date, category, vendor, description, amount_cents, tax_cents, currency,
         payment_method, printer_id, receipt_reference, is_deductible, notes, created_by_user_id, created_at, updated_at
       ) VALUES (?1, 'maintenance_parts', ?2, ?3, ?4, 0, 'CAD', ?5, ?6, ?7, 1, ?8, ?9, ?10, ?10)`,
    )
      .bind(
        d.performedAt,
        d.vendor,
        `[${printer.name}] ${d.title}`,
        d.costCents,
        d.paymentMethod,
        d.printerId,
        d.receiptReference,
        d.notes,
        user.id,
        nowIso,
      )
      .run();
    expenseId = Number(expIns.meta.last_row_id);
  }

  const maintIns = await c.env.DB.prepare(
    `INSERT INTO maintenance_logs (
       printer_id, performed_at, component_type, title, cost_cents, printer_hours_at_service,
       expense_id, notes, created_by_user_id, created_at
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
  )
    .bind(
      d.printerId,
      d.performedAt,
      d.componentType,
      d.title,
      d.costCents,
      hours,
      expenseId,
      d.notes,
      user.id,
      nowIso,
    )
    .run();

  const id = Number(maintIns.meta.last_row_id);
  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'maintenance_logged',
    entityType: 'maintenance_log',
    entityId: String(id),
    details: { printerId: d.printerId, componentType: d.componentType, costCents: d.costCents, expenseId },
  });

  return c.json({ ok: true, id, expenseId }, 201);
});

financeRoutes.delete('/maintenance/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid maintenance log ID.' }, 400);
  const deleteExpense = c.req.query('deleteExpense') === '1';

  const row = await c.env.DB.prepare('SELECT id, expense_id, title FROM maintenance_logs WHERE id = ?1')
    .bind(id)
    .first<{ id: number; expense_id: number | null; title: string }>();
  if (!row) return c.json({ error: 'Maintenance log not found.' }, 404);

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare('DELETE FROM maintenance_logs WHERE id = ?1').bind(id),
  ];
  if (deleteExpense && row.expense_id) {
    stmts.push(c.env.DB.prepare('DELETE FROM expenses WHERE id = ?1').bind(row.expense_id));
  }
  await c.env.DB.batch(stmts);
  return c.json({ ok: true, id });
});

// ============================================================
// HANDS-ON LABOUR LOGS CRUD
// ============================================================
financeRoutes.get('/labour', async (c) => {
  const quoteIdParam = c.req.query('quoteId')?.trim() || '';
  const startDate = c.req.query('startDate')?.trim() || '';
  const endDate = c.req.query('endDate')?.trim() || '';
  const includePersonal = c.req.query('includePersonal') !== '0';

  const conds: string[] = [];
  const binds: unknown[] = [];
  if (quoteIdParam && Number.isInteger(Number(quoteIdParam))) {
    conds.push(`l.quote_id = ?${binds.length + 1}`);
    binds.push(Number(quoteIdParam));
  }
  if (startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    conds.push(`l.work_date >= ?${binds.length + 1}`);
    binds.push(startDate);
  }
  if (endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    conds.push(`l.work_date <= ?${binds.length + 1}`);
    binds.push(endDate);
  }
  if (!includePersonal) {
    conds.push('l.is_personal = 0');
  }

  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await c.env.DB.prepare(
    `SELECT l.*, q.quote_number, p.name as printer_name
     FROM labour_logs l
     LEFT JOIN quotes q ON q.id = l.quote_id
     LEFT JOIN printers p ON p.id = l.printer_id
     ${where}
     ORDER BY l.work_date DESC, l.id DESC
     LIMIT 500`,
  )
    .bind(...binds)
    .all<Record<string, unknown>>();

  const logs = (res.results ?? []).map((l) => {
    const taskType = String(l.task_type) as LabourTaskType;
    return {
      id: Number(l.id),
      quoteId: l.quote_id === null || l.quote_id === undefined ? null : Number(l.quote_id),
      quoteNumber: l.quote_number ? String(l.quote_number) : null,
      printerId: l.printer_id === null || l.printer_id === undefined ? null : Number(l.printer_id),
      printerName: l.printer_name ? String(l.printer_name) : null,
      workDate: String(l.work_date),
      taskType,
      taskLabel: LABOUR_TASK_LABELS[taskType] ?? taskType,
      minutes: round1(Number(l.minutes ?? 0)),
      hourlyRateCents: Number(l.hourly_rate_cents ?? 0),
      costCents: Number(l.cost_cents ?? 0),
      isPersonal: l.is_personal === 1,
      notes: String(l.notes ?? ''),
      createdAt: String(l.created_at),
    };
  });

  let businessMinutes = 0;
  let businessCostCents = 0;
  let personalMinutes = 0;
  for (const l of logs) {
    if (l.isPersonal) personalMinutes += l.minutes;
    else {
      businessMinutes += l.minutes;
      businessCostCents += l.costCents;
    }
  }

  return c.json({
    logs,
    summary: {
      count: logs.length,
      businessMinutes: round1(businessMinutes),
      businessCostCents,
      personalMinutes: round1(personalMinutes),
    },
  });
});

financeRoutes.post('/labour', async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = labourLogCreateSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid labour log details.', issues: parsed.error.flatten().fieldErrors }, 400);
  }

  const d = parsed.data;
  const settings = await getBusinessSettings(c.env.DB);
  const fin = settings.finance ?? DEFAULT_FINANCE_SETTINGS;
  const hourlyRateCents = d.hourlyRateCents ?? fin.labourHourlyRateCents;
  const costCents = d.isPersonal ? 0 : calculateLabourCostCents(d.minutes, hourlyRateCents);
  const nowIso = new Date().toISOString();
  const user = c.get('adminUser')!;

  const ins = await c.env.DB.prepare(
    `INSERT INTO labour_logs (
       quote_id, printer_id, work_date, task_type, minutes, hourly_rate_cents,
       cost_cents, is_personal, notes, created_by_user_id, created_at
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
  )
    .bind(
      d.quoteId ?? null,
      d.printerId ?? null,
      d.workDate,
      d.taskType,
      round1(d.minutes),
      hourlyRateCents,
      costCents,
      d.isPersonal ? 1 : 0,
      d.notes,
      user.id,
      nowIso,
    )
    .run();

  const id = Number(ins.meta.last_row_id);
  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'labour_logged',
    entityType: 'labour_log',
    entityId: String(id),
    details: { quoteId: d.quoteId ?? null, taskType: d.taskType, minutes: d.minutes, isPersonal: d.isPersonal, costCents },
  });

  return c.json({ ok: true, id, hourlyRateCents, costCents }, 201);
});

financeRoutes.delete('/labour/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid labour log ID.' }, 400);
  const existing = await c.env.DB.prepare('SELECT id FROM labour_logs WHERE id = ?1').bind(id).first();
  if (!existing) return c.json({ error: 'Labour log not found.' }, 404);
  await c.env.DB.prepare('DELETE FROM labour_logs WHERE id = ?1').bind(id).run();
  return c.json({ ok: true, id });
});

// ============================================================
// PER-ORDER PROFITABILITY (Admin-Only)
// ============================================================
financeRoutes.get('/orders/:id/profitability', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid order ID.' }, 400);

  const settings = await getBusinessSettings(c.env.DB);
  const fin = settings.finance ?? DEFAULT_FINANCE_SETTINGS;

  const quote = await c.env.DB.prepare(
    `SELECT id, quote_number, status, assigned_printer_id, approved_quote_json, estimate_json,
            approved_total_cents, estimated_total_cents, known_grams, known_print_minutes
     FROM quotes WHERE id = ?1`,
  )
    .bind(id)
    .first<Record<string, unknown>>();
  if (!quote) return c.json({ error: 'Order not found.' }, 404);

  const [printersRes, paymentsRes, adjRes, jobsRes, expRes, labourRes] = await Promise.all([
    c.env.DB.prepare(`SELECT * FROM printers ORDER BY id ASC`).all<Record<string, unknown>>(),
    c.env.DB.prepare(`SELECT entry_type, amount_cents FROM payments WHERE quote_id = ?1`)
      .bind(id)
      .all<{ entry_type: string; amount_cents: number }>(),
    c.env.DB.prepare(
      `SELECT sa.delta_g, sa.method, s.purchase_cost_cad_cents, s.retail_replacement_cad_cents,
              s.original_weight_g, fp.nominal_weight_g, fp.retail_price_cad_cents as product_retail_cents
       FROM spool_adjustments sa
       JOIN spools s ON s.id = sa.spool_id
       JOIN filament_products fp ON fp.id = s.product_id
       WHERE sa.quote_id = ?1 AND sa.delta_g < 0 AND sa.is_personal_print = 0`,
    )
      .bind(id)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(`SELECT duration_minutes, wasted_grams, job_type FROM print_jobs WHERE quote_id = ?1`)
      .bind(id)
      .all<{ duration_minutes: number | null; wasted_grams: number | null; job_type: string }>(),
    c.env.DB.prepare(`SELECT category, amount_cents, tax_cents FROM expenses WHERE quote_id = ?1`)
      .bind(id)
      .all<{ category: string; amount_cents: number; tax_cents: number }>(),
    c.env.DB.prepare(
      `SELECT id, work_date, task_type, minutes, hourly_rate_cents, cost_cents, is_personal, notes
       FROM labour_logs WHERE quote_id = ?1 ORDER BY work_date DESC, id DESC`,
    )
      .bind(id)
      .all<Record<string, unknown>>(),
  ]);

  const printers = printersRes.results ?? [];
  const printer =
    printers.find((p) => Number(p.id) === Number(quote.assigned_printer_id)) ?? printers[0];
  const wattsEstimate = Number(printer?.watts_estimate ?? 220);
  const depPerHr = calculateDepreciationPerHourCents(
    Number(printer?.purchase_cost_cents ?? 0),
    Number(printer?.residual_value_cents ?? 0),
    Number(printer?.useful_hours ?? 0),
  );

  const approved = quote.approved_quote_json
    ? (JSON.parse(String(quote.approved_quote_json)) as QuoteCalculationResult)
    : quote.estimate_json
      ? (JSON.parse(String(quote.estimate_json)) as QuoteCalculationResult)
      : null;

  const revenueCents = Number(quote.approved_total_cents ?? quote.estimated_total_cents ?? 0);
  const estGrams = approved?.totalFilamentGrams ?? Number(quote.known_grams ?? 0);
  const estMinutes = estimateTotalMinutesFromQuote(approved, quote.known_print_minutes ? Number(quote.known_print_minutes) : null);

  let netCollectedCents = 0;
  for (const pay of paymentsRes.results ?? []) {
    netCollectedCents += pay.entry_type === 'refund' ? -Number(pay.amount_cents) : Number(pay.amount_cents);
  }
  netCollectedCents = Math.max(0, netCollectedCents);

  let actualPurchaseMatCents = 0;
  let actualRetailMatCents = 0;
  let actualFailedWasteCents = 0;
  let consumedGrams = 0;
  let wastedGrams = 0;

  for (const a of adjRes.results ?? []) {
    const grams = Math.abs(Number(a.delta_g ?? 0));
    const costs = resolveSpoolCosts(
      {
        purchase_cost_cad_cents: a.purchase_cost_cad_cents === null ? null : Number(a.purchase_cost_cad_cents),
        retail_replacement_cad_cents:
          a.retail_replacement_cad_cents === null ? null : Number(a.retail_replacement_cad_cents),
        product_retail_cents: a.product_retail_cents === null ? null : Number(a.product_retail_cents),
        original_weight_g: a.original_weight_g === null ? null : Number(a.original_weight_g),
        nominal_weight_g: a.nominal_weight_g === null ? null : Number(a.nominal_weight_g),
      },
      fin.defaultFilamentReplacementCentsPerKg,
    );
    if (String(a.method) === 'failed_print') {
      wastedGrams += grams;
      actualFailedWasteCents += calculateFilamentCostCents(grams, costs.retailPerSpoolCents, costs.nominalWeightG);
    } else {
      consumedGrams += grams;
      actualPurchaseMatCents += calculateFilamentCostCents(grams, costs.actualPerSpoolCents, costs.nominalWeightG);
      actualRetailMatCents += calculateFilamentCostCents(grams, costs.retailPerSpoolCents, costs.nominalWeightG);
    }
  }

  let directExpensesCents = 0;
  let paymentFeesCents = 0;
  for (const ex of expRes.results ?? []) {
    const total = Number(ex.amount_cents ?? 0) + Number(ex.tax_cents ?? 0);
    if (ex.category === 'payment_fees') paymentFeesCents += total;
    else directExpensesCents += total;
  }

  const labourLogs = (labourRes.results ?? []).map((l) => {
    const taskType = String(l.task_type) as LabourTaskType;
    return {
      id: Number(l.id),
      workDate: String(l.work_date),
      taskType,
      taskLabel: LABOUR_TASK_LABELS[taskType] ?? taskType,
      minutes: round1(Number(l.minutes ?? 0)),
      hourlyRateCents: Number(l.hourly_rate_cents ?? 0),
      costCents: Number(l.cost_cents ?? 0),
      isPersonal: l.is_personal === 1,
      notes: String(l.notes ?? ''),
    };
  });

  const businessLabourMinutes = labourLogs
    .filter((l) => !l.isPersonal)
    .reduce((s, l) => s + l.minutes, 0);
  const businessLabourCostCents = labourLogs
    .filter((l) => !l.isPersonal)
    .reduce((s, l) => s + l.costCents, 0);

  const jobMinutes = (jobsRes.results ?? []).reduce((s, j) => s + Number(j.duration_minutes ?? 0), 0);
  const realizedMinutes = jobMinutes > 0 ? jobMinutes : estMinutes;
  const effectivePurchaseMatCents =
    consumedGrams > 0
      ? actualPurchaseMatCents
      : calculateFilamentCostCents(estGrams, fin.defaultFilamentReplacementCentsPerKg, 1000);
  const effectiveRetailMatCents =
    consumedGrams > 0
      ? actualRetailMatCents
      : calculateFilamentCostCents(estGrams, fin.defaultFilamentReplacementCentsPerKg, 1000);

  const estimated = calculateEstimatedJobProfitability({
    revenueCents,
    filamentActualCostCents: effectivePurchaseMatCents,
    filamentRetailCostCents: effectiveRetailMatCents,
    printMinutes: estMinutes,
    wattsEstimate,
    electricityRateCentsPerKwh: fin.electricityRateCentsPerKwh,
    depreciationPerHourCents: depPerHr,
    failedPrintContingencyPercent: fin.failedPrintContingencyPercent,
    labourMinutes: businessLabourMinutes,
    labourHourlyRateCents: fin.labourHourlyRateCents,
    paymentFeesCents,
    directOtherCostsCents: directExpensesCents,
  });

  const realizedElectricityCents = calculateElectricityCostCents(
    wattsEstimate,
    realizedMinutes,
    fin.electricityRateCentsPerKwh,
  );
  const realizedDepreciationCents = Math.round((realizedMinutes / 60) * depPerHr);
  const realized = calculateRealizedPeriodProfitability({
    completedOrderRevenueCents: quote.status === 'completed' ? revenueCents : 0,
    netCashCollectedCents: netCollectedCents,
    actualPurchaseMaterialCostCents: actualPurchaseMatCents,
    retailReplacementMaterialCostCents: actualRetailMatCents,
    actualFailedPrintCostCents: actualFailedWasteCents,
    electricityCostCents: realizedElectricityCents,
    depreciationCostCents: realizedDepreciationCents,
    maintenanceExpensesCents: 0,
    filamentPurchaseCashCents: 0,
    equipmentExpensesCents: 0,
    paymentFeesCents,
    otherOperatingExpensesCents: directExpensesCents,
    totalRecordedExpensesCents: directExpensesCents + paymentFeesCents + actualPurchaseMatCents,
    labourMinutes: businessLabourMinutes,
    labourCostCents: businessLabourCostCents,
    businessMachineHours: round2(realizedMinutes / 60),
  });

  return c.json({
    orderId: id,
    quoteNumber: String(quote.quote_number),
    status: String(quote.status),
    printerName: printer ? String(printer.name) : null,
    depreciationPerHourCents: depPerHr,
    consumedGrams: round1(consumedGrams),
    wastedGrams: round1(wastedGrams),
    estimated,
    realized,
    labourLogs,
  });
});

// ============================================================
// BUSINESS FINANCIAL & OPERATIONAL REPORTS (Admin-Only)
// ============================================================
financeRoutes.get('/reports/summary', async (c) => {
  const periodRaw = c.req.query('period')?.trim() || 'monthly';
  const period: ReportPeriod = (REPORT_PERIODS as readonly string[]).includes(periodRaw)
    ? (periodRaw as ReportPeriod)
    : 'monthly';
  const customStart = c.req.query('startDate')?.trim();
  const customEnd = c.req.query('endDate')?.trim();
  const nowIso = new Date().toISOString();
  const dateRange = resolveReportDateRange(period, customStart, customEnd, nowIso);
  const trailingStartIso = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString();

  const settings = await getBusinessSettings(c.env.DB);
  const fin = settings.finance ?? DEFAULT_FINANCE_SETTINGS;

  const [
    printersRes,
    quotesRes,
    paymentsRes,
    expensesRes,
    maintenanceRes,
    labourRes,
    spoolsRes,
    adjustmentsRes,
    jobsRes,
  ] = await Promise.all([
    c.env.DB.prepare(`SELECT * FROM printers ORDER BY id ASC`).all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT id, quote_number, status, customer_name, materials_json, is_rush,
              assigned_printer_id, approved_quote_json, estimate_json,
              approved_total_cents, estimated_total_cents, known_grams, known_print_minutes,
              completed_at, updated_at, created_at
       FROM quotes`,
    ).all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT p.*, q.quote_number, q.customer_name, q.status as quote_status
       FROM payments p
       JOIN quotes q ON q.id = p.quote_id
       ORDER BY p.received_at DESC, p.id DESC`,
    ).all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT e.*, p.name as printer_name, qu.quote_number, s.spool_code
       FROM expenses e
       LEFT JOIN printers p ON p.id = e.printer_id
       LEFT JOIN quotes qu ON qu.id = e.quote_id
       LEFT JOIN spools s ON s.id = e.spool_id
       WHERE e.expense_date >= ?1 AND e.expense_date <= ?2
       ORDER BY e.expense_date DESC, e.id DESC`,
    )
      .bind(dateRange.startDate, dateRange.endDate)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT m.*, p.name as printer_name
       FROM maintenance_logs m
       JOIN printers p ON p.id = m.printer_id
       WHERE m.performed_at >= ?1 AND m.performed_at <= ?2
       ORDER BY m.performed_at DESC, m.id DESC`,
    )
      .bind(dateRange.startDate, dateRange.endDate)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT l.*, q.quote_number, p.name as printer_name
       FROM labour_logs l
       LEFT JOIN quotes q ON q.id = l.quote_id
       LEFT JOIN printers p ON p.id = l.printer_id
       WHERE l.work_date >= ?1 AND l.work_date <= ?2
       ORDER BY l.work_date DESC, l.id DESC`,
    )
      .bind(dateRange.startDate, dateRange.endDate)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT s.id, s.spool_code, s.remaining_g, s.reserved_g, s.original_weight_g,
              s.purchase_cost_cad_cents, s.retail_replacement_cad_cents, s.location, s.status,
              fp.material_code, fp.colour_name, fp.nominal_weight_g, fp.retail_price_cad_cents as product_retail_cents
       FROM spools s
       JOIN filament_products fp ON fp.id = s.product_id
       WHERE s.status = 'active'`,
    ).all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT sa.delta_g, sa.method, sa.is_personal_print, sa.quote_id, sa.created_at,
              s.purchase_cost_cad_cents, s.retail_replacement_cad_cents, s.original_weight_g,
              fp.nominal_weight_g, fp.retail_price_cad_cents as product_retail_cents
       FROM spool_adjustments sa
       JOIN spools s ON s.id = sa.spool_id
       JOIN filament_products fp ON fp.id = s.product_id
       WHERE sa.delta_g < 0 AND sa.created_at >= ?1 AND sa.created_at <= ?2`,
    )
      .bind(dateRange.startIso, dateRange.endIso)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT pj.id, pj.printer_id, pj.quote_id, pj.job_type, pj.gcode_state,
              pj.duration_minutes, pj.wasted_grams, pj.completed_at, pj.started_at
       FROM print_jobs pj
       WHERE COALESCE(pj.completed_at, pj.started_at) >= ?1
         AND COALESCE(pj.completed_at, pj.started_at) <= ?2`,
    )
      .bind(dateRange.startIso, dateRange.endIso)
      .all<Record<string, unknown>>(),
  ]);

  const printers = printersRes.results ?? [];
  const printerById = new Map<number, Record<string, unknown>>();
  for (const p of printers) printerById.set(Number(p.id), p);

  const paymentsByQuote = new Map<number, number>();
  let grossCashCollectedCents = 0;
  let refundsCents = 0;
  const periodPaymentRows: Array<Record<string, unknown>> = [];

  for (const pay of paymentsRes.results ?? []) {
    const qid = Number(pay.quote_id);
    const amt = Number(pay.amount_cents ?? 0);
    const isRefund = pay.entry_type === 'refund';
    paymentsByQuote.set(qid, (paymentsByQuote.get(qid) ?? 0) + (isRefund ? -amt : amt));
    const recAt = String(pay.received_at ?? '');
    if (recAt >= dateRange.startIso && recAt <= dateRange.endIso) {
      if (isRefund) refundsCents += amt;
      else grossCashCollectedCents += amt;
      periodPaymentRows.push({
        id: Number(pay.id),
        receivedAt: recAt,
        quoteNumber: String(pay.quote_number),
        customerName: String(pay.customer_name),
        entryType: String(pay.entry_type),
        method: String(pay.method),
        amountCents: isRefund ? -amt : amt,
        referenceCode: String(pay.reference_code ?? ''),
      });
    }
  }
  const netCashCollectedCents = grossCashCollectedCents - refundsCents;

  // Revenue, deposits held, outstanding balances, trailing 12-month revenue, material & order-type breakdowns
  let completedOrderCount = 0;
  let completedOrderRevenueCents = 0;
  let trailing12MonthRevenueCents = 0;
  let depositsHeldOrderCount = 0;
  let depositsHeldCents = 0;
  let outstandingBalancesCents = 0;

  let estimatedRevenueCents = 0;
  let estimatedMaterialActualCents = 0;
  let estimatedMaterialRetailCents = 0;
  let estimatedElectricityCents = 0;
  let estimatedDepreciationCents = 0;
  let estimatedContingencyCents = 0;
  let estimatedLabourCostCents = 0;
  let estimatedMachineMinutes = 0;

  const materialMap = new Map<string, { materialCode: string; orderCount: number; grams: number; revenueCents: number }>();
  const orderTypeStats = {
    standard: { count: 0, revenueCents: 0 },
    rush: { count: 0, revenueCents: 0 },
    specialOrder: { count: 0, revenueCents: 0 },
    customCad: { count: 0, revenueCents: 0 },
  };
  const printerAgg = new Map<
    number,
    {
      orderCount: number;
      revenueCents: number;
      periodBusinessMinutes: number;
      periodJobCount: number;
      periodFailedCount: number;
      wastedGrams: number;
      maintenanceCostCents: number;
    }
  >();
  for (const p of printers) {
    printerAgg.set(Number(p.id), {
      orderCount: 0,
      revenueCents: 0,
      periodBusinessMinutes: 0,
      periodJobCount: 0,
      periodFailedCount: 0,
      wastedGrams: 0,
      maintenanceCostCents: 0,
    });
  }

  const periodOrderRows: Array<Record<string, unknown>> = [];
  const activeStatuses = new Set([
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

  for (const q of quotesRes.results ?? []) {
    const qid = Number(q.id);
    const status = String(q.status);
    const totalCents = Number(q.approved_total_cents ?? q.estimated_total_cents ?? 0);
    const netPaid = Math.max(0, paymentsByQuote.get(qid) ?? 0);
    const completedAt = String(q.completed_at ?? q.updated_at ?? q.created_at ?? '');
    const approved = q.approved_quote_json
      ? (JSON.parse(String(q.approved_quote_json)) as QuoteCalculationResult)
      : q.estimate_json
        ? (JSON.parse(String(q.estimate_json)) as QuoteCalculationResult)
        : null;

    if (activeStatuses.has(status)) {
      if (netPaid > 0) {
        depositsHeldOrderCount += 1;
        depositsHeldCents += netPaid;
      }
      if (totalCents > netPaid) {
        outstandingBalancesCents += totalCents - netPaid;
      }
    }

    if (status === 'completed' && completedAt >= trailingStartIso && completedAt <= nowIso) {
      trailing12MonthRevenueCents += totalCents;
    }

    if (status === 'completed' && completedAt >= dateRange.startIso && completedAt <= dateRange.endIso) {
      completedOrderCount += 1;
      completedOrderRevenueCents += totalCents;
      periodOrderRows.push({
        quoteNumber: String(q.quote_number),
        customerName: String(q.customer_name),
        status,
        completedAt,
        totalCents,
        netPaidCents: netPaid,
        isRush: q.is_rush === 1,
      });

      const printerId = q.assigned_printer_id ? Number(q.assigned_printer_id) : Number(printers[0]?.id ?? 0);
      const pRow = printerById.get(printerId);
      const pAgg = printerAgg.get(printerId);
      if (pAgg) {
        pAgg.orderCount += 1;
        pAgg.revenueCents += totalCents;
      }

      const estGrams = approved?.totalFilamentGrams ?? Number(q.known_grams ?? 0);
      const estMins = estimateTotalMinutesFromQuote(approved, q.known_print_minutes ? Number(q.known_print_minutes) : null);
      const depHr = calculateDepreciationPerHourCents(
        Number(pRow?.purchase_cost_cents ?? 0),
        Number(pRow?.residual_value_cents ?? 0),
        Number(pRow?.useful_hours ?? 0),
      );
      const estMatRetail = calculateFilamentCostCents(estGrams, fin.defaultFilamentReplacementCentsPerKg, 1000);
      const estJob = calculateEstimatedJobProfitability({
        revenueCents: totalCents,
        filamentActualCostCents: estMatRetail,
        filamentRetailCostCents: estMatRetail,
        printMinutes: estMins,
        wattsEstimate: Number(pRow?.watts_estimate ?? 220),
        electricityRateCentsPerKwh: fin.electricityRateCentsPerKwh,
        depreciationPerHourCents: depHr,
        failedPrintContingencyPercent: fin.failedPrintContingencyPercent,
        labourMinutes: 0,
        labourHourlyRateCents: fin.labourHourlyRateCents,
      });
      estimatedRevenueCents += totalCents;
      estimatedMaterialActualCents += estJob.filamentActualCostCents;
      estimatedMaterialRetailCents += estJob.filamentRetailCostCents;
      estimatedElectricityCents += estJob.electricityCostCents;
      estimatedDepreciationCents += estJob.depreciationCostCents;
      estimatedContingencyCents += estJob.failedPrintContingencyCents;
      estimatedMachineMinutes += estMins;

      // Order type buckets
      const isSpecial = approved ? approved.specialOrderSurchargeCents > 0 : false;
      const isCad = approved ? approved.cadDesignCents > 0 : false;
      if (q.is_rush === 1) {
        orderTypeStats.rush.count += 1;
        orderTypeStats.rush.revenueCents += totalCents;
      } else if (isSpecial) {
        orderTypeStats.specialOrder.count += 1;
        orderTypeStats.specialOrder.revenueCents += totalCents;
      } else if (isCad) {
        orderTypeStats.customCad.count += 1;
        orderTypeStats.customCad.revenueCents += totalCents;
      } else {
        orderTypeStats.standard.count += 1;
        orderTypeStats.standard.revenueCents += totalCents;
      }

      // Material breakdown
      const mats = JSON.parse(String(q.materials_json ?? '[]')) as Array<{ materialCode?: string }>;
      const matCode = mats[0]?.materialCode || 'PLA_BASIC';
      const existingMat = materialMap.get(matCode) ?? { materialCode: matCode, orderCount: 0, grams: 0, revenueCents: 0 };
      existingMat.orderCount += 1;
      existingMat.grams = round1(existingMat.grams + estGrams);
      existingMat.revenueCents += totalCents;
      materialMap.set(matCode, existingMat);
    }
  }

  // Expenses breakdown
  const expenses = (expensesRes.results ?? []).map(mapExpenseRow);
  let maintenanceExpensesCents = 0;
  let filamentPurchaseCashCents = 0;
  let equipmentExpensesCents = 0;
  let paymentFeesCents = 0;
  let otherOperatingExpensesCents = 0;
  let totalRecordedExpensesCents = 0;

  for (const e of expenses) {
    const gross = e.amountCents + e.taxCents;
    totalRecordedExpensesCents += gross;
    if (e.category === 'maintenance_parts') {
      maintenanceExpensesCents += gross;
      if (e.printerId && printerAgg.has(e.printerId)) {
        printerAgg.get(e.printerId)!.maintenanceCostCents += gross;
      }
    } else if (e.category === 'filament_purchase') filamentPurchaseCashCents += gross;
    else if (e.category === 'equipment') equipmentExpensesCents += gross;
    else if (e.category === 'payment_fees') paymentFeesCents += gross;
    else otherOperatingExpensesCents += gross;
  }

  // Labour breakdown (personal strictly excluded from business profit)
  const labourRows = (labourRes.results ?? []).map((l) => {
    const taskType = String(l.task_type) as LabourTaskType;
    return {
      id: Number(l.id),
      workDate: String(l.work_date),
      taskType,
      taskLabel: LABOUR_TASK_LABELS[taskType] ?? taskType,
      quoteNumber: l.quote_number ? String(l.quote_number) : null,
      printerName: l.printer_name ? String(l.printer_name) : null,
      minutes: round1(Number(l.minutes ?? 0)),
      hourlyRateCents: Number(l.hourly_rate_cents ?? 0),
      costCents: Number(l.cost_cents ?? 0),
      isPersonal: l.is_personal === 1,
      notes: String(l.notes ?? ''),
    };
  });
  let businessLabourMinutes = 0;
  let businessLabourCostCents = 0;
  let personalLabourMinutes = 0;
  for (const l of labourRows) {
    if (l.isPersonal) personalLabourMinutes += l.minutes;
    else {
      businessLabourMinutes += l.minutes;
      businessLabourCostCents += l.costCents;
    }
  }
  estimatedLabourCostCents = businessLabourCostCents;

  // Filament consumption from spool_adjustments (business vs failed vs personal)
  let actualPurchaseMaterialCostCents = 0;
  let retailReplacementMaterialCostCents = 0;
  let actualFailedPrintCostCents = 0;
  let personalPrintCount = 0;
  let personalGramsUsed = 0;
  let personalRetailCostCents = 0;

  for (const a of adjustmentsRes.results ?? []) {
    const grams = Math.abs(Number(a.delta_g ?? 0));
    const costs = resolveSpoolCosts(
      {
        purchase_cost_cad_cents: a.purchase_cost_cad_cents === null ? null : Number(a.purchase_cost_cad_cents),
        retail_replacement_cad_cents:
          a.retail_replacement_cad_cents === null ? null : Number(a.retail_replacement_cad_cents),
        product_retail_cents: a.product_retail_cents === null ? null : Number(a.product_retail_cents),
        original_weight_g: a.original_weight_g === null ? null : Number(a.original_weight_g),
        nominal_weight_g: a.nominal_weight_g === null ? null : Number(a.nominal_weight_g),
      },
      fin.defaultFilamentReplacementCentsPerKg,
    );
    const retailCost = calculateFilamentCostCents(grams, costs.retailPerSpoolCents, costs.nominalWeightG);
    const actualCost = calculateFilamentCostCents(grams, costs.actualPerSpoolCents, costs.nominalWeightG);
    const method = String(a.method);
    if (method === 'personal_print' || a.is_personal_print === 1) {
      personalPrintCount += 1;
      personalGramsUsed += grams;
      personalRetailCostCents += retailCost;
    } else if (method === 'failed_print') {
      actualFailedPrintCostCents += retailCost;
    } else if (method === 'business_print') {
      actualPurchaseMaterialCostCents += actualCost;
      retailReplacementMaterialCostCents += retailCost;
    }
  }

  // Print jobs utilization & failure rates in period
  let totalBusinessJobMinutes = 0;
  for (const j of jobsRes.results ?? []) {
    const pid = Number(j.printer_id);
    const pAgg = printerAgg.get(pid);
    const jt = String(j.job_type);
    const dur = Math.max(0, Number(j.duration_minutes ?? 0));
    if (pAgg) {
      pAgg.periodJobCount += 1;
      if (jt === 'failed' || j.gcode_state === 'FAILED') {
        pAgg.periodFailedCount += 1;
        pAgg.wastedGrams = round1(pAgg.wastedGrams + Number(j.wasted_grams ?? 0));
      }
      if (jt !== 'personal') {
        pAgg.periodBusinessMinutes += dur;
        totalBusinessJobMinutes += dur;
      }
    }
  }

  // Fallback to completed-order print time for electricity/depreciation if no print_jobs were logged
  const useOrderMinutesFallback = totalBusinessJobMinutes === 0 && estimatedMachineMinutes > 0;
  let electricityCostCents = 0;
  let depreciationCostCents = 0;

  const revenueByPrinter = printers.map((p) => {
    const pid = Number(p.id);
    const agg = printerAgg.get(pid)!;
    const mins = useOrderMinutesFallback
      ? agg.orderCount > 0
        ? Math.round(estimatedMachineMinutes * (agg.orderCount / Math.max(1, completedOrderCount)))
        : 0
      : agg.periodBusinessMinutes;
    const hours = round2(mins / 60);
    const watts = Number(p.watts_estimate ?? 220);
    const depHr = calculateDepreciationPerHourCents(
      Number(p.purchase_cost_cents ?? 0),
      Number(p.residual_value_cents ?? 0),
      Number(p.useful_hours ?? 0),
    );
    const elec = calculateElectricityCostCents(watts, mins, fin.electricityRateCentsPerKwh);
    const dep = Math.round(hours * depHr);
    electricityCostCents += elec;
    depreciationCostCents += dep;
    return {
      printerId: pid,
      printerCode: String(p.code),
      printerName: String(p.name),
      orderCount: agg.orderCount,
      revenueCents: agg.revenueCents,
      totalOperatingHours: round2(Number(p.operating_hours ?? 0)),
      periodBusinessHours: hours,
      periodJobCount: agg.periodJobCount,
      periodFailedCount: agg.periodFailedCount,
      failureRatePercent:
        agg.periodJobCount > 0
          ? Math.round((agg.periodFailedCount / agg.periodJobCount) * 1000) / 10
          : 0,
      wastedGrams: agg.wastedGrams,
      electricityCostCents: elec,
      depreciationCostCents: dep,
      depreciationPerHourCents: depHr,
      maintenanceCostCents: agg.maintenanceCostCents,
      estimatedProfitCents: agg.revenueCents - elec - dep - agg.maintenanceCostCents,
    };
  });

  const businessMachineHours = round2(
    (useOrderMinutesFallback ? estimatedMachineMinutes : totalBusinessJobMinutes) / 60,
  );

  // Realized profitability (STRICTLY excludes contingency so failed-print waste is never double-counted)
  const realizedSummary = calculateRealizedPeriodProfitability({
    completedOrderRevenueCents,
    netCashCollectedCents,
    actualPurchaseMaterialCostCents,
    retailReplacementMaterialCostCents,
    actualFailedPrintCostCents,
    electricityCostCents,
    depreciationCostCents,
    maintenanceExpensesCents,
    filamentPurchaseCashCents,
    equipmentExpensesCents,
    paymentFeesCents,
    otherOperatingExpensesCents,
    totalRecordedExpensesCents,
    labourMinutes: round1(businessLabourMinutes),
    labourCostCents: businessLabourCostCents,
    businessMachineHours,
  });

  // Inventory valuation (actual purchase vs retail replacement)
  let totalPhysicalGrams = 0;
  let totalReservedGrams = 0;
  let purchaseCostValueCents = 0;
  let retailReplacementValueCents = 0;
  const inventoryRows: Array<Record<string, unknown>> = [];

  for (const s of spoolsRes.results ?? []) {
    const rem = Math.max(0, Number(s.remaining_g ?? 0));
    const resv = Math.max(0, Number(s.reserved_g ?? 0));
    const costs = resolveSpoolCosts(
      {
        purchase_cost_cad_cents: s.purchase_cost_cad_cents === null ? null : Number(s.purchase_cost_cad_cents),
        retail_replacement_cad_cents:
          s.retail_replacement_cad_cents === null ? null : Number(s.retail_replacement_cad_cents),
        product_retail_cents: s.product_retail_cents === null ? null : Number(s.product_retail_cents),
        original_weight_g: s.original_weight_g === null ? null : Number(s.original_weight_g),
        nominal_weight_g: s.nominal_weight_g === null ? null : Number(s.nominal_weight_g),
      },
      fin.defaultFilamentReplacementCentsPerKg,
    );
    const pVal = calculateFilamentCostCents(rem, costs.actualPerSpoolCents, costs.nominalWeightG);
    const rVal = calculateFilamentCostCents(rem, costs.retailPerSpoolCents, costs.nominalWeightG);
    totalPhysicalGrams += rem;
    totalReservedGrams += resv;
    purchaseCostValueCents += pVal;
    retailReplacementValueCents += rVal;
    inventoryRows.push({
      spoolCode: String(s.spool_code),
      materialCode: String(s.material_code),
      colourName: String(s.colour_name),
      location: String(s.location),
      remainingG: round1(rem),
      reservedG: round1(resv),
      purchaseValueCents: pVal,
      retailValueCents: rVal,
    });
  }

  const maintenanceRows = (maintenanceRes.results ?? []).map((m) => ({
    id: Number(m.id),
    performedAt: String(m.performed_at),
    printerName: String(m.printer_name),
    componentType: String(m.component_type),
    title: String(m.title),
    costCents: Number(m.cost_cents ?? 0),
    printerHoursAtService:
      m.printer_hours_at_service === null ? null : Number(m.printer_hours_at_service),
  }));

  const estimatedTotalEconomicCostCents =
    estimatedMaterialRetailCents +
    estimatedElectricityCents +
    estimatedDepreciationCents +
    estimatedContingencyCents +
    estimatedLabourCostCents;

  return c.json({
    dateRange,
    financeSettings: fin,
    revenueAndDeposits: {
      completedOrderCount,
      completedOrderRevenueCents,
      depositsHeldOrderCount,
      depositsHeldCents,
      grossCashCollectedCents,
      refundsCents,
      netCashCollectedCents,
      outstandingBalancesCents,
    },
    estimatedSummary: {
      revenueCents: estimatedRevenueCents,
      materialActualCostCents: estimatedMaterialActualCents,
      materialRetailCostCents: estimatedMaterialRetailCents,
      electricityCostCents: estimatedElectricityCents,
      depreciationCostCents: estimatedDepreciationCents,
      failedPrintContingencyPercent: fin.failedPrintContingencyPercent,
      failedPrintContingencyCents: estimatedContingencyCents,
      labourCostCents: estimatedLabourCostCents,
      estimatedEconomicProfitCents: estimatedRevenueCents - estimatedTotalEconomicCostCents,
    },
    realizedSummary,
    personalPrinting: {
      printCount: personalPrintCount,
      gramsUsed: round1(personalGramsUsed),
      estimatedRetailCostCents: personalRetailCostCents,
      labourMinutes: round1(personalLabourMinutes),
      revenueCents: 0,
    },
    revenueByMaterial: Array.from(materialMap.values()).sort((a, b) => b.revenueCents - a.revenueCents),
    revenueByPrinter,
    revenueByOrderType: orderTypeStats,
    inventoryValuation: {
      activeSpoolCount: (spoolsRes.results ?? []).length,
      totalPhysicalGrams: round1(totalPhysicalGrams),
      totalReservedGrams: round1(totalReservedGrams),
      totalAvailableGrams: round1(Math.max(0, totalPhysicalGrams - totalReservedGrams)),
      purchaseCostValueCents,
      retailReplacementValueCents,
    },
    taxThresholds: evaluateTaxThresholds(trailing12MonthRevenueCents, fin),
    bookkeeping: {
      orders: periodOrderRows,
      payments: periodPaymentRows,
      expenses,
      maintenance: maintenanceRows,
      labour: labourRows,
      inventory: inventoryRows,
    },
  });
});
