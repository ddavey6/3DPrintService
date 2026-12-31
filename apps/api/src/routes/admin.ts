import {
  LOW_STOCK_THRESHOLD_G,
  ORDER_STATUS_LABELS,
  adminChangePasswordSchema,
  adminLoginSchema,
  adminPricingUpdateSchema,
  adminQuoteUpdateSchema,
  businessSettingsSchema,
  canTransitionOrderStatus,
  classifyPrinterSyncHealth,
  formatCad,
  requiresDepositBeforeProduction,
  type OrderStatus,
  type PricingRules,
  type QuoteCalculationResult,
} from '@cv3dp/core';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { HonoEnv } from '../types.ts';
import {
  DUMMY_PASSWORD_HASH,
  decryptToken,
  generateRandomToken,
  getRequiredSessionSecret,
  hashIp,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from '../lib/crypto.ts';
import { getBrevoSentTodayCount } from '../lib/notifications.ts';
import { checkRateLimit } from '../lib/rate-limit.ts';
import {
  ensureSeeded,
  getActivePricingVersion,
  getBusinessSettings,
  writeAuditLog,
} from '../lib/seed.ts';
import {
  computeInventoryAndPrinterChecks,
  computeQuoteEstimatedProfitability,
} from '../lib/stock-matching.ts';
import { backupRoutes } from './backup.ts';
import { bambuAdminRoutes } from './bambu.ts';
import { financeRoutes } from './finance.ts';
import { inventoryRoutes } from './inventory.ts';
import { checkDepositGateForQuote, orderRoutes } from './orders.ts';
import { promoRoutes } from './promo.ts';
import { workbenchRoutes } from './workbench.ts';

const SESSION_COOKIE_NAME = 'cv3dp_admin_session';
const SESSION_DURATION_SECONDS = 60 * 60 * 24 * 7; // 7 days

export const adminRoutes = new Hono<HonoEnv>();

function isAllowedOrigin(c: Context<HonoEnv>): boolean {
  const method = c.req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;

  const secFetchSite = c.req.header('sec-fetch-site')?.trim().toLowerCase();
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return false;
  }

  const requestOrigin = new URL(c.req.url).origin;
  const configured = c.env.PUBLIC_BASE_URL?.trim();
  let configuredOrigin: string | null = null;
  if (configured) {
    try {
      configuredOrigin = new URL(configured).origin;
    } catch {
      configuredOrigin = null;
    }
  }

  const matchesAllowed = (candidateUrl: string): boolean => {
    try {
      const origin = new URL(candidateUrl).origin;
      return origin === requestOrigin || (configuredOrigin !== null && origin === configuredOrigin);
    } catch {
      return false;
    }
  };

  const originHeader = c.req.header('origin');
  if (originHeader) {
    return matchesAllowed(originHeader);
  }

  const refererHeader = c.req.header('referer');
  if (refererHeader) {
    return matchesAllowed(refererHeader);
  }

  return true; // Non-browser clients / same-origin fetch without Origin or Referer
}

adminRoutes.use('*', async (c, next) => {
  await ensureSeeded(c.env);
  if (!isAllowedOrigin(c)) {
    return c.json({ error: 'Cross-origin request rejected.' }, 403);
  }
  await next();
});

const requireAdmin: MiddlewareHandler<HonoEnv> = async (c, next) => {
  const rawToken = getCookie(c, SESSION_COOKIE_NAME);
  if (!rawToken) {
    return c.json({ error: 'Authentication required.' }, 401);
  }
  const tokenHash = await sha256Hex(rawToken);
  const now = new Date().toISOString();
  const row = await c.env.DB.prepare(
    `SELECT u.id, u.email, u.display_name, u.role, s.expires_at
     FROM admin_sessions s
     JOIN admin_users u ON u.id = s.user_id
     WHERE s.token_hash = ?1 AND u.is_active = 1`,
  )
    .bind(tokenHash)
    .first<{
      id: number;
      email: string;
      display_name: string;
      role: string;
      expires_at: string;
    }>();

  if (!row || row.expires_at <= now) {
    if (row) {
      await c.env.DB.prepare('DELETE FROM admin_sessions WHERE token_hash = ?1')
        .bind(tokenHash)
        .run();
    }
    deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
    return c.json({ error: 'Session expired. Please sign in again.' }, 401);
  }

  c.set('adminUser', {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
  });
  c.set('sessionTokenHash', tokenHash);
  await next();
};

