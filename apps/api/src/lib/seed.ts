import {
  DEFAULT_BUSINESS_SETTINGS,
  DEFAULT_FINANCE_SETTINGS,
  DEFAULT_NOTIFICATION_SETTINGS,
  DEFAULT_NOTIFICATION_TEMPLATES,
  DEFAULT_PRICING_RULES,
  DEFAULT_PRINTERS,
  type BusinessSettings,
  type PricingRules,
} from '@cv3dp/core';
import type { Env } from '../types.ts';
import { hashPassword } from './crypto.ts';

const seededDatabases = new WeakMap<D1Database, Promise<void>>();

export function ensureSeeded(env: Env): Promise<void> {
  const existing = seededDatabases.get(env.DB);
  if (existing) return existing;
  const promise = runSeed(env).catch((err) => {
    seededDatabases.delete(env.DB);
    throw err;
  });
  seededDatabases.set(env.DB, promise);
  return promise;
}

async function runSeed(env: Env): Promise<void> {
  const db = env.DB;
  const now = new Date().toISOString();

  await db
    .prepare(
      `INSERT OR IGNORE INTO business_settings (id, settings_json, updated_at)
       VALUES (1, ?1, ?2)`,
    )
    .bind(JSON.stringify(DEFAULT_BUSINESS_SETTINGS), now)
    .run();

  await db
    .prepare(
      `INSERT OR IGNORE INTO pricing_rule_versions (version_number, rules_json, notes, created_at)
       VALUES (1, ?1, ?2, ?3)`,
    )
    .bind(JSON.stringify(DEFAULT_PRICING_RULES), 'Initial default pricing rules (Stage 1)', now)
    .run();

  for (const p of DEFAULT_PRINTERS) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO printers (
          code, name, manufacturer, model,
          build_volume_single_x, build_volume_single_y, build_volume_single_z,
          build_volume_dual_x, build_volume_dual_y, build_volume_dual_z,
          is_enclosed, max_nozzle_temp_c, max_chamber_temp_c, ams_model,
          supported_materials_json, watts_estimate, purchase_cost_cents,
          useful_hours, residual_value_cents, notes, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22)`,
      )
      .bind(
        p.code,
        p.name,
        p.manufacturer,
        p.model,
        p.buildVolumeSingleX,
        p.buildVolumeSingleY,
        p.buildVolumeSingleZ,
        p.buildVolumeDualX,
        p.buildVolumeDualY,
        p.buildVolumeDualZ,
        p.isEnclosed ? 1 : 0,
        p.maxNozzleTempC,
        p.maxChamberTempC,
        p.amsModel,
        JSON.stringify(p.supportedMaterials),
        p.wattsEstimate,
        p.purchaseCostCents,
        p.usefulHours,
        p.residualValueCents,
        p.notes,
        now,
        now,
      )
      .run();
  }

  // Bootstrap initial admin user strictly from environment secrets if no admin exists yet.
  const bootstrapEmail = env.ADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase();
  const bootstrapPassword = env.ADMIN_BOOTSTRAP_PASSWORD;
  if (bootstrapEmail && bootstrapPassword) {
    const countRow = await db.prepare('SELECT COUNT(*) as cnt FROM admin_users').first<{ cnt: number }>();
    if ((countRow?.cnt ?? 0) === 0) {
      const passwordHash = await hashPassword(bootstrapPassword);
      await db
        .prepare(
          `INSERT OR IGNORE INTO admin_users (email, display_name, password_hash, role, is_active, created_at, updated_at)
           VALUES (?1, ?2, ?3, 'owner', 1, ?4, ?5)`,
        )
        .bind(bootstrapEmail, 'Owner', passwordHash, now, now)
        .run();
    }
  }
}

export async function getBusinessSettings(db: D1Database): Promise<BusinessSettings> {
  const row = await db
    .prepare('SELECT settings_json FROM business_settings WHERE id = 1')
    .first<{ settings_json: string }>();
  if (!row) return DEFAULT_BUSINESS_SETTINGS;
  const parsed = JSON.parse(row.settings_json) as BusinessSettings;
  const existingNotif = parsed.notifications;
  const existingTemplates = new Map(
    (existingNotif?.templates ?? []).map((t) => [t.eventType, t]),
  );
  const mergedTemplates = DEFAULT_NOTIFICATION_TEMPLATES.map(
    (def) => existingTemplates.get(def.eventType) ?? def,
  );
  return {
    ...DEFAULT_BUSINESS_SETTINGS,
    ...parsed,
    notifications: {
      ...DEFAULT_NOTIFICATION_SETTINGS,
      ...(existingNotif ?? {}),
      templates: mergedTemplates,
    },
    finance: {
      ...DEFAULT_FINANCE_SETTINGS,
      ...(parsed.finance ?? {}),
    },
  };
}

export interface ActivePricingVersion {
  id: number;
  versionNumber: number;
  rules: PricingRules;
  notes: string;
  createdAt: string;
}

export async function getActivePricingVersion(db: D1Database): Promise<ActivePricingVersion> {
  const row = await db
    .prepare(
      `SELECT id, version_number, rules_json, notes, created_at
       FROM pricing_rule_versions
       ORDER BY version_number DESC
       LIMIT 1`,
    )
    .first<{
      id: number;
      version_number: number;
      rules_json: string;
      notes: string;
      created_at: string;
    }>();

  if (!row) {
    throw new Error('No pricing rule version found in database.');
  }

  return {
    id: row.id,
    versionNumber: row.version_number,
    rules: JSON.parse(row.rules_json) as PricingRules,
    notes: row.notes,
    createdAt: row.created_at,
  };
}

export async function writeAuditLog(
  db: D1Database,
  entry: {
    actorType: 'admin' | 'public' | 'system';
    actorId?: number | null;
    action: string;
    entityType: string;
    entityId?: string;
    details?: Record<string, unknown>;
    ipHash?: string;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO audit_logs (actor_type, actor_id, action, entity_type, entity_id, details_json, ip_hash, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
    )
    .bind(
      entry.actorType,
      entry.actorId ?? null,
      entry.action,
      entry.entityType,
      entry.entityId ?? '',
      JSON.stringify(entry.details ?? {}),
      entry.ipHash ?? '',
      new Date().toISOString(),
    )
    .run();
}
