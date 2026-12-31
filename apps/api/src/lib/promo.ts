import { formatCad, type PromoDiscountType, type PromoRuleSnapshot } from '@cv3dp/core';

export interface PromoCodeRow {
  id: number;
  code: string;
  description: string;
  discount_type: PromoDiscountType;
  discount_percent: number;
  discount_fixed_cents: number;
  friends_material_percent: number;
  friends_machine_hour_cents: number;
  friends_waive_minimum: number;
  is_active: number;
  max_uses: number | null;
  times_used: number;
  expires_at: string | null;
  created_by_user_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface PromoCodeDto {
  id: number;
  code: string;
  description: string;
  discountType: PromoDiscountType;
  discountPercent: number;
  discountFixedCents: number;
  friendsMaterialPercent: number;
  friendsMachineHourCents: number;
  friendsWaiveMinimum: boolean;
  isActive: boolean;
  maxUses: number | null;
  timesUsed: number;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export function normalizePromoCode(raw: string | null | undefined): string {
  return (raw ?? '').trim().toUpperCase();
}

export function rowToPromoDto(row: PromoCodeRow): PromoCodeDto {
  return {
    id: row.id,
    code: row.code,
    description: row.description,
    discountType: row.discount_type,
    discountPercent: Number(row.discount_percent ?? 0),
    discountFixedCents: Number(row.discount_fixed_cents ?? 0),
    friendsMaterialPercent: Number(row.friends_material_percent ?? 25),
    friendsMachineHourCents: Number(row.friends_machine_hour_cents ?? 0),
    friendsWaiveMinimum: Boolean(row.friends_waive_minimum),
    isActive: Boolean(row.is_active),
    maxUses: row.max_uses === null ? null : Number(row.max_uses),
    timesUsed: Number(row.times_used ?? 0),
    expiresAt: row.expires_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function rowToPromoSnapshot(row: PromoCodeRow): PromoRuleSnapshot {
  return {
    code: row.code,
    ...(row.description ? { description: row.description } : {}),
    discountType: row.discount_type,
    discountPercent: Number(row.discount_percent ?? 0),
    discountFixedCents: Number(row.discount_fixed_cents ?? 0),
    friendsMaterialPercent: Number(row.friends_material_percent ?? 25),
    friendsMachineHourCents: Number(row.friends_machine_hour_cents ?? 0),
    friendsWaiveMinimum: Boolean(row.friends_waive_minimum),
  };
}

/**
 * Customer-facing description of a promo code.
 * Never exposes internal studio filament purchase costs or profit margins.
 */
export function formatPromoPublicSummary(row: Pick<
  PromoCodeRow,
  'discount_type' | 'discount_percent' | 'discount_fixed_cents' | 'description'
>): string {
  if (row.discount_type === 'percent') {
    const pct = Number(row.discount_percent ?? 0);
    return `${pct}% off your order`;
  }
  if (row.discount_type === 'fixed_cents') {
    return `${formatCad(Number(row.discount_fixed_cents ?? 0))} off your order`;
  }
  return row.description.trim() || 'Friends & Family special pricing';
}

export type PublicPromoResolution =
  | {
      valid: true;
      row: PromoCodeRow;
      snapshot: PromoRuleSnapshot;
      summary: string;
    }
  | {
      valid: false;
      error: string;
    };

export async function resolvePromoCodeForPublic(
  db: D1Database,
  rawCode: string,
): Promise<PublicPromoResolution> {
  const code = normalizePromoCode(rawCode);
  if (!code) {
    return { valid: false, error: 'Enter a discount code.' };
  }

  const row = await db
    .prepare('SELECT * FROM promo_codes WHERE code = ?1 LIMIT 1')
    .bind(code)
    .first<PromoCodeRow>();

  if (!row || !row.is_active) {
    return { valid: false, error: 'Invalid or expired discount code.' };
  }

  const nowIso = new Date().toISOString();
  if (row.expires_at && row.expires_at <= nowIso) {
    return { valid: false, error: 'Invalid or expired discount code.' };
  }

  if (row.max_uses !== null && row.times_used >= row.max_uses) {
    return { valid: false, error: 'Invalid or expired discount code.' };
  }

  return {
    valid: true,
    row,
    snapshot: rowToPromoSnapshot(row),
    summary: formatPromoPublicSummary(row),
  };
}

export async function resolvePromoCodeForAdmin(
  db: D1Database,
  rawCode: string,
  existingSnapshot: PromoRuleSnapshot | null,
): Promise<PromoRuleSnapshot | null> {
  const code = normalizePromoCode(rawCode);
  if (!code) return null;

  if (existingSnapshot && normalizePromoCode(existingSnapshot.code) === code) {
    return existingSnapshot;
  }

  const row = await db
    .prepare('SELECT * FROM promo_codes WHERE code = ?1 LIMIT 1')
    .bind(code)
    .first<PromoCodeRow>();

  if (!row) return null;
  return rowToPromoSnapshot(row);
}

export async function incrementPromoUsage(db: D1Database, promoId: number): Promise<boolean> {
  const nowIso = new Date().toISOString();
  const res = await db
    .prepare(
      `UPDATE promo_codes
       SET times_used = times_used + 1,
           updated_at = ?1
       WHERE id = ?2
         AND is_active = 1
         AND (max_uses IS NULL OR times_used < max_uses)
         AND (expires_at IS NULL OR expires_at > ?1)`,
    )
    .bind(nowIso, promoId)
    .run();
  return Number(res.meta?.changes ?? 0) > 0;
}