adminRoutes.post('/auth/login', async (c) => {
  const ipSalt = getRequiredSessionSecret(c.env);
  const ipH = await hashIp(c.req.raw, ipSalt);
  const rl = await checkRateLimit(c.env.DB, `admin_login:${ipH}`, 10, 900);
  if (!rl.allowed) {
    return c.json({ error: 'Too many sign-in attempts. Try again in 15 minutes.' }, 429);
  }

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }

  const parsed = adminLoginSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'Enter a valid email and password.' }, 400);
  }

  const email = parsed.data.email.toLowerCase();
  const user = await c.env.DB.prepare(
    `SELECT id, email, display_name, password_hash, role, is_active
     FROM admin_users
     WHERE email = ?1`,
  )
    .bind(email)
    .first<{
      id: number;
      email: string;
      display_name: string;
      password_hash: string;
      role: string;
      is_active: number;
    }>();

  const valid =
    user && user.is_active === 1
      ? await verifyPassword(parsed.data.password, user.password_hash)
      : await verifyPassword(parsed.data.password, DUMMY_PASSWORD_HASH).then(() => false);

  if (!user || !valid) {
    await writeAuditLog(c.env.DB, {
      actorType: 'public',
      action: 'admin_login_failed',
      entityType: 'admin_user',
      entityId: email,
      ipHash: ipH,
    });
    return c.json({ error: 'Invalid email or password.' }, 401);
  }

  const rawSessionToken = generateRandomToken(32);
  const tokenHash = await sha256Hex(rawSessionToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_DURATION_SECONDS * 1000).toISOString();
  const userAgent = (c.req.header('user-agent') ?? '').slice(0, 240);

  await c.env.DB.prepare(
    `INSERT INTO admin_sessions (token_hash, user_id, expires_at, created_at, user_agent)
     VALUES (?1, ?2, ?3, ?4, ?5)`,
  )
    .bind(tokenHash, user.id, expiresAt, now.toISOString(), userAgent)
    .run();

  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'admin_login_success',
    entityType: 'admin_user',
    entityId: String(user.id),
    ipHash: ipH,
  });

  const isHttps = new URL(c.req.url).protocol === 'https:';
  setCookie(c, SESSION_COOKIE_NAME, rawSessionToken, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: isHttps,
    path: '/',
    maxAge: SESSION_DURATION_SECONDS,
  });

  return c.json({
    user: {
      id: user.id,
      email: user.email,
      displayName: user.display_name,
      role: user.role,
    },
  });
});

adminRoutes.post('/auth/logout', requireAdmin, async (c) => {
  const tokenHash = c.get('sessionTokenHash');
  const user = c.get('adminUser');
  if (tokenHash) {
    await c.env.DB.prepare('DELETE FROM admin_sessions WHERE token_hash = ?1')
      .bind(tokenHash)
      .run();
  }
  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user?.id ?? null,
    action: 'admin_logout',
    entityType: 'admin_user',
    entityId: user ? String(user.id) : '',
  });
  deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
  return c.json({ ok: true });
});

adminRoutes.get('/auth/me', requireAdmin, async (c) => {
  return c.json({ user: c.get('adminUser') });
});

adminRoutes.post('/auth/change-password', requireAdmin, async (c) => {
  const user = c.get('adminUser')!;
  const currentSessionHash = c.get('sessionTokenHash') ?? '';
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = adminChangePasswordSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      {
        error: parsed.error.issues[0]?.message ?? 'Invalid password change payload.',
        issues: parsed.error.flatten().fieldErrors,
      },
      400,
    );
  }

  const row = await c.env.DB.prepare(
    'SELECT id, password_hash FROM admin_users WHERE id = ?1 AND is_active = 1',
  )
    .bind(user.id)
    .first<{ id: number; password_hash: string }>();
  if (!row) {
    return c.json({ error: 'Admin account not found.' }, 404);
  }

  const ok = await verifyPassword(parsed.data.currentPassword, row.password_hash);
  if (!ok) {
    return c.json({ error: 'Current password is incorrect.' }, 401);
  }

  const newHash = await hashPassword(parsed.data.newPassword);
  const now = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE admin_users SET password_hash = ?1, updated_at = ?2 WHERE id = ?3').bind(
      newHash,
      now,
      user.id,
    ),
    c.env.DB.prepare('DELETE FROM admin_sessions WHERE user_id = ?1 AND token_hash != ?2').bind(
      user.id,
      currentSessionHash,
    ),
    c.env.DB.prepare(
      `INSERT INTO audit_logs (actor_type, actor_id, action, entity_type, entity_id, details_json, ip_hash, created_at)
       VALUES ('admin', ?1, 'admin_password_changed', 'admin_user', ?2, '{}', '', ?3)`,
    ).bind(user.id, String(user.id), now),
  ]);

  return c.json({ ok: true, message: 'Password updated and other sessions revoked.' });
});

