import { adminPromoCodeCreateSchema, adminPromoCodeUpdateSchema } from '@cv3dp/core';
import { Hono } from 'hono';
import type { HonoEnv } from '../types.ts';
import { rowToPromoDto, type PromoCodeRow } from '../lib/promo.ts';
import { writeAuditLog } from '../lib/seed.ts';

export const promoRoutes = new Hono<HonoEnv>();

promoRoutes.get('/promo-codes', async (c) => {
  const res = await c.env.DB.prepare(
    'SELECT * FROM promo_codes ORDER BY is_active DESC, created_at DESC',
  ).all<PromoCodeRow>();

  return c.json({
    items: (res.results ?? []).map(rowToPromoDto),
  });
});

promoRoutes.post('/promo-codes', async (c) => {
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }

  const parsed = adminPromoCodeCreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      { error: 'Invalid promo code settings.', issues: parsed.error.flatten().fieldErrors },
      400,
    );
  }

  const d = parsed.data;
  if (d.discountType === 'percent' && d.discountPercent <= 0) {
    return c.json({ error: 'Percentage discount must be greater than 0%.' }, 400);
  }
  if (d.discountType === 'fixed_cents' && d.discountFixedCents <= 0) {
    return c.json({ error: 'Fixed dollar discount must be greater than $0.00.' }, 400);
  }

  let normalizedExpiry: string | null = null;
  if (d.expiresAt && d.expiresAt.trim()) {
    const dt = new Date(d.expiresAt.trim());
    if (Number.isNaN(dt.getTime())) {
      return c.json({ error: 'Expiry date must be a valid date.' }, 400);
    }
    normalizedExpiry = dt.toISOString();
  }

  const now = new Date().toISOString();
  const user = c.get('adminUser')!;

  try {
    const insertRes = await c.env.DB.prepare(
      `INSERT INTO promo_codes (
        code, description, discount_type,
        discount_percent, discount_fixed_cents,
        friends_material_percent, friends_machine_hour_cents, friends_waive_minimum,
        is_active, max_uses, times_used, expires_at,
        created_by_user_id, created_at, updated_at
      ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, ?11, ?12, ?13, ?13)`,
    )
      .bind(
        d.code,
        d.description,
        d.discountType,
        d.discountType === 'percent' ? d.discountPercent : 0,
        d.discountType === 'fixed_cents' ? d.discountFixedCents : 0,
        d.discountType === 'friends_cost' ? d.friendsMaterialPercent : 25,
        d.discountType === 'friends_cost' ? d.friendsMachineHourCents : 0,
        d.discountType === 'friends_cost' ? (d.friendsWaiveMinimum ? 1 : 0) : 1,
        d.isActive ? 1 : 0,
        d.maxUses ?? null,
        normalizedExpiry,
        user.id,
        now,
      )
      .run();

    const id = Number(insertRes.meta.last_row_id);
    const created = await c.env.DB.prepare('SELECT * FROM promo_codes WHERE id = ?1')
      .bind(id)
      .first<PromoCodeRow>();

    await writeAuditLog(c.env.DB, {
      actorType: 'admin',
      actorId: user.id,
      action: 'promo_code_created',
      entityType: 'promo_code',
      entityId: d.code,
      details: { discountType: d.discountType, isActive: d.isActive },
    });

    return c.json({ item: created ? rowToPromoDto(created) : null }, 201);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      return c.json({ error: `Promo code "${d.code}" already exists.` }, 409);
    }
    throw err;
  }
});

promoRoutes.patch('/promo-codes/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ error: 'Invalid promo code ID.' }, 400);
  }

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }

  const parsed = adminPromoCodeUpdateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      { error: 'Invalid promo code update.', issues: parsed.error.flatten().fieldErrors },
      400,
    );
  }

  const existing = await c.env.DB.prepare('SELECT * FROM promo_codes WHERE id = ?1')
    .bind(id)
    .first<PromoCodeRow>();
  if (!existing) {
    return c.json({ error: 'Promo code not found.' }, 404);
  }

  const d = parsed.data;
  const nextType = d.discountType ?? existing.discount_type;
  const nextPct = d.discountPercent ?? Number(existing.discount_percent);
  const nextFixed = d.discountFixedCents ?? Number(existing.discount_fixed_cents);
  const nextFriendsMatPct = d.friendsMaterialPercent ?? Number(existing.friends_material_percent);
  const nextFriendsMachCents = d.friendsMachineHourCents ?? Number(existing.friends_machine_hour_cents);
  const nextFriendsWaive =
    d.friendsWaiveMinimum !== undefined ? d.friendsWaiveMinimum : Boolean(existing.friends_waive_minimum);
  const nextActive = d.isActive !== undefined ? d.isActive : Boolean(existing.is_active);
  const nextMaxUses = d.maxUses !== undefined ? d.maxUses : existing.max_uses;
  const nextDesc = d.description !== undefined ? d.description : existing.description;

  let nextExpiry: string | null = existing.expires_at;
  if (d.expiresAt !== undefined) {
    if (!d.expiresAt || !d.expiresAt.trim()) {
      nextExpiry = null;
    } else {
      const dt = new Date(d.expiresAt.trim());
      if (Number.isNaN(dt.getTime())) {
        return c.json({ error: 'Expiry date must be a valid date.' }, 400);
      }
      nextExpiry = dt.toISOString();
    }
  }

  const now = new Date().toISOString();
  await c.env.DB.prepare(
    `UPDATE promo_codes
     SET description = ?1,
         discount_type = ?2,
         discount_percent = ?3,
         discount_fixed_cents = ?4,
         friends_material_percent = ?5,
         friends_machine_hour_cents = ?6,
         friends_waive_minimum = ?7,
         is_active = ?8,
         max_uses = ?9,
         expires_at = ?10,
         updated_at = ?11
     WHERE id = ?12`,
  )
    .bind(
      nextDesc,
      nextType,
      nextPct,
      nextFixed,
      nextFriendsMatPct,
      nextFriendsMachCents,
      nextFriendsWaive ? 1 : 0,
      nextActive ? 1 : 0,
      nextMaxUses,
      nextExpiry,
      now,
      id,
    )
    .run();

  const updated = await c.env.DB.prepare('SELECT * FROM promo_codes WHERE id = ?1')
    .bind(id)
    .first<PromoCodeRow>();

  const user = c.get('adminUser')!;
  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'promo_code_updated',
    entityType: 'promo_code',
    entityId: existing.code,
    details: { isActive: nextActive, discountType: nextType },
  });

  return c.json({ item: updated ? rowToPromoDto(updated) : null });
});

promoRoutes.delete('/promo-codes/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ error: 'Invalid promo code ID.' }, 400);
  }

  const existing = await c.env.DB.prepare('SELECT * FROM promo_codes WHERE id = ?1')
    .bind(id)
    .first<PromoCodeRow>();
  if (!existing) {
    return c.json({ error: 'Promo code not found.' }, 404);
  }

  await c.env.DB.prepare('DELETE FROM promo_codes WHERE id = ?1').bind(id).run();

  const user = c.get('adminUser')!;
  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'promo_code_deleted',
    entityType: 'promo_code',
    entityId: existing.code,
    details: { timesUsed: existing.times_used },
  });

  return c.json({ ok: true, id });
});