// All remaining admin routes require authentication.
adminRoutes.use('*', requireAdmin);
adminRoutes.route('/', inventoryRoutes);
adminRoutes.route('/', workbenchRoutes);
adminRoutes.route('/', orderRoutes);
adminRoutes.route('/', bambuAdminRoutes);
adminRoutes.route('/', financeRoutes);
adminRoutes.route('/', backupRoutes);
adminRoutes.route('/', promoRoutes);

adminRoutes.get('/dashboard', async (c) => {
  const nowIso = new Date().toISOString();
  const monthStartStr = `${nowIso.slice(0, 7)}-01`;
  const monthStartIso = `${monthStartStr}T00:00:00.000Z`;
  const [
    statusCounts,
    activePricing,
    printerCountRow,
    printerSummaryRes,
    unreconciledJobsRow,
    monthlyRevenueRow,
    monthlyExpensesRow,
    recentQuotes,
    spoolStats,
    resCountRow,
    lowStockRows,
    confirmedOrdersRes,
    paymentTotalsRow,
    brevoSentToday,
  ] = await Promise.all([
    c.env.DB.prepare(
      `SELECT status, COUNT(*) as cnt FROM quotes GROUP BY status`,
    ).all<{ status: string; cnt: number }>(),
    getActivePricingVersion(c.env.DB),
    c.env.DB.prepare('SELECT COUNT(*) as cnt FROM printers').first<{ cnt: number }>(),
    c.env.DB.prepare(
      `SELECT id, code, name, availability_status, last_sync_at, last_sync_status,
              sync_verified_on_hardware, operating_hours
       FROM printers ORDER BY id ASC`,
    ).all<{
      id: number;
      code: string;
      name: string;
      availability_status: string;
      last_sync_at: string | null;
      last_sync_status: string;
      sync_verified_on_hardware: number;
      operating_hours: number;
    }>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) as cnt FROM print_jobs WHERE filament_reconciled = 0`,
    ).first<{ cnt: number }>(),
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(COALESCE(approved_total_cents, estimated_total_cents, 0)), 0) as rev
       FROM quotes
       WHERE status = 'completed' AND COALESCE(completed_at, updated_at) >= ?1`,
    )
      .bind(monthStartIso)
      .first<{ rev: number }>(),
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(amount_cents + tax_cents), 0) as exp
       FROM expenses
       WHERE expense_date >= ?1`,
    )
      .bind(monthStartStr)
      .first<{ exp: number }>(),
    c.env.DB.prepare(
      `SELECT q.id, q.quote_number, q.status, q.customer_name, q.model_repository,
              q.is_rush, q.estimated_total_cents, q.created_at, p.version_number as pricing_version_number
       FROM quotes q
       JOIN pricing_rule_versions p ON p.id = q.pricing_version_id
       ORDER BY q.created_at DESC
       LIMIT 6`,
    ).all<{
      id: number;
      quote_number: string;
      status: OrderStatus;
      customer_name: string;
      model_repository: string | null;
      is_rush: number;
      estimated_total_cents: number | null;
      created_at: string;
      pricing_version_number: number;
    }>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) as active_spools,
              COALESCE(SUM(remaining_g), 0) as total_physical_g,
              COALESCE(SUM(reserved_g), 0) as total_reserved_g,
              COALESCE(SUM(CASE WHEN (remaining_g - reserved_g) < ?1 THEN 1 ELSE 0 END), 0) as low_stock_count
       FROM spools WHERE status = 'active'`,
    )
      .bind(LOW_STOCK_THRESHOLD_G)
      .first<{
        active_spools: number;
        total_physical_g: number;
        total_reserved_g: number;
        low_stock_count: number;
      }>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) as cnt FROM spool_reservations WHERE status = 'active'`,
    ).first<{ cnt: number }>(),
    c.env.DB.prepare(
      `SELECT s.id, s.spool_code, s.remaining_g, s.reserved_g, s.location,
              p.colour_name, p.material_code, p.swatch_hex
       FROM spools s
       JOIN filament_products p ON p.id = s.product_id
       WHERE s.status = 'active' AND (s.remaining_g - s.reserved_g) < ?1
       ORDER BY (s.remaining_g - s.reserved_g) ASC
       LIMIT 5`,
    )
      .bind(LOW_STOCK_THRESHOLD_G)
      .all<{
        id: number;
        spool_code: string;
        remaining_g: number;
        reserved_g: number;
        location: string;
        colour_name: string;
        material_code: string;
        swatch_hex: string;
      }>(),
    c.env.DB.prepare(
      `SELECT q.id, q.status, q.approved_total_cents, q.pickup_deadline_at,
              COALESCE(SUM(CASE WHEN pay.entry_type = 'refund' THEN -pay.amount_cents ELSE pay.amount_cents END), 0) as net_paid_cents
       FROM quotes q
       LEFT JOIN payments pay ON pay.quote_id = q.id
       WHERE q.status IN (
         'awaiting_deposit', 'deposit_received', 'awaiting_filament_purchase',
         'filament_ordered', 'awaiting_filament_delivery', 'ready_to_print',
         'printing', 'print_failed', 'reprinting', 'quality_inspection',
         'ready_for_pickup', 'pickup_scheduled', 'uncollected'
       )
       GROUP BY q.id`,
    ).all<{
      id: number;
      status: OrderStatus;
      approved_total_cents: number | null;
      pickup_deadline_at: string | null;
      net_paid_cents: number;
    }>(),
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(CASE WHEN entry_type = 'refund' THEN -amount_cents ELSE amount_cents END), 0) as net_collected_cents
       FROM payments`,
    ).first<{ net_collected_cents: number }>(),
    getBrevoSentTodayCount(c.env.DB),
  ]);

  const countsByStatus: Record<string, number> = {};
  let totalQuotes = 0;
  for (const row of statusCounts.results ?? []) {
    countsByStatus[row.status] = row.cnt;
    totalQuotes += row.cnt;
  }

  let overduePickup = 0;
  let outstandingBalanceCents = 0;
  for (const ord of confirmedOrdersRes.results ?? []) {
    if (
      ord.status === 'uncollected' ||
      ((ord.status === 'ready_for_pickup' || ord.status === 'pickup_scheduled') &&
        ord.pickup_deadline_at &&
        ord.pickup_deadline_at < nowIso)
    ) {
      overduePickup += 1;
    }
    const total = Number(ord.approved_total_cents ?? 0);
    const netPaid = Math.max(0, Number(ord.net_paid_cents ?? 0));
    if (total > netPaid) {
      outstandingBalanceCents += total - netPaid;
    }
  }

  return c.json({
    counts: {
      totalQuotes,
      newRequests: countsByStatus.quote_requested ?? 0,
      awaitingReview:
        (countsByStatus.awaiting_review ?? 0) + (countsByStatus.awaiting_slicing ?? 0),
      awaitingDeposit: countsByStatus.awaiting_deposit ?? 0,
      awaitingFilament:
        (countsByStatus.awaiting_filament_purchase ?? 0) +
        (countsByStatus.filament_ordered ?? 0) +
        (countsByStatus.awaiting_filament_delivery ?? 0),
      inProduction:
        (countsByStatus.deposit_received ?? 0) +
        (countsByStatus.ready_to_print ?? 0) +
        (countsByStatus.printing ?? 0) +
        (countsByStatus.print_failed ?? 0) +
        (countsByStatus.reprinting ?? 0) +
        (countsByStatus.quality_inspection ?? 0),
      readyForPickup:
        (countsByStatus.ready_for_pickup ?? 0) + (countsByStatus.pickup_scheduled ?? 0),
      overduePickup,
      outstandingBalanceCents,
      netCollectedCents: Math.max(0, Number(paymentTotalsRow?.net_collected_cents ?? 0)),
      brevoSentToday,
      activePricingVersion: activePricing.versionNumber,
      printerCount: printerCountRow?.cnt ?? 0,
      activeSpoolCount: spoolStats?.active_spools ?? 0,
      lowStockCount: spoolStats?.low_stock_count ?? 0,
      activeReservationCount: resCountRow?.cnt ?? 0,
      totalPhysicalGrams: Math.round(spoolStats?.total_physical_g ?? 0),
      totalReservedGrams: Math.round(spoolStats?.total_reserved_g ?? 0),
      unreconciledPrintJobs: unreconciledJobsRow?.cnt ?? 0,
      monthlyRevenueCents: Number(monthlyRevenueRow?.rev ?? 0),
      monthlyEstimatedProfitCents:
        Number(monthlyRevenueRow?.rev ?? 0) - Number(monthlyExpensesRow?.exp ?? 0),
    },
    countsByStatus,
    printers: (printerSummaryRes.results ?? []).map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      availabilityStatus: p.availability_status,
      lastSyncAt: p.last_sync_at,
      lastSyncStatus: p.last_sync_status,
      syncVerifiedOnHardware: p.sync_verified_on_hardware === 1,
      syncHealth: classifyPrinterSyncHealth(p.last_sync_at, p.last_sync_status),
      operatingHours: Math.round(Number(p.operating_hours) * 100) / 100,
    })),
    lowStockSpools: (lowStockRows.results ?? []).map((s) => ({
      id: s.id,
      spoolCode: s.spool_code,
      materialCode: s.material_code,
      colourName: s.colour_name,
      swatchHex: s.swatch_hex,
      location: s.location,
      remainingG: Math.round(s.remaining_g * 10) / 10,
      reservedG: Math.round(s.reserved_g * 10) / 10,
      availableG: Math.max(0, Math.round((s.remaining_g - s.reserved_g) * 10) / 10),
    })),
    recentQuotes: (recentQuotes.results ?? []).map((q) => ({
      id: q.id,
      quoteNumber: q.quote_number,
      status: q.status,
      statusLabel: ORDER_STATUS_LABELS[q.status] ?? q.status,
      customerName: q.customer_name,
      modelRepository: q.model_repository,
      isRush: q.is_rush === 1,
      estimatedTotalCents: q.estimated_total_cents,
      pricingVersionNumber: q.pricing_version_number,
      createdAt: q.created_at,
    })),
  });
});

adminRoutes.get('/quotes', async (c) => {
  const statusFilter = c.req.query('status')?.trim() || '';
  const search = c.req.query('q')?.trim().toLowerCase() || '';

  let sql = `
    SELECT q.id, q.quote_number, q.status, q.customer_name, q.customer_email,
           q.model_repository, q.external_model_url, q.quantity, q.is_rush,
           q.estimated_total_cents, q.estimated_deposit_cents, q.created_at,
           q.updated_at, p.version_number as pricing_version_number
    FROM quotes q
    JOIN pricing_rule_versions p ON p.id = q.pricing_version_id
  `;
  const binds: unknown[] = [];
  const clauses: string[] = [];

  if (statusFilter) {
    clauses.push(`q.status = ?${binds.length + 1}`);
    binds.push(statusFilter);
  }
  if (search) {
    const pattern = `%${search}%`;
    clauses.push(
      `(LOWER(q.quote_number) LIKE ?${binds.length + 1} OR LOWER(q.customer_name) LIKE ?${binds.length + 1} OR LOWER(q.customer_email) LIKE ?${binds.length + 1})`,
    );
    binds.push(pattern);
  }

  if (clauses.length > 0) {
    sql += ` WHERE ${clauses.join(' AND ')}`;
  }
  sql += ' ORDER BY q.created_at DESC LIMIT 100';

  const result = await c.env.DB.prepare(sql).bind(...binds).all<{
    id: number;
    quote_number: string;
    status: OrderStatus;
    customer_name: string;
    customer_email: string;
    model_repository: string | null;
    external_model_url: string | null;
    quantity: number;
    is_rush: number;
    estimated_total_cents: number | null;
    estimated_deposit_cents: number | null;
    created_at: string;
    updated_at: string;
    pricing_version_number: number;
  }>();

  return c.json({
    quotes: (result.results ?? []).map((q) => ({
      id: q.id,
      quoteNumber: q.quote_number,
      status: q.status,
      statusLabel: ORDER_STATUS_LABELS[q.status] ?? q.status,
      customerName: q.customer_name,
      customerEmail: q.customer_email,
      modelRepository: q.model_repository,
      externalModelUrl: q.external_model_url,
      quantity: q.quantity,
      isRush: q.is_rush === 1,
      estimatedTotalCents: q.estimated_total_cents,
      estimatedDepositCents: q.estimated_deposit_cents,
      pricingVersionNumber: q.pricing_version_number,
      createdAt: q.created_at,
      updatedAt: q.updated_at,
    })),
  });
});

adminRoutes.get('/quotes/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ error: 'Invalid quote ID.' }, 400);
  }

  const row = await c.env.DB.prepare(
    `SELECT q.*, p.version_number as pricing_version_number
     FROM quotes q
     JOIN pricing_rule_versions p ON p.id = q.pricing_version_id
     WHERE q.id = ?1`,
  )
    .bind(id)
    .first<Record<string, unknown>>();

  if (!row) {
    return c.json({ error: 'Quote not found.' }, 404);
  }

  const [events, filesRes, importsRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT id, from_status, to_status, actor_type, note, created_at
       FROM quote_events
       WHERE quote_id = ?1
       ORDER BY created_at DESC`,
    )
      .bind(id)
      .all<{
        id: number;
        from_status: string | null;
        to_status: string;
        actor_type: string;
        note: string;
        created_at: string;
      }>(),
    c.env.DB.prepare(
      `SELECT id, original_filename, sanitized_filename, file_ext, file_kind, size_bytes,
              sha256_hex, storage_provider, dimensions_json, metadata_json, expires_at, created_at
       FROM quote_files
       WHERE quote_id = ?1 AND deleted_at IS NULL
       ORDER BY created_at ASC`,
    )
      .bind(id)
      .all<{
        id: number;
        original_filename: string;
        sanitized_filename: string;
        file_ext: string;
        file_kind: string;
        size_bytes: number;
        sha256_hex: string;
        storage_provider: string;
        dimensions_json: string | null;
        metadata_json: string;
        expires_at: string;
        created_at: string;
      }>(),
    c.env.DB.prepare(
      `SELECT id, source_type, filename, confidence, extracted_summary_json, warnings_json, created_at
       FROM slicer_imports
       WHERE quote_id = ?1
       ORDER BY created_at DESC
       LIMIT 20`,
    )
      .bind(id)
      .all<{
        id: number;
        source_type: string;
        filename: string;
        confidence: number | null;
        extracted_summary_json: string;
        warnings_json: string;
        created_at: string;
      }>(),
  ]);

  let customerTrackingPath: string | null = null;
  if (typeof row.public_token_enc === 'string' && row.public_token_enc) {
    const ipSalt = getRequiredSessionSecret(c.env);
    const decrypted = await decryptToken(row.public_token_enc, ipSalt);
    if (decrypted) customerTrackingPath = `/track/${decrypted}`;
  }

  const pricingSnapshot = JSON.parse(String(row.pricing_snapshot_json)) as PricingRules;
  const estimateObj = row.estimate_json
    ? (JSON.parse(String(row.estimate_json)) as QuoteCalculationResult)
    : null;
  const reviewedInputObj = row.reviewed_input_json
    ? (JSON.parse(String(row.reviewed_input_json)) as {
        input?: Parameters<typeof computeInventoryAndPrinterChecks>[1];
        filamentProductIds?: Array<number | null>;
      })
    : null;
  const approvedQuoteObj = row.approved_quote_json
    ? (JSON.parse(String(row.approved_quote_json)) as QuoteCalculationResult)
    : null;

  const profitBasis = approvedQuoteObj ?? estimateObj;
  let estimatedProfitability: Awaited<ReturnType<typeof computeQuoteEstimatedProfitability>> | null = null;
  if (profitBasis && profitBasis.grandTotalCents > 0) {
    const checks = reviewedInputObj?.input
      ? (
          await computeInventoryAndPrinterChecks(
            c.env.DB,
            reviewedInputObj.input,
            pricingSnapshot,
            reviewedInputObj.filamentProductIds,
          )
        ).inventoryChecks
      : [];
    estimatedProfitability = await computeQuoteEstimatedProfitability(
      c.env.DB,
      profitBasis,
      reviewedInputObj?.input ?? null,
      checks,
      typeof row.assigned_printer_id === 'number' ? row.assigned_printer_id : null,
    );
  }

  return c.json({
    quote: {
      id: row.id,
      quoteNumber: row.quote_number,
      status: row.status,
      statusLabel: ORDER_STATUS_LABELS[row.status as OrderStatus] ?? row.status,
      customerName: row.customer_name,
      customerEmail: row.customer_email,
      customerPhone: row.customer_phone,
      externalModelUrl: row.external_model_url,
      modelRepository: row.model_repository,
      modelDescription: row.model_description,
      materials: JSON.parse(String(row.materials_json)),
      quantity: row.quantity,
      dimensionsScale: row.dimensions_scale,
      intendedUse: row.intended_use,
      qualityRequirement: row.quality_requirement,
      notes: row.notes,
      isRush: row.is_rush === 1,
      knownGrams: row.known_grams,
      knownPrintMinutes: row.known_print_minutes,
      pricingVersionId: row.pricing_version_id,
      pricingVersionNumber: row.pricing_version_number,
      pricingSnapshot,
      promoCode: typeof row.promo_code === 'string' ? row.promo_code : '',
      promoSnapshot: row.promo_snapshot_json ? JSON.parse(String(row.promo_snapshot_json)) : null,
      estimate: estimateObj,
      reviewedInput: reviewedInputObj,
      approvedQuote: approvedQuoteObj,
      approvedAt: row.approved_at ?? null,
      quoteExpiresAt: row.quote_expires_at ?? null,
      acceptedAt: row.accepted_at ?? null,
      assignedPrinterId: row.assigned_printer_id ?? null,
      customerTrackingPath,
      adminNotes: row.admin_notes,
      ipRightsConfirmed: row.ip_rights_confirmed === 1,
      policyAccepted: row.policy_accepted === 1,
      consentRecordedAt: row.consent_recorded_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    },
    estimatedProfitability,
    files: (filesRes.results ?? []).map((f) => ({
      id: f.id,
      originalFilename: f.original_filename,
      sanitizedFilename: f.sanitized_filename,
      fileExt: f.file_ext,
      fileKind: f.file_kind,
      sizeBytes: f.size_bytes,
      sha256Hex: f.sha256_hex,
      storageProvider: f.storage_provider,
      dimensions: f.dimensions_json ? JSON.parse(f.dimensions_json) : null,
      metadata: JSON.parse(f.metadata_json || '{}'),
      expiresAt: f.expires_at,
      createdAt: f.created_at,
    })),
    slicerImports: (importsRes.results ?? []).map((si) => ({
      id: si.id,
      sourceType: si.source_type,
      filename: si.filename,
      confidence: si.confidence,
      extractedSummary: JSON.parse(si.extracted_summary_json || '{}'),
      warnings: JSON.parse(si.warnings_json || '[]'),
      createdAt: si.created_at,
    })),
    events: (events.results ?? []).map((ev) => ({
      id: ev.id,
      fromStatus: ev.from_status,
      toStatus: ev.to_status,
      actorType: ev.actor_type,
      note: ev.note,
      createdAt: ev.created_at,
    })),
  });
});

adminRoutes.patch('/quotes/:id', async (c) => {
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

  const parsed = adminQuoteUpdateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'Invalid quote update.', issues: parsed.error.flatten().fieldErrors }, 400);
  }

  const current = await c.env.DB.prepare(
    `SELECT id, status, admin_notes, quote_number, approved_total_cents, approved_deposit_cents
     FROM quotes WHERE id = ?1`,
  )
    .bind(id)
    .first<{
      id: number;
      status: OrderStatus;
      admin_notes: string;
      quote_number: string;
      approved_total_cents: number | null;
      approved_deposit_cents: number | null;
    }>();

  if (!current) {
    return c.json({ error: 'Quote not found.' }, 404);
  }

  const nextStatus = parsed.data.status;
  if (nextStatus && nextStatus !== current.status) {
    if (!canTransitionOrderStatus(current.status, nextStatus)) {
      return c.json(
        {
          error: `Invalid status transition from "${ORDER_STATUS_LABELS[current.status]}" to "${ORDER_STATUS_LABELS[nextStatus]}".`,
        },
        409,
      );
    }
    if (requiresDepositBeforeProduction(nextStatus)) {
      const gate = await checkDepositGateForQuote(
        c.env.DB,
        id,
        current.approved_total_cents,
        current.approved_deposit_cents,
      );
      if (!gate.ok) {
        return c.json(
          {
            error: `Required deposit (${formatCad(gate.paymentSummary.requiredDepositCents)}) must be verified before moving to "${ORDER_STATUS_LABELS[nextStatus]}". Record the payment in Orders.`,
            code: 'DEPOSIT_REQUIRED',
          },
          409,
        );
      }
    }
  }

  const updatedStatus = nextStatus ?? current.status;
  const updatedNotes = parsed.data.adminNotes !== undefined ? parsed.data.adminNotes : current.admin_notes;
  const now = new Date().toISOString();
  const user = c.get('adminUser')!;

  await c.env.DB.prepare(
    `UPDATE quotes SET status = ?1, admin_notes = ?2, updated_at = ?3 WHERE id = ?4`,
  )
    .bind(updatedStatus, updatedNotes, now, id)
    .run();

  if (updatedStatus !== current.status) {
    await c.env.DB.prepare(
      `INSERT INTO quote_events (quote_id, from_status, to_status, actor_type, actor_id, note, created_at)
       VALUES (?1, ?2, ?3, 'admin', ?4, ?5, ?6)`,
    )
      .bind(id, current.status, updatedStatus, user.id, 'Status updated by admin.', now)
      .run();
  }

  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'quote_updated',
    entityType: 'quote',
    entityId: current.quote_number,
    details: {
      fromStatus: current.status,
      toStatus: updatedStatus,
      notesChanged: parsed.data.adminNotes !== undefined,
    },
  });

  return c.json({
    ok: true,
    id,
    status: updatedStatus,
    statusLabel: ORDER_STATUS_LABELS[updatedStatus],
    adminNotes: updatedNotes,
    updatedAt: now,
  });
});

adminRoutes.get('/pricing', async (c) => {
  const [active, historyRows] = await Promise.all([
    getActivePricingVersion(c.env.DB),
    c.env.DB.prepare(
      `SELECT id, version_number, notes, created_at
       FROM pricing_rule_versions
       ORDER BY version_number DESC
       LIMIT 25`,
    ).all<{ id: number; version_number: number; notes: string; created_at: string }>(),
  ]);

  return c.json({
    active,
    history: (historyRows.results ?? []).map((h) => ({
      id: h.id,
      versionNumber: h.version_number,
      notes: h.notes,
      createdAt: h.created_at,
    })),
  });
});

adminRoutes.put('/pricing', async (c) => {
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }

  const parsed = adminPricingUpdateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      { error: 'Invalid pricing rules.', issues: parsed.error.flatten().fieldErrors },
      400,
    );
  }

  const user = c.get('adminUser')!;
  const maxRow = await c.env.DB.prepare(
    'SELECT COALESCE(MAX(version_number), 0) as max_v FROM pricing_rule_versions',
  ).first<{ max_v: number }>();
  const nextVersion = (maxRow?.max_v ?? 0) + 1;
  const now = new Date().toISOString();

  // Atomic batch insert of immutable pricing rule version + audit entry.
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO pricing_rule_versions (version_number, rules_json, notes, created_by_user_id, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5)`,
    ).bind(
      nextVersion,
      JSON.stringify(parsed.data.rules),
      parsed.data.notes || `Version ${nextVersion}`,
      user.id,
      now,
    ),
    c.env.DB.prepare(
      `INSERT INTO audit_logs (actor_type, actor_id, action, entity_type, entity_id, details_json, ip_hash, created_at)
       VALUES ('admin', ?1, 'pricing_version_created', 'pricing_rule_version', ?2, ?3, '', ?4)`,
    ).bind(
      user.id,
      String(nextVersion),
      JSON.stringify({ notes: parsed.data.notes }),
      now,
    ),
  ]);

  const active = await getActivePricingVersion(c.env.DB);
  return c.json({ active }, 201);
});

adminRoutes.get('/settings', async (c) => {
  const settings = await getBusinessSettings(c.env.DB);
  return c.json({ settings });
});

adminRoutes.put('/settings', async (c) => {
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }

  const parsed = businessSettingsSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      { error: 'Please check the settings fields.', issues: parsed.error.flatten().fieldErrors },
      400,
    );
  }

  const user = c.get('adminUser')!;
  const now = new Date().toISOString();

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE business_settings SET settings_json = ?1, updated_by_user_id = ?2, updated_at = ?3 WHERE id = 1`,
    ).bind(JSON.stringify(parsed.data), user.id, now),
    c.env.DB.prepare(
      `INSERT INTO audit_logs (actor_type, actor_id, action, entity_type, entity_id, details_json, ip_hash, created_at)
       VALUES ('admin', ?1, 'settings_updated', 'business_settings', '1', '{}', '', ?2)`,
    ).bind(user.id, now),
  ]);

  return c.json({ settings: parsed.data, updatedAt: now });
});

adminRoutes.get('/audit-logs', async (c) => {
  const result = await c.env.DB.prepare(
    `SELECT id, actor_type, actor_id, action, entity_type, entity_id, details_json, created_at
     FROM audit_logs
     ORDER BY created_at DESC
     LIMIT 100`,
  ).all<{
    id: number;
    actor_type: string;
    actor_id: number | null;
    action: string;
    entity_type: string;
    entity_id: string;
    details_json: string;
    created_at: string;
  }>();

  return c.json({
    logs: (result.results ?? []).map((l) => ({
      id: l.id,
      actorType: l.actor_type,
      actorId: l.actor_id,
      action: l.action,
      entityType: l.entity_type,
      entityId: l.entity_id,
      details: JSON.parse(l.details_json),
      createdAt: l.created_at,
    })),
  });
});
