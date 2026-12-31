import {
  MEASUREMENT_RELIABILITY,
  adminPrinterUpdateSchema,
  adminSimulateSyncSchema,
  bambuSyncErrorSchema,
  bambuSyncPushSchema,
  bridgeTokenCreateSchema,
  classifyPrinterSyncHealth,
  linkSlotSpoolSchema,
  manualPrintJobCreateSchema,
  parseRawBambuMqttReport,
  reconcilePrintJobSchema,
  shouldAcceptMeasurement,
  type NormalizedBambuReport,
  type NormalizedTray,
  type SpoolLocation,
} from '@cv3dp/core';
import { Hono } from 'hono';
import type { Env, HonoEnv } from '../types.ts';
import { generateRandomToken, sha256Hex } from '../lib/crypto.ts';
import { notifyAdminEvent } from '../lib/notifications.ts';
import { checkRateLimit } from '../lib/rate-limit.ts';
import { ensureSeeded, getBusinessSettings, writeAuditLog } from '../lib/seed.ts';

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function hexToRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9A-Fa-f]{6}$/.test(clean)) return null;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function rgbDistance(a: [number, number, number], b: [number, number, number]): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

interface PrinterDbRow {
  id: number;
  code: string;
  name: string;
  ams_model: string | null;
  operating_hours: number;
  last_sync_at: string | null;
  last_sync_status: string;
  failed_print_count: number;
  total_wasted_grams: number;
}

export interface SyncProcessResult {
  ok: true;
  printerCode: string;
  isSimulated: boolean;
  ignoredStale?: boolean;
  deduplicated?: boolean;
  reason?: string;
  spoolsMatched: number;
  spoolsCreated: number;
  spoolsUpdated: number;
  spoolsRemoved: number;
  spoolsPreservedHigherReliability: number;
  unopenedArchived: number;
  unmatchedSlots: Array<{ location: SpoolLocation; slotIndex: number | null; materialCode: string; colourHex: string }>;
  jobEvent: string | null;
  warnings: string[];
}

export interface EnrichedTrayView extends NormalizedTray {
  linkedSpoolId: number | null;
  linkedSpoolCode: string | null;
  linkedRemainingG: number | null;
  linkedReservedG: number | null;
  linkedMeasurementSource: string | null;
  linkedMeasurementReliability: number | null;
  measurementDecision: 'empty' | 'updated' | 'created' | 'preserved_higher_reliability' | 'linked_no_weight' | 'unmatched';
}

const UNOPENED_MATCH_MIN_REMAIN_PERCENT = 90;
const AWAITING_FIRST_AMS_REMAIN_PHRASE = 'awaiting first AMS % reading';

const SPECIALTY_SUB_BRAND_KEYWORDS = [
  'aero',
  'lite',
  'tough+',
  'tough',
  'palette',
  'pure',
  'sparkle',
  'galaxy',
  'metal',
  'marble',
  'glow',
  'translucent',
  'abs-gf',
  'asa-cf',
  'pet-cf',
  'paht-cf',
  'pa6-gf',
  'pps-cf',
  'for ams',
  '95a',
  '90a',
  '85a',
  '75a',
  'clear',
] as const;

function hasWord(haystack: string, word: string): boolean {
  return new RegExp(`(^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(haystack);
}

/**
 * Scores how well a catalogue product matches a Bambu RFID tray's `subBrands`
 * (e.g. "PLA Basic", "PLA Silk+", "PETG Basic", "PETG HF", "ABS").
 * Prevents plain filaments (#000000 / #FFFFFF) from matching specialty variants
 * like "Aero Black", "Aero White", "Support for ABS", or "Silk White" vs "Silk+ White".
 */
function subBrandMatchScore(subBrands: string, productName: string, colourName: string): number {
  const sub = subBrands.toLowerCase().trim();
  const combined = `${productName} ${colourName}`.toLowerCase();
  let score = 0;

  // Support filaments should never match non-support trays (e.g. ABS White vs Support for ABS).
  const subIsSupport = sub.includes('support');
  const prodIsSupport = combined.includes('support');
  if (prodIsSupport && !subIsSupport) {
    score -= 120;
  } else if (prodIsSupport && subIsSupport) {
    score += 100;
  }

  // Distinguish Silk+ vs older Silk.
  const subIsSilkPlus = sub.includes('silk+');
  const prodIsSilkPlus = combined.includes('silk+');
  if (subIsSilkPlus && prodIsSilkPlus) score += 100;
  else if (subIsSilkPlus !== prodIsSilkPlus && (sub.includes('silk') || combined.includes('silk'))) score -= 80;

  // Distinguish HF (e.g. PETG HF vs PETG Basic, TPU 95A HF vs TPU).
  const subIsHf = hasWord(sub, 'hf');
  const prodIsHf = hasWord(combined, 'hf');
  if (subIsHf && prodIsHf) score += 90;
  else if (subIsHf !== prodIsHf && sub.length > 0) score -= 70;

  // Distinguish Matte (e.g. PETG Matte vs PETG Basic, PLA Matte).
  const subIsMatte = hasWord(sub, 'matte');
  const prodIsMatte = hasWord(combined, 'matte');
  if (subIsMatte && prodIsMatte) score += 90;
  else if (subIsMatte !== prodIsMatte && sub.length > 0) score -= 70;

  // Distinguish flame-retardant PC FR vs standard PC.
  const subIsFr = hasWord(sub, 'fr');
  const prodIsFr = hasWord(combined, 'fr');
  if (subIsFr && prodIsFr) score += 90;
  else if (subIsFr !== prodIsFr && sub.length > 0) score -= 70;

  // Specialty prefixes/lines: reward when both match, penalize when tray is standard/basic.
  for (const kw of SPECIALTY_SUB_BRAND_KEYWORDS) {
    const subHas = sub.includes(kw);
    const prodHas = combined.includes(kw);
    if (subHas && prodHas) {
      score += 90;
    } else if (!subHas && prodHas) {
      score -= 60;
    }
  }

  return score;
}

async function generateNextSpoolCode(db: D1Database): Promise<string> {
  const row = await db.prepare('SELECT COALESCE(MAX(id), 0) as max_id FROM spools').first<{ max_id: number }>();
  const next = (row?.max_id ?? 0) + 1;
  return `SP-${String(next).padStart(4, '0')}`;
}

async function archiveMatchingUnopenedSpool(params: {
  db: D1Database;
  productId: number;
  newSpoolId: number;
  newSpoolCode: string;
  printerCode: string;
  isSimulated: boolean;
  actor: { actorType: 'bridge' | 'admin'; actorId?: number | null };
  nowIso: string;
}): Promise<{ archivedSpoolCode: string; migratedReservedG: number } | null> {
  const { db, productId, newSpoolId, newSpoolCode, printerCode, isSimulated, actor, nowIso } = params;

  // FIFO: claim the oldest active, untagged unopened box matching the exact filament product.
  const unopened = await db
    .prepare(
      `SELECT id, spool_code, remaining_g, reserved_g, purchase_date,
              purchase_cost_cad_cents, retail_replacement_cad_cents, notes
       FROM spools
       WHERE product_id = ?1
         AND location = 'unopened_stock'
         AND status = 'active'
         AND rfid_uid IS NULL
         AND id != ?2
       ORDER BY id ASC
       LIMIT 1`,
    )
    .bind(productId, newSpoolId)
    .first<{
      id: number;
      spool_code: string;
      remaining_g: number;
      reserved_g: number;
      purchase_date: string | null;
      purchase_cost_cad_cents: number | null;
      retail_replacement_cad_cents: number | null;
      notes: string | null;
    }>();

  if (!unopened) return null;

  const prevRemainingG = round1(Number(unopened.remaining_g));
  const migratedReservedG = round1(Math.max(0, Number(unopened.reserved_g)));
  const simPrefix = isSimulated ? '[Simulated] ' : '';
  const archiveNoteLine = `${simPrefix}Auto-archived ${nowIso.slice(0, 10)}: opened and detected via ${printerCode} RFID as ${newSpoolCode}.`;
  const archivedNotes = unopened.notes ? `${unopened.notes}\n${archiveNoteLine}` : archiveNoteLine;
  const openedNoteSuffix = ` Opened from unopened box ${unopened.spool_code}.`;

  await db.batch([
    db
      .prepare(
        `UPDATE spools
         SET status = 'archived', remaining_g = 0, reserved_g = 0, notes = ?1, updated_at = ?2
         WHERE id = ?3 AND status = 'active' AND location = 'unopened_stock' AND rfid_uid IS NULL`,
      )
      .bind(archivedNotes, nowIso, unopened.id),
    db
      .prepare(
        `INSERT INTO spool_adjustments (
           spool_id, previous_g, new_g, delta_g, method, reason, is_personal_print,
           actor_type, actor_id, created_at
         ) VALUES (?1, ?2, 0, ?3, 'ams_sync', ?4, 0, ?5, ?6, ?7)`,
      )
      .bind(
        unopened.id,
        prevRemainingG,
        round1(-prevRemainingG),
        `${simPrefix}Auto-archived unopened box: opened and matched new ${printerCode} RFID spool ${newSpoolCode}.`,
        actor.actorType === 'admin' ? 'admin' : 'sync',
        actor.actorId ?? null,
        nowIso,
      ),
    db
      .prepare(
        `UPDATE spool_reservations
         SET spool_id = ?1
         WHERE spool_id = ?2 AND status = 'active'`,
      )
      .bind(newSpoolId, unopened.id),
    db
      .prepare(
        `UPDATE spools
         SET reserved_g = reserved_g + ?1,
             purchase_date = COALESCE(purchase_date, ?2),
             purchase_cost_cad_cents = COALESCE(purchase_cost_cad_cents, ?3),
             retail_replacement_cad_cents = COALESCE(retail_replacement_cad_cents, ?4),
             notes = notes || ?5,
             updated_at = ?6
         WHERE id = ?7`,
      )
      .bind(
        migratedReservedG,
        unopened.purchase_date,
        unopened.purchase_cost_cad_cents,
        unopened.retail_replacement_cad_cents,
        openedNoteSuffix,
        nowIso,
        newSpoolId,
      ),
    db
      .prepare(
        `INSERT INTO audit_logs (actor_type, actor_id, action, entity_type, entity_id, details_json, ip_hash, created_at)
         VALUES (?1, ?2, 'unopened_spool_auto_archived', 'spool', ?3, ?4, '', ?5)`,
      )
      .bind(
        actor.actorType === 'admin' ? 'admin' : 'sync',
        actor.actorId ?? null,
        unopened.spool_code,
        JSON.stringify({
          archivedSpoolCode: unopened.spool_code,
          newSpoolCode,
          productId,
          printerCode,
          migratedReservedG,
          isSimulated,
        }),
        nowIso,
      ),
  ]);

  return { archivedSpoolCode: unopened.spool_code, migratedReservedG };
}

async function findOrCreateProductForRfidTray(
  db: D1Database,
  tray: NormalizedTray,
  nowIso: string,
): Promise<{ id: number; nominalWeightG: number; emptySpoolWeightG: number }> {
  const candidates = await db
    .prepare(
      `SELECT id, product_name, colour_name, swatch_hex, swatch_hexes_json, nominal_weight_g, empty_spool_weight_g
       FROM filament_products
       WHERE is_active = 1 AND manufacturer = 'Bambu Lab' AND material_code = ?1`,
    )
    .bind(tray.materialCode)
    .all<{
      id: number;
      product_name: string;
      colour_name: string;
      swatch_hex: string;
      swatch_hexes_json: string;
      nominal_weight_g: number;
      empty_spool_weight_g: number;
    }>();

  const rows = candidates.results ?? [];

  const parseRowHexes = (r: (typeof rows)[number]): string[] => {
    const out: string[] = [];
    if (r.swatch_hex) out.push(r.swatch_hex);
    if (r.swatch_hexes_json) {
      try {
        const arr = JSON.parse(r.swatch_hexes_json) as unknown;
        if (Array.isArray(arr)) {
          for (const item of arr) {
            if (typeof item === 'string' && item && !out.includes(item)) out.push(item);
          }
        }
      } catch {
        // ignore malformed json
      }
    }
    return out;
  };

  // 1. Multi-colour RFID spool (e.g., Silk Midnight Blaze with tray.cols = ["#0047BB", "#7D1B49"])
  const trayHexes = (tray.colourHexes ?? []).filter(Boolean);
  if (trayHexes.length >= 2 && rows.length > 0) {
    const trayRgbs = trayHexes.map((h) => hexToRgb(h)).filter((c): c is [number, number, number] => c !== null);
    if (trayRgbs.length >= 2) {
      let bestMulti: (typeof rows)[number] | null = null;
      let bestMultiScore = Infinity;
      for (const r of rows) {
        const rowHexes = parseRowHexes(r);
        if (rowHexes.length < 2) continue;
        const rowRgbs = rowHexes.map((h) => hexToRgb(h)).filter((c): c is [number, number, number] => c !== null);
        if (rowRgbs.length < 2) continue;
        // Order-independent average nearest-neighbour RGB distance across all tray colours
        let totalDist = 0;
        let maxSingleDist = 0;
        for (const tRgb of trayRgbs) {
          let minD = Infinity;
          for (const rRgb of rowRgbs) {
            const d = rgbDistance(tRgb, rRgb);
            if (d < minD) minD = d;
          }
          totalDist += minD;
          if (minD > maxSingleDist) maxSingleDist = minD;
        }
        if (maxSingleDist > 60) continue;
        const avgDist = totalDist / trayRgbs.length;
        const countPenalty = Math.abs(rowRgbs.length - trayRgbs.length) * 20;
        const brandScore = subBrandMatchScore(tray.subBrands || '', r.product_name || '', r.colour_name || '');
        const combined = avgDist + countPenalty - brandScore;
        if (combined < bestMultiScore) {
          bestMultiScore = combined;
          bestMulti = r;
        }
      }
      if (bestMulti) {
        return {
          id: bestMulti.id,
          nominalWeightG: Number(bestMulti.nominal_weight_g) || 1000,
          emptySpoolWeightG: Number(bestMulti.empty_spool_weight_g) || 250,
        };
      }
    }
  }

  // 2. Single-colour match (also checks swatch_hexes_json with a mild penalty if single-colour fails)
  const trayRgb = tray.colourHex ? hexToRgb(tray.colourHex) : null;
  if (trayRgb && rows.length > 0) {
    let best: (typeof rows)[number] | null = null;
    let bestCombined = Infinity;
    for (const r of rows) {
      const rowHexes = parseRowHexes(r);
      if (rowHexes.length === 0) continue;
      let minD = Infinity;
      for (const h of rowHexes) {
        const rgb = hexToRgb(h);
        if (!rgb) continue;
        const d = rgbDistance(trayRgb, rgb);
        if (d < minD) minD = d;
      }
      if (minD > 55) continue;
      const multiPenalty = rowHexes.length > 1 ? 30 : 0;
      const brandScore = subBrandMatchScore(tray.subBrands || '', r.product_name || '', r.colour_name || '');
      const combined = minD + multiPenalty - brandScore;
      if (combined < bestCombined) {
        bestCombined = combined;
        best = r;
      }
    }
    if (best) {
      return {
        id: best.id,
        nominalWeightG: Number(best.nominal_weight_g) || 1000,
        emptySpoolWeightG: Number(best.empty_spool_weight_g) || 250,
      };
    }
  }

  if (rows.length > 0) {
    const first = rows[0]!;
    return {
      id: first.id,
      nominalWeightG: Number(first.nominal_weight_g) || 1000,
      emptySpoolWeightG: Number(first.empty_spool_weight_g) || 250,
    };
  }

  // Fallback: create unpriced catalogue record flagged with external_source='bambu_rfid' (never invent retail prices!)
  const colourLabel = tray.colourHex ? `RFID ${tray.colourHex}` : `RFID ${tray.trayType || 'Filament'}`;
  const productName = tray.subBrands || `Bambu ${tray.trayType || tray.materialCode}`;
  const res = await db
    .prepare(
      `INSERT INTO filament_products (
         external_source, manufacturer, material_code, material_type, product_name,
         colour_name, colour_code, sku, swatch_hex, swatch_hexes_json,
         nominal_weight_g, empty_spool_weight_g, retail_price_cad_cents,
         format, characteristics, printer_compatibility_json, ams_compatible,
         special_orderable, is_active, created_at, updated_at
       ) VALUES (
         'bambu_rfid', 'Bambu Lab', ?1, ?2, ?3,
         ?4, '', '', ?5, ?6,
         ?7, 250, NULL,
         'spool', 'Auto-created from Bambu AMS RFID tag (verify price & name).', '["X2D","A1_MINI"]', 1,
         1, 1, ?8, ?8
       )`,
    )
    .bind(
      tray.materialCode,
      tray.trayType || tray.materialCode,
      productName,
      colourLabel,
      tray.colourHex,
      JSON.stringify(tray.colourHex ? [tray.colourHex] : []),
      tray.nominalWeightG ?? 1000,
      nowIso,
    )
    .run();

  return {
    id: Number(res.meta.last_row_id),
    nominalWeightG: tray.nominalWeightG ?? 1000,
    emptySpoolWeightG: 250,
  };
}

export async function processBambuTelemetrySync(
  env: Env,
  printer: PrinterDbRow,
  report: NormalizedBambuReport,
  actor: { actorType: 'bridge' | 'admin'; actorId?: number | null },
): Promise<SyncProcessResult> {
  const db = env.DB;
  const nowIso = new Date().toISOString();
  const warnings: string[] = [];

  // 1. Stale timestamp safeguard
  if (printer.last_sync_at) {
    const existingMs = Date.parse(printer.last_sync_at);
    const incomingMs = Date.parse(report.reportedAt);
    if (Number.isFinite(existingMs) && Number.isFinite(incomingMs) && incomingMs < existingMs) {
      return {
        ok: true,
        printerCode: printer.code,
        isSimulated: report.isSimulated,
        ignoredStale: true,
        reason: `Ignored stale telemetry (${report.reportedAt}) older than last sync (${printer.last_sync_at}).`,
        spoolsMatched: 0,
        spoolsCreated: 0,
        spoolsUpdated: 0,
        spoolsRemoved: 0,
        spoolsPreservedHigherReliability: 0,
        unopenedArchived: 0,
        unmatchedSlots: [],
        jobEvent: null,
        warnings: ['Stale reading ignored to protect newer printer/spool state.'],
      };
    }
  }

  // 2. Duplicate suppression (same state + trays within 60s)
  const eventHash = await sha256Hex(
    JSON.stringify({
      gcodeState: report.gcodeState,
      progressPercent: report.progressPercent,
      activeJobKey: report.activeJob?.externalJobKey ?? null,
      trays: report.trays.map((t) => ({
        l: t.location,
        s: t.slotIndex,
        e: t.isEmpty,
        u: t.rfidUid,
        m: t.materialCode,
        r: t.remainPercent,
      })),
    }),
  );

  const latestSnap = await db
    .prepare(
      `SELECT event_hash, created_at FROM printer_telemetry_snapshots
       WHERE printer_id = ?1 ORDER BY id DESC LIMIT 1`,
    )
    .bind(printer.id)
    .first<{ event_hash: string; created_at: string }>();

  if (!report.isSimulated && latestSnap && latestSnap.event_hash === eventHash) {
    const ageMs = Date.now() - Date.parse(latestSnap.created_at);
    if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 60_000) {
      await db
        .prepare(
          `UPDATE printers SET last_sync_at = ?1, last_sync_status = 'ok', last_sync_error = '', updated_at = ?2 WHERE id = ?3`,
        )
        .bind(report.reportedAt, nowIso, printer.id)
        .run();
      return {
        ok: true,
        printerCode: printer.code,
        isSimulated: report.isSimulated,
        deduplicated: true,
        spoolsMatched: 0,
        spoolsCreated: 0,
        spoolsUpdated: 0,
        spoolsRemoved: 0,
        spoolsPreservedHigherReliability: 0,
        unopenedArchived: 0,
        unmatchedSlots: [],
        jobEvent: null,
        warnings: [],
      };
    }
  }

  // 3. Process loaded trays (RFID match/create + reliability-ranked weight guard + untagged safety)
  let spoolsMatched = 0;
  let spoolsCreated = 0;
  let spoolsUpdated = 0;
  let spoolsPreservedHigherReliability = 0;
  let unopenedArchived = 0;
  const unmatchedSlots: SyncProcessResult['unmatchedSlots'] = [];
  const presentSpoolIds = new Set<number>();
  const enrichedTrays: EnrichedTrayView[] = [];

  for (const tray of report.trays) {
    if (tray.isEmpty) {
      enrichedTrays.push({
        ...tray,
        linkedSpoolId: null,
        linkedSpoolCode: null,
        linkedRemainingG: null,
        linkedReservedG: null,
        linkedMeasurementSource: null,
        linkedMeasurementReliability: null,
        measurementDecision: 'empty',
      });
      continue;
    }

    if (tray.rfidUid) {
      const existing = await db
        .prepare(
          `SELECT id, spool_code, product_id, remaining_g, reserved_g, measurement_source, measurement_reliability, last_measured_at
           FROM spools WHERE rfid_uid = ?1`,
        )
        .bind(tray.rfidUid)
        .first<{
          id: number;
          spool_code: string;
          product_id: number;
          remaining_g: number;
          reserved_g: number;
          measurement_source: string;
          measurement_reliability: number;
          last_measured_at: string;
        }>();

      if (existing) {
        spoolsMatched += 1;
        presentSpoolIds.add(existing.id);

        let nextRemainingG = Number(existing.remaining_g);
        let nextReservedG = round1(Number(existing.reserved_g));
        let decision: EnrichedTrayView['measurementDecision'] = 'linked_no_weight';
        let nextSource = existing.measurement_source;
        let nextReliability = Number(existing.measurement_reliability);

        if (tray.estimatedGrams !== null) {
          // Check whether this RFID spool was just created awaiting its first AMS remaining % reading.
          let awaitingFirstRemain = false;
          if (tray.remainPercent !== null) {
            const adjStats = await db
              .prepare(
                `SELECT COUNT(*) AS cnt, MAX(reason) AS only_reason
                 FROM spool_adjustments WHERE spool_id = ?1`,
              )
              .bind(existing.id)
              .first<{ cnt: number; only_reason: string | null }>();
            awaitingFirstRemain =
              Number(adjStats?.cnt ?? 0) === 1 &&
              typeof adjStats?.only_reason === 'string' &&
              adjStats.only_reason.includes(AWAITING_FIRST_AMS_REMAIN_PHRASE);
          }

          const check = shouldAcceptMeasurement({
            existingSource: existing.measurement_source,
            existingReliability: Number(existing.measurement_reliability),
            existingMeasuredAt: existing.last_measured_at,
            incomingSource: 'ams_sync',
            incomingReliability: MEASUREMENT_RELIABILITY.ams_sync,
            incomingMeasuredAt: report.reportedAt,
          });
          if (check.accept) {
            if (Math.abs(tray.estimatedGrams - nextRemainingG) >= 1) {
              const prevG = nextRemainingG;
              nextRemainingG = round1(Math.max(0, tray.estimatedGrams));
              await db.batch([
                db
                  .prepare(
                    `UPDATE spools SET location = ?1, printer_id = ?2, ams_slot = ?3, status = 'active',
                       remaining_g = ?4, last_measured_at = ?5, measurement_source = 'ams_sync',
                       measurement_reliability = ?6, updated_at = ?7
                     WHERE id = ?8`,
                  )
                  .bind(
                    tray.location,
                    printer.id,
                    tray.slotIndex,
                    nextRemainingG,
                    report.reportedAt,
                    MEASUREMENT_RELIABILITY.ams_sync,
                    nowIso,
                    existing.id,
                  ),
                db
                  .prepare(
                    `INSERT INTO spool_adjustments (
                       spool_id, previous_g, new_g, delta_g, method, reason, is_personal_print,
                       actor_type, actor_id, created_at
                     ) VALUES (?1, ?2, ?3, ?4, 'ams_sync', ?5, 0, ?6, ?7, ?8)`,
                  )
                  .bind(
                    existing.id,
                    prevG,
                    nextRemainingG,
                    round1(nextRemainingG - prevG),
                    `${report.isSimulated ? '[Simulated] ' : ''}AMS sync from ${printer.code}${tray.slotIndex ? ` slot ${tray.slotIndex}` : ''} (${tray.remainPercent}%)`,
                    actor.actorType === 'admin' ? 'admin' : 'sync',
                    actor.actorId ?? null,
                    nowIso,
                  ),
              ]);
              spoolsUpdated += 1;
              decision = 'updated';
              nextSource = 'ams_sync';
              nextReliability = MEASUREMENT_RELIABILITY.ams_sync;
            } else if (awaitingFirstRemain) {
              await db.batch([
                db
                  .prepare(
                    `UPDATE spools SET location = ?1, printer_id = ?2, ams_slot = ?3, status = 'active',
                       last_measured_at = ?4, updated_at = ?5
                     WHERE id = ?6`,
                  )
                  .bind(tray.location, printer.id, tray.slotIndex, report.reportedAt, nowIso, existing.id),
                db
                  .prepare(
                    `INSERT INTO spool_adjustments (
                       spool_id, previous_g, new_g, delta_g, method, reason, is_personal_print,
                       actor_type, actor_id, created_at
                     ) VALUES (?1, ?2, ?2, 0, 'ams_sync', ?3, 0, ?4, ?5, ?6)`,
                  )
                  .bind(
                    existing.id,
                    nextRemainingG,
                    `${report.isSimulated ? '[Simulated] ' : ''}First AMS remaining % confirmed from ${printer.code}${tray.slotIndex ? ` slot ${tray.slotIndex}` : ''} (${tray.remainPercent}%)`,
                    actor.actorType === 'admin' ? 'admin' : 'sync',
                    actor.actorId ?? null,
                    nowIso,
                  ),
              ]);
              decision = 'linked_no_weight';
            } else {
              await db
                .prepare(
                  `UPDATE spools SET location = ?1, printer_id = ?2, ams_slot = ?3, status = 'active', updated_at = ?4 WHERE id = ?5`,
                )
                .bind(tray.location, printer.id, tray.slotIndex, nowIso, existing.id)
                .run();
              decision = 'linked_no_weight';
            }

            if (awaitingFirstRemain && tray.remainPercent !== null && tray.remainPercent >= UNOPENED_MATCH_MIN_REMAIN_PERCENT) {
              const archived = await archiveMatchingUnopenedSpool({
                db,
                productId: Number(existing.product_id),
                newSpoolId: existing.id,
                newSpoolCode: existing.spool_code,
                printerCode: printer.code,
                isSimulated: report.isSimulated,
                actor,
                nowIso,
              });
              if (archived) {
                unopenedArchived += 1;
                nextReservedG = round1(nextReservedG + archived.migratedReservedG);
                warnings.push(
                  `Auto-archived unopened box ${archived.archivedSpoolCode} after matching newly opened RFID spool ${existing.spool_code}.`,
                );
              }
            }
          } else {
            // Preserve newer or higher-reliability scale/manual weight! Always preserve reserved_g.
            await db
              .prepare(
                `UPDATE spools SET location = ?1, printer_id = ?2, ams_slot = ?3, status = 'active', updated_at = ?4 WHERE id = ?5`,
              )
              .bind(tray.location, printer.id, tray.slotIndex, nowIso, existing.id)
              .run();
            spoolsPreservedHigherReliability += 1;
            decision = 'preserved_higher_reliability';
            warnings.push(
              `Preserved ${existing.measurement_source} weight (${round1(nextRemainingG)} g) on ${existing.spool_code} over AMS estimate (${tray.estimatedGrams} g).`,
            );
          }
        } else {
          await db
            .prepare(
              `UPDATE spools SET location = ?1, printer_id = ?2, ams_slot = ?3, status = 'active', updated_at = ?4 WHERE id = ?5`,
            )
            .bind(tray.location, printer.id, tray.slotIndex, nowIso, existing.id)
            .run();
        }

        enrichedTrays.push({
          ...tray,
          linkedSpoolId: existing.id,
          linkedSpoolCode: existing.spool_code,
          linkedRemainingG: round1(nextRemainingG),
          linkedReservedG: nextReservedG,
          linkedMeasurementSource: nextSource,
          linkedMeasurementReliability: nextReliability,
          measurementDecision: decision,
        });
      } else {
        // New RFID spool inserted: match or create catalogue product, then auto-create spool record.
        const prod = await findOrCreateProductForRfidTray(db, tray, nowIso);
        const spoolCode = await generateNextSpoolCode(db);
        const initOriginalG = tray.nominalWeightG ?? prod.nominalWeightG;
        const initRemainingG = tray.estimatedGrams !== null ? round1(tray.estimatedGrams) : initOriginalG;
        const awaitingRemainSuffix = tray.remainPercent === null ? ` (${AWAITING_FIRST_AMS_REMAIN_PHRASE})` : '';

        const ins = await db
          .prepare(
            `INSERT INTO spools (
               spool_code, product_id, rfid_uid, original_weight_g, remaining_g, reserved_g,
               empty_spool_weight_g, location, printer_id, ams_slot, status,
               last_measured_at, measurement_source, measurement_reliability, notes, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7, ?8, ?9, 'active', ?10, 'ams_sync', ?11, ?12, ?13, ?13)`,
          )
          .bind(
            spoolCode,
            prod.id,
            tray.rfidUid,
            initOriginalG,
            initRemainingG,
            prod.emptySpoolWeightG,
            tray.location,
            printer.id,
            tray.slotIndex,
            report.reportedAt,
            MEASUREMENT_RELIABILITY.ams_sync,
            `${report.isSimulated ? '[Simulated] ' : ''}Auto-detected via ${printer.code} RFID tag.`,
            nowIso,
          )
          .run();
        const newSpoolId = Number(ins.meta.last_row_id);
        await db
          .prepare(
            `INSERT INTO spool_adjustments (
               spool_id, previous_g, new_g, delta_g, method, reason, is_personal_print,
               actor_type, actor_id, created_at
             ) VALUES (?1, 0, ?2, ?2, 'initial_entry', ?3, 0, ?4, ?5, ?6)`,
          )
          .bind(
            newSpoolId,
            initRemainingG,
            `${report.isSimulated ? '[Simulated] ' : ''}Auto-created from RFID ${tray.rfidUid} on ${printer.code}${awaitingRemainSuffix}.`,
            actor.actorType === 'admin' ? 'admin' : 'sync',
            actor.actorId ?? null,
            nowIso,
          )
          .run();
        spoolsCreated += 1;
        presentSpoolIds.add(newSpoolId);

        let linkedReservedG = 0;
        if (tray.remainPercent !== null && tray.remainPercent >= UNOPENED_MATCH_MIN_REMAIN_PERCENT) {
          const archived = await archiveMatchingUnopenedSpool({
            db,
            productId: prod.id,
            newSpoolId,
            newSpoolCode: spoolCode,
            printerCode: printer.code,
            isSimulated: report.isSimulated,
            actor,
            nowIso,
          });
          if (archived) {
            unopenedArchived += 1;
            linkedReservedG = archived.migratedReservedG;
            warnings.push(
              `Auto-archived unopened box ${archived.archivedSpoolCode} after matching newly opened RFID spool ${spoolCode}.`,
            );
          }
        }

        enrichedTrays.push({
          ...tray,
          linkedSpoolId: newSpoolId,
          linkedSpoolCode: spoolCode,
          linkedRemainingG: initRemainingG,
          linkedReservedG,
          linkedMeasurementSource: 'ams_sync',
          linkedMeasurementReliability: MEASUREMENT_RELIABILITY.ams_sync,
          measurementDecision: 'created',
        });
      }
    } else {
      // Untagged / third-party spool: check if already explicitly linked to this (printer_id, location, slotIndex)
      const slotRow =
        tray.slotIndex !== null
          ? await db
              .prepare(
                `SELECT id, spool_code, remaining_g, reserved_g, measurement_source, measurement_reliability
                 FROM spools
                 WHERE printer_id = ?1 AND location = ?2 AND ams_slot = ?3 AND status = 'active'
                 LIMIT 1`,
              )
              .bind(printer.id, tray.location, tray.slotIndex)
              .first<{
                id: number;
                spool_code: string;
                remaining_g: number;
                reserved_g: number;
                measurement_source: string;
                measurement_reliability: number;
              }>()
          : await db
              .prepare(
                `SELECT id, spool_code, remaining_g, reserved_g, measurement_source, measurement_reliability
                 FROM spools
                 WHERE printer_id = ?1 AND location = ?2 AND status = 'active'
                 LIMIT 1`,
              )
              .bind(printer.id, tray.location)
              .first<{
                id: number;
                spool_code: string;
                remaining_g: number;
                reserved_g: number;
                measurement_source: string;
                measurement_reliability: number;
              }>();

      if (slotRow) {
        spoolsMatched += 1;
        presentSpoolIds.add(slotRow.id);
        enrichedTrays.push({
          ...tray,
          linkedSpoolId: slotRow.id,
          linkedSpoolCode: slotRow.spool_code,
          linkedRemainingG: round1(Number(slotRow.remaining_g)),
          linkedReservedG: round1(Number(slotRow.reserved_g)),
          linkedMeasurementSource: slotRow.measurement_source,
          linkedMeasurementReliability: Number(slotRow.measurement_reliability),
          measurementDecision: 'linked_no_weight',
        });
      } else {
        unmatchedSlots.push({
          location: tray.location,
          slotIndex: tray.slotIndex,
          materialCode: tray.materialCode,
          colourHex: tray.colourHex,
        });
        enrichedTrays.push({
          ...tray,
          linkedSpoolId: null,
          linkedSpoolCode: null,
          linkedRemainingG: null,
          linkedReservedG: null,
          linkedMeasurementSource: null,
          linkedMeasurementReliability: null,
          measurementDecision: 'unmatched',
        });
      }
    }
  }

  // 4. Spool removal safeguard: NEVER delete or touch remaining_g / reserved_g!
  const assignedRes = await db
    .prepare(
      `SELECT id, spool_code, remaining_g, reserved_g, location, ams_slot
       FROM spools
       WHERE printer_id = ?1 AND status = 'active'
         AND location IN ('x2d_ams', 'a1_mini_ams', 'external_spool_holder')`,
    )
    .bind(printer.id)
    .all<{
      id: number;
      spool_code: string;
      remaining_g: number;
      reserved_g: number;
      location: string;
      ams_slot: number | null;
    }>();

  let spoolsRemoved = 0;
  for (const s of assignedRes.results ?? []) {
    if (presentSpoolIds.has(s.id)) continue;
    spoolsRemoved += 1;
    await db
      .prepare(
        `UPDATE spools SET location = 'storage_shelf', printer_id = NULL, ams_slot = NULL, updated_at = ?1 WHERE id = ?2`,
      )
      .bind(nowIso, s.id)
      .run();
    await writeAuditLog(db, {
      actorType: actor.actorType === 'admin' ? 'admin' : 'system',
      actorId: actor.actorId ?? null,
      action: 'spool_removed_from_ams',
      entityType: 'spool',
      entityId: s.spool_code,
      details: {
        printerCode: printer.code,
        previousLocation: s.location,
        previousSlot: s.ams_slot,
        preservedRemainingG: round1(Number(s.remaining_g)),
        preservedReservedG: round1(Number(s.reserved_g)),
        isSimulated: report.isSimulated,
      },
    });
  }

  // 5. Print job lifecycle & idempotent operating hours
  let jobEvent: string | null = null;
  let hoursIncrement = 0;
  let failedIncrement = 0;

  if (report.activeJob) {
    const aj = report.activeJob;
    const existingJob = await db
      .prepare(
        `SELECT id, gcode_state, job_type, quote_id, hours_recorded, started_at, filament_reconciled
         FROM print_jobs WHERE external_job_key = ?1`,
      )
      .bind(aj.externalJobKey)
      .first<{
        id: number;
        gcode_state: string;
        job_type: string;
        quote_id: number | null;
        hours_recorded: number;
        started_at: string;
        filament_reconciled: number;
      }>();

    let linkedQuoteId = existingJob?.quote_id ?? null;
    if (linkedQuoteId === null) {
      const activeOrder = await db
        .prepare(
          `SELECT id FROM quotes
           WHERE assigned_printer_id = ?1 AND status IN ('printing', 'reprinting')
           ORDER BY updated_at DESC LIMIT 1`,
        )
        .bind(printer.id)
        .first<{ id: number }>();
      if (activeOrder) linkedQuoteId = activeOrder.id;
    }

    const isDoneState = aj.gcodeState === 'FINISH' || aj.gcodeState === 'FAILED';
    const nextJobType =
      aj.gcodeState === 'FAILED'
        ? 'failed'
        : existingJob?.job_type && existingJob.job_type !== 'unclassified'
          ? existingJob.job_type
          : linkedQuoteId !== null
            ? 'business'
            : 'unclassified';

    if (!existingJob) {
      const durationMin = aj.elapsedMinutes ?? (isDoneState ? 1 : null);
      if (isDoneState && durationMin && durationMin > 0) {
        hoursIncrement = durationMin / 60;
      }
      if (aj.gcodeState === 'FAILED') failedIncrement = 1;

      await db
        .prepare(
          `INSERT INTO print_jobs (
             printer_id, quote_id, external_job_key, subtask_name, job_type,
             gcode_state, progress_percent, estimated_grams, duration_minutes,
             ams_mapping_json, is_simulated, filament_reconciled, hours_recorded,
             started_at, completed_at, created_at, updated_at
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 0, ?12, ?13, ?14, ?15, ?15)`,
        )
        .bind(
          printer.id,
          linkedQuoteId,
          aj.externalJobKey,
          aj.subtaskName,
          nextJobType,
          aj.gcodeState,
          aj.progressPercent,
          aj.estimatedGrams,
          durationMin,
          JSON.stringify(aj.amsMapping),
          report.isSimulated ? 1 : 0,
          isDoneState ? 1 : 0,
          report.reportedAt,
          isDoneState ? report.reportedAt : null,
          nowIso,
        )
        .run();
      jobEvent = `created:${aj.gcodeState}`;
    } else {
      const startedMs = Date.parse(existingJob.started_at);
      const repMs = Date.parse(report.reportedAt);
      const fallbackDurMin =
        Number.isFinite(startedMs) && Number.isFinite(repMs) && repMs > startedMs
          ? Math.round(((repMs - startedMs) / 60_000) * 10) / 10
          : 1;
      const durationMin = aj.elapsedMinutes ?? (isDoneState ? fallbackDurMin : null);
      const shouldRecordHours = isDoneState && existingJob.hours_recorded === 0;
      if (shouldRecordHours && durationMin && durationMin > 0) {
        hoursIncrement = durationMin / 60;
      }
      const justFailed = aj.gcodeState === 'FAILED' && existingJob.gcode_state !== 'FAILED';
      if (justFailed) failedIncrement = 1;

      await db
        .prepare(
          `UPDATE print_jobs SET
             quote_id = COALESCE(quote_id, ?1),
             subtask_name = CASE WHEN ?2 != '' THEN ?2 ELSE subtask_name END,
             job_type = ?3,
             gcode_state = ?4,
             progress_percent = COALESCE(?5, progress_percent),
             estimated_grams = COALESCE(?6, estimated_grams),
             duration_minutes = COALESCE(?7, duration_minutes),
             ams_mapping_json = CASE WHEN ?8 != '[]' THEN ?8 ELSE ams_mapping_json END,
             hours_recorded = CASE WHEN ?9 = 1 THEN 1 ELSE hours_recorded END,
             completed_at = CASE WHEN ?10 = 1 THEN COALESCE(completed_at, ?11) ELSE completed_at END,
             updated_at = ?12
           WHERE id = ?13`,
        )
        .bind(
          linkedQuoteId,
          aj.subtaskName,
          nextJobType,
          aj.gcodeState,
          aj.progressPercent,
          aj.estimatedGrams,
          durationMin,
          JSON.stringify(aj.amsMapping),
          shouldRecordHours ? 1 : 0,
          isDoneState ? 1 : 0,
          report.reportedAt,
          nowIso,
          existingJob.id,
        )
        .run();
      jobEvent = `updated:${aj.gcodeState}`;
    }

    if (failedIncrement > 0) {
      try {
        const settings = await getBusinessSettings(db);
        await notifyAdminEvent(env, settings, {
          eventType: 'print_failed',
          title: `Print failed on ${printer.name}`,
          message: `${report.isSimulated ? '[Simulated] ' : ''}${aj.subtaskName} reported FAILED on ${printer.name}. Review & log any wasted filament.`,
          priority: 'high',
          tags: ['rotating_light'],
          adminPath: '/admin/printers',
          dedupeKey: `bambu_fail:${aj.externalJobKey}`,
          cooldownMinutes: 60,
        });
      } catch {
        // Never break telemetry sync on notification errors
      }
    }
  }

  // 6. Persist live state & telemetry snapshot (keep latest 50 per printer)
  const liveState = {
    ...report,
    trays: enrichedTrays,
  };

  await db.batch([
    db
      .prepare(
        `UPDATE printers SET
           availability_status = ?1,
           firmware_version = CASE WHEN ?2 != '' THEN ?2 ELSE firmware_version END,
           last_sync_at = ?3,
           last_sync_status = 'ok',
           last_sync_error = '',
           sync_verified_on_hardware = CASE WHEN ?4 = 1 THEN 1 ELSE sync_verified_on_hardware END,
           operating_hours = ROUND(operating_hours + ?5, 2),
           failed_print_count = failed_print_count + ?6,
           live_state_json = ?7,
           updated_at = ?8
         WHERE id = ?9`,
      )
      .bind(
        report.availabilityStatus,
        report.firmwareVersion,
        report.reportedAt,
        report.isSimulated ? 0 : 1,
        Math.round(hoursIncrement * 100) / 100,
        failedIncrement,
        JSON.stringify(liveState),
        nowIso,
        printer.id,
      ),
    db
      .prepare(
        `INSERT INTO printer_telemetry_snapshots (
           printer_id, event_hash, gcode_state, is_simulated, summary_json, reported_at, created_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
      )
      .bind(
        printer.id,
        eventHash,
        report.gcodeState,
        report.isSimulated ? 1 : 0,
        JSON.stringify({
          progressPercent: report.progressPercent,
          nozzleTempC: report.nozzleTempC,
          bedTempC: report.bedTempC,
          trayCount: enrichedTrays.filter((t) => !t.isEmpty).length,
          jobEvent,
        }),
        report.reportedAt,
        nowIso,
      ),
    db
      .prepare(
        `DELETE FROM printer_telemetry_snapshots
         WHERE printer_id = ?1 AND id NOT IN (
           SELECT id FROM printer_telemetry_snapshots WHERE printer_id = ?1 ORDER BY id DESC LIMIT 50
         )`,
      )
      .bind(printer.id),
  ]);

  return {
    ok: true,
    printerCode: printer.code,
    isSimulated: report.isSimulated,
    spoolsMatched,
    spoolsCreated,
    spoolsUpdated,
    spoolsRemoved,
    spoolsPreservedHigherReliability,
    unopenedArchived,
    unmatchedSlots,
    jobEvent,
    warnings,
  };
}

// ============================================================
// Outbound Local Bridge Routes (Bearer Token Auth — NOT Cookie)
// ============================================================
export const bambuSyncRoutes = new Hono<HonoEnv>();

bambuSyncRoutes.use('*', async (c, next) => {
  await ensureSeeded(c.env);
  const auth = c.req.header('authorization') ?? '';
  const match = /^Bearer\s+(\S+)$/i.exec(auth.trim());
  if (!match) {
    return c.json({ error: 'Bridge bearer token required.' }, 401);
  }
  const tokenHash = await sha256Hex(match[1]!);
  const tokenRow = await c.env.DB.prepare(
    `SELECT id, label FROM bridge_tokens WHERE token_hash = ?1 AND is_active = 1`,
  )
    .bind(tokenHash)
    .first<{ id: number; label: string }>();

  if (!tokenRow) {
    return c.json({ error: 'Invalid or revoked bridge token.' }, 401);
  }

  const rl = await checkRateLimit(c.env.DB, `bambu_bridge:${tokenRow.id}`, 120, 60);
  if (!rl.allowed) {
    return c.json({ error: 'Bridge rate limit exceeded (120/min).' }, 429);
  }

  await c.env.DB.prepare('UPDATE bridge_tokens SET last_used_at = ?1 WHERE id = ?2')
    .bind(new Date().toISOString(), tokenRow.id)
    .run();
  await next();
});

bambuSyncRoutes.post('/push', async (c) => {
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = bambuSyncPushSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'Invalid telemetry payload.', issues: parsed.error.flatten() }, 400);
  }

  const printerCode =
    'report' in parsed.data ? parsed.data.report.printerCode.toUpperCase() : parsed.data.printerCode.toUpperCase();

  const printer = await c.env.DB.prepare(
    `SELECT id, code, name, ams_model, operating_hours, last_sync_at, last_sync_status,
            failed_print_count, total_wasted_grams
     FROM printers WHERE UPPER(code) = ?1`,
  )
    .bind(printerCode)
    .first<PrinterDbRow>();

  if (!printer) {
    return c.json({ error: `Unknown printer code "${printerCode}".` }, 404);
  }

  const report: NormalizedBambuReport =
    'report' in parsed.data
      ? parsed.data.report
      : parseRawBambuMqttReport(printer.code, parsed.data.rawReport, {
          reportedAt: parsed.data.reportedAt,
          isSimulated: parsed.data.isSimulated ?? false,
          amsModel: printer.ams_model,
          elapsedMinutes: parsed.data.elapsedMinutes,
          estimatedGrams: parsed.data.estimatedGrams,
        });

  const result = await processBambuTelemetrySync(c.env, printer, report, {
    actorType: 'bridge',
  });
  return c.json(result);
});

bambuSyncRoutes.post('/error', async (c) => {
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = bambuSyncErrorSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'Invalid error report payload.' }, 400);
  }
  const printerCode = parsed.data.printerCode.toUpperCase();
  const printer = await c.env.DB.prepare(
    `SELECT id, code, name FROM printers WHERE UPPER(code) = ?1`,
  )
    .bind(printerCode)
    .first<{ id: number; code: string; name: string }>();

  if (!printer) {
    return c.json({ error: `Unknown printer code "${printerCode}".` }, 404);
  }

  const nowIso = new Date().toISOString();
  await c.env.DB.prepare(
    `UPDATE printers SET last_sync_status = 'error', last_sync_error = ?1, availability_status = 'offline', updated_at = ?2 WHERE id = ?3`,
  )
    .bind(parsed.data.errorMessage, nowIso, printer.id)
    .run();

  try {
    const settings = await getBusinessSettings(c.env.DB);
    await notifyAdminEvent(c.env, settings, {
      eventType: 'sync_problem',
      title: `Sync problem: ${printer.name}`,
      message: parsed.data.errorMessage,
      priority: 'high',
      tags: ['warning'],
      adminPath: '/admin/printers',
      dedupeKey: `sync_err:${printer.code}`,
      cooldownMinutes: 60,
    });
  } catch {
    // non-fatal
  }

  return c.json({ ok: true, printerCode: printer.code, status: 'error' });
});

// ============================================================
// Admin Printer Monitoring, Tokens, Simulator & Reconciliation
// ============================================================
export const bambuAdminRoutes = new Hono<HonoEnv>();

bambuAdminRoutes.get('/printers', async (c) => {
  const [printersRes, loadedSpoolsRes, unreconciledRes] = await Promise.all([
    c.env.DB.prepare(`SELECT * FROM printers ORDER BY id ASC`).all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT s.id, s.spool_code, s.printer_id, s.location, s.ams_slot, s.remaining_g, s.reserved_g,
              s.measurement_source, s.measurement_reliability, s.rfid_uid,
              p.colour_name, p.material_code, p.swatch_hex
       FROM spools s
       JOIN filament_products p ON p.id = s.product_id
       WHERE s.printer_id IS NOT NULL AND s.status = 'active'
       ORDER BY s.ams_slot ASC, s.id ASC`,
    ).all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT printer_id, COUNT(*) as cnt FROM print_jobs WHERE filament_reconciled = 0 GROUP BY printer_id`,
    ).all<{ printer_id: number; cnt: number }>(),
  ]);

  const spoolsByPrinter = new Map<number, Array<Record<string, unknown>>>();
  const liveSpoolById = new Map<
    number,
    { remainingG: number; reservedG: number; measurementSource: string; measurementReliability: number }
  >();
  for (const s of loadedSpoolsRes.results ?? []) {
    const pid = Number(s.printer_id);
    const sid = Number(s.id);
    const remainingG = round1(Number(s.remaining_g));
    const reservedG = round1(Number(s.reserved_g));
    const measurementSource = String(s.measurement_source);
    const measurementReliability = Number(s.measurement_reliability);
    liveSpoolById.set(sid, { remainingG, reservedG, measurementSource, measurementReliability });
    const arr = spoolsByPrinter.get(pid) ?? [];
    arr.push({
      id: sid,
      spoolCode: String(s.spool_code),
      location: String(s.location),
      amsSlot: s.ams_slot === null ? null : Number(s.ams_slot),
      remainingG,
      reservedG,
      availableG: Math.max(0, round1(Number(s.remaining_g) - Number(s.reserved_g))),
      measurementSource,
      measurementReliability,
      rfidUid: s.rfid_uid ? String(s.rfid_uid) : null,
      colourName: String(s.colour_name),
      materialCode: String(s.material_code),
      swatchHex: String(s.swatch_hex ?? ''),
    });
    spoolsByPrinter.set(pid, arr);
  }

  const unrecByPrinter = new Map<number, number>();
  for (const r of unreconciledRes.results ?? []) {
    unrecByPrinter.set(Number(r.printer_id), Number(r.cnt));
  }

  return c.json({
    printers: (printersRes.results ?? []).map((p) => {
      const id = Number(p.id);
      const lastSyncAt = p.last_sync_at ? String(p.last_sync_at) : null;
      const lastSyncStatus = String(p.last_sync_status ?? 'never');
      const liveState = p.live_state_json
        ? (JSON.parse(String(p.live_state_json)) as { trays?: EnrichedTrayView[] })
        : null;
      if (liveState && Array.isArray(liveState.trays)) {
        liveState.trays = liveState.trays.map((t) => {
          const current = t.linkedSpoolId !== null ? liveSpoolById.get(t.linkedSpoolId) : undefined;
          if (!current) return t;
          return {
            ...t,
            linkedRemainingG: current.remainingG,
            linkedReservedG: current.reservedG,
            linkedMeasurementSource: current.measurementSource,
            linkedMeasurementReliability: current.measurementReliability,
          };
        });
      }
      return {
        id,
        code: String(p.code),
        name: String(p.name),
        manufacturer: String(p.manufacturer),
        model: String(p.model),
        buildVolumeSingle: {
          x: Number(p.build_volume_single_x),
          y: Number(p.build_volume_single_y),
          z: Number(p.build_volume_single_z),
        },
        buildVolumeDual:
          p.build_volume_dual_x !== null && p.build_volume_dual_y !== null && p.build_volume_dual_z !== null
            ? {
                x: Number(p.build_volume_dual_x),
                y: Number(p.build_volume_dual_y),
                z: Number(p.build_volume_dual_z),
              }
            : null,
        isEnclosed: p.is_enclosed === 1,
        maxNozzleTempC: Number(p.max_nozzle_temp_c),
        maxChamberTempC: Number(p.max_chamber_temp_c),
        amsModel: p.ams_model ? String(p.ams_model) : null,
        supportedMaterials: JSON.parse(String(p.supported_materials_json)) as string[],
        wattsEstimate: Number(p.watts_estimate),
        purchaseCostCents: Number(p.purchase_cost_cents),
        usefulHours: Number(p.useful_hours),
        residualValueCents: Number(p.residual_value_cents),
        operatingHours: Math.round(Number(p.operating_hours) * 100) / 100,
        availabilityStatus: String(p.availability_status),
        notes: String(p.notes ?? ''),
        firmwareVersion: String(p.firmware_version ?? ''),
        lastSyncAt,
        lastSyncStatus,
        lastSyncError: String(p.last_sync_error ?? ''),
        syncVerifiedOnHardware: p.sync_verified_on_hardware === 1,
        syncHealth: classifyPrinterSyncHealth(lastSyncAt, lastSyncStatus),
        failedPrintCount: Number(p.failed_print_count ?? 0),
        totalWastedGrams: round1(Number(p.total_wasted_grams ?? 0)),
        liveState,
        loadedSpools: spoolsByPrinter.get(id) ?? [],
        unreconciledJobCount: unrecByPrinter.get(id) ?? 0,
      };
    }),
  });
});

bambuAdminRoutes.patch('/printers/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid printer ID.' }, 400);

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = adminPrinterUpdateSchema.safeParse(rawBody);
  if (!parsed.success) return c.json({ error: 'Invalid printer update.' }, 400);

  const existing = await c.env.DB.prepare('SELECT id, code FROM printers WHERE id = ?1')
    .bind(id)
    .first<{ id: number; code: string }>();
  if (!existing) return c.json({ error: 'Printer not found.' }, 404);

  const d = parsed.data;
  const sets: string[] = [];
  const binds: unknown[] = [];
  if (d.availabilityStatus !== undefined) {
    sets.push(`availability_status = ?${binds.length + 1}`);
    binds.push(d.availabilityStatus);
  }
  if (d.notes !== undefined) {
    sets.push(`notes = ?${binds.length + 1}`);
    binds.push(d.notes);
  }
  if (d.amsModel !== undefined) {
    sets.push(`ams_model = ?${binds.length + 1}`);
    binds.push(d.amsModel);
  }
  if (d.wattsEstimate !== undefined) {
    sets.push(`watts_estimate = ?${binds.length + 1}`);
    binds.push(d.wattsEstimate);
  }
  if (d.operatingHours !== undefined) {
    sets.push(`operating_hours = ?${binds.length + 1}`);
    binds.push(Math.round(d.operatingHours * 100) / 100);
  }
  if (d.purchaseCostCents !== undefined) {
    sets.push(`purchase_cost_cents = ?${binds.length + 1}`);
    binds.push(d.purchaseCostCents);
  }
  if (d.usefulHours !== undefined) {
    sets.push(`useful_hours = ?${binds.length + 1}`);
    binds.push(d.usefulHours);
  }
  if (d.residualValueCents !== undefined) {
    sets.push(`residual_value_cents = ?${binds.length + 1}`);
    binds.push(d.residualValueCents);
  }
  if (sets.length === 0) return c.json({ ok: true, id });

  const nowIso = new Date().toISOString();
  sets.push(`updated_at = ?${binds.length + 1}`);
  binds.push(nowIso, id);

  await c.env.DB.prepare(`UPDATE printers SET ${sets.join(', ')} WHERE id = ?${binds.length}`)
    .bind(...binds)
    .run();

  const user = c.get('adminUser')!;
  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'printer_updated',
    entityType: 'printer',
    entityId: existing.code,
    details: d,
  });

  return c.json({ ok: true, id, updatedAt: nowIso });
});

bambuAdminRoutes.get('/sync/tokens', async (c) => {
  const res = await c.env.DB.prepare(
    `SELECT id, label, token_prefix, is_active, last_used_at, revoked_at, created_at
     FROM bridge_tokens ORDER BY created_at DESC LIMIT 50`,
  ).all<Record<string, unknown>>();

  return c.json({
    tokens: (res.results ?? []).map((t) => ({
      id: Number(t.id),
      label: String(t.label),
      tokenPrefix: String(t.token_prefix),
      isActive: t.is_active === 1,
      lastUsedAt: t.last_used_at ? String(t.last_used_at) : null,
      revokedAt: t.revoked_at ? String(t.revoked_at) : null,
      createdAt: String(t.created_at),
    })),
  });
});

bambuAdminRoutes.post('/sync/tokens', async (c) => {
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = bridgeTokenCreateSchema.safeParse(rawBody);
  if (!parsed.success) return c.json({ error: 'Provide a descriptive token label (2–80 chars).' }, 400);

  const plaintext = `cv3dp_b_${generateRandomToken(24)}`;
  const tokenPrefix = plaintext.slice(0, 14);
  const tokenHash = await sha256Hex(plaintext);
  const nowIso = new Date().toISOString();
  const user = c.get('adminUser')!;

  const ins = await c.env.DB.prepare(
    `INSERT INTO bridge_tokens (label, token_prefix, token_hash, is_active, created_by_user_id, created_at)
     VALUES (?1, ?2, ?3, 1, ?4, ?5)`,
  )
    .bind(parsed.data.label, tokenPrefix, tokenHash, user.id, nowIso)
    .run();

  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'bridge_token_created',
    entityType: 'bridge_token',
    entityId: String(ins.meta.last_row_id),
    details: { label: parsed.data.label, tokenPrefix },
  });

  return c.json(
    {
      token: {
        id: Number(ins.meta.last_row_id),
        label: parsed.data.label,
        tokenPrefix,
        isActive: true,
        createdAt: nowIso,
      },
      plaintextToken: plaintext,
    },
    201,
  );
});

bambuAdminRoutes.delete('/sync/tokens/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid token ID.' }, 400);
  const nowIso = new Date().toISOString();
  await c.env.DB.prepare(
    `UPDATE bridge_tokens SET is_active = 0, revoked_at = ?1 WHERE id = ?2`,
  )
    .bind(nowIso, id)
    .run();

  const user = c.get('adminUser')!;
  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'bridge_token_revoked',
    entityType: 'bridge_token',
    entityId: String(id),
  });
  return c.json({ ok: true, id });
});

bambuAdminRoutes.post('/sync/simulate', async (c) => {
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = adminSimulateSyncSchema.safeParse(rawBody);
  if (!parsed.success) return c.json({ error: 'Invalid simulation request.' }, 400);

  const printerCode = parsed.data.printerCode.toUpperCase();
  const printer = await c.env.DB.prepare(
    `SELECT id, code, name, ams_model, operating_hours, last_sync_at, last_sync_status,
            failed_print_count, total_wasted_grams
     FROM printers WHERE UPPER(code) = ?1`,
  )
    .bind(printerCode)
    .first<PrinterDbRow>();

  if (!printer) return c.json({ error: `Unknown printer code "${printerCode}".` }, 404);

  const user = c.get('adminUser')!;
  const scenario = parsed.data.scenario;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (scenario === 'sync_error') {
    const errMsg = `[Simulated] LAN TLS connection refused on ${printer.code}:8883 (printer powered off).`;
    await c.env.DB.prepare(
      `UPDATE printers SET last_sync_status = 'error', last_sync_error = ?1, availability_status = 'offline', updated_at = ?2 WHERE id = ?3`,
    )
      .bind(errMsg, nowIso, printer.id)
      .run();
    try {
      const settings = await getBusinessSettings(c.env.DB);
      await notifyAdminEvent(c.env, settings, {
        eventType: 'sync_problem',
        title: `Sync problem: ${printer.name}`,
        message: errMsg,
        priority: 'high',
        tags: ['warning'],
        adminPath: '/admin/printers',
        dedupeKey: `sync_err:${printer.code}:sim`,
        cooldownMinutes: 5,
      });
    } catch {
      // non-fatal
    }
    return c.json({ ok: true, scenario, status: 'error', message: errMsg });
  }

  const baseTrays = [
    {
      id: '0',
      tray_type: 'PLA',
      tray_sub_brands: 'PLA Basic',
      tray_color: '161616FF',
      tray_uuid: `SIM-${printer.code}-PLA-BLK`,
      tray_weight: '1000',
      remain: 80,
    },
    {
      id: '1',
      tray_type: 'PETG',
      tray_sub_brands: 'PETG HF',
      tray_color: '0284C7FF',
      tray_weight: '0',
      remain: -1, // untagged third-party spool
    },
    { id: '2' }, // empty
    { id: '3' }, // empty
  ];

  let rawReport: Record<string, unknown>;
  let reportedAt = nowIso;
  let elapsedMinutes: number | null = null;
  let estimatedGrams: number | null = null;

  if (scenario === 'ams_loaded') {
    rawReport = {
      print: {
        gcode_state: 'IDLE',
        home_flag: 0x80,
        ota_ver: '01.02.00.00',
        nozzle_temper: 28,
        bed_temper: 24,
        chamber_temper: 24,
        ams: { ams: [{ id: '0', humidity_raw: '22', temp: '25', dry_time: 0, tray: baseTrays }] },
      },
    };
  } else if (scenario === 'spool_removed') {
    rawReport = {
      print: {
        gcode_state: 'IDLE',
        home_flag: 0x80,
        ota_ver: '01.02.00.00',
        nozzle_temper: 28,
        bed_temper: 24,
        ams: { ams: [{ id: '0', humidity_raw: '23', temp: '25', dry_time: 0, tray: [{ id: '0' }, { id: '1' }, { id: '2' }, { id: '3' }] }] },
      },
    };
  } else if (scenario === 'print_running') {
    rawReport = {
      print: {
        gcode_state: 'RUNNING',
        home_flag: 0x80,
        ota_ver: '01.02.00.00',
        mc_percent: 58,
        mc_remaining_time: 42,
        nozzle_temper: 220,
        bed_temper: 60,
        chamber_temper: 35,
        task_id: `SIM-RUN-${printer.code}`,
        subtask_name: 'Sim_Bracket_Plate1.gcode.3mf',
        ams_mapping: [0],
        ams: { ams: [{ id: '0', humidity_raw: '21', temp: '26', dry_time: 0, tray: baseTrays }] },
      },
    };
    estimatedGrams = 48;
  } else if (scenario === 'print_completed') {
    rawReport = {
      print: {
        gcode_state: 'FINISH',
        home_flag: 0x80,
        ota_ver: '01.02.00.00',
        mc_percent: 100,
        mc_remaining_time: 0,
        nozzle_temper: 45,
        bed_temper: 30,
        task_id: `SIM-DONE-${printer.code}-${Math.floor(nowMs / 1000)}`,
        subtask_name: 'Sim_Organizer_Personal.gcode.3mf',
        ams_mapping: [0],
        ams: { ams: [{ id: '0', humidity_raw: '22', temp: '25', dry_time: 0, tray: baseTrays }] },
      },
    };
    elapsedMinutes = 90;
    estimatedGrams = 35;
  } else if (scenario === 'print_failed') {
    rawReport = {
      print: {
        gcode_state: 'FAILED',
        home_flag: 0x80,
        ota_ver: '01.02.00.00',
        mc_percent: 24,
        mc_remaining_time: 0,
        nozzle_temper: 40,
        bed_temper: 28,
        task_id: `SIM-FAIL-${printer.code}-${Math.floor(nowMs / 1000)}`,
        subtask_name: 'Sim_Tall_Vase_Failed.gcode.3mf',
        ams_mapping: [0],
        ams: { ams: [{ id: '0', humidity_raw: '22', temp: '25', dry_time: 0, tray: baseTrays }] },
      },
    };
    elapsedMinutes = 25;
    estimatedGrams = 12;
  } else {
    // stale_reading: 2 hours older than latest sync (or 2 hours ago)
    reportedAt = new Date((printer.last_sync_at ? Date.parse(printer.last_sync_at) : nowMs) - 2 * 60 * 60 * 1000).toISOString();
    rawReport = {
      print: {
        gcode_state: 'IDLE',
        home_flag: 0x80,
        ams: { ams: [{ id: '0', tray: [{ ...baseTrays[0]!, remain: 15 }] }] },
      },
    };
  }

  const normalized = parseRawBambuMqttReport(printer.code, rawReport, {
    reportedAt,
    isSimulated: true,
    amsModel: printer.ams_model,
    elapsedMinutes,
    estimatedGrams,
  });

  const result = await processBambuTelemetrySync(c.env, printer, normalized, {
    actorType: 'admin',
    actorId: user.id,
  });
  return c.json({ scenario, ...result });
});

bambuAdminRoutes.post('/printers/:id/link-slot', async (c) => {
  const printerId = Number(c.req.param('id'));
  if (!Number.isInteger(printerId) || printerId <= 0) return c.json({ error: 'Invalid printer ID.' }, 400);

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = linkSlotSpoolSchema.safeParse(rawBody);
  if (!parsed.success) return c.json({ error: 'Invalid slot link payload.' }, 400);

  const printer = await c.env.DB.prepare(
    `SELECT id, code, live_state_json FROM printers WHERE id = ?1`,
  )
    .bind(printerId)
    .first<{ id: number; code: string; live_state_json: string | null }>();
  if (!printer) return c.json({ error: 'Printer not found.' }, 404);

  const spool = await c.env.DB.prepare(
    `SELECT id, spool_code, remaining_g, reserved_g, measurement_source, measurement_reliability
     FROM spools WHERE id = ?1 AND status = 'active'`,
  )
    .bind(parsed.data.spoolId)
    .first<{
      id: number;
      spool_code: string;
      remaining_g: number;
      reserved_g: number;
      measurement_source: string;
      measurement_reliability: number;
    }>();
  if (!spool) return c.json({ error: 'Active spool not found.' }, 404);

  const location: SpoolLocation =
    parsed.data.location ??
    (parsed.data.amsSlot === null ? 'external_spool_holder' : printer.code === 'A1_MINI' ? 'a1_mini_ams' : 'x2d_ams');
  const nowIso = new Date().toISOString();

  // Strictly update physical slot assignment ONLY — never modify remaining_g or reserved_g.
  await c.env.DB.prepare(
    `UPDATE spools SET printer_id = ?1, location = ?2, ams_slot = ?3, updated_at = ?4 WHERE id = ?5`,
  )
    .bind(printerId, location, parsed.data.amsSlot ?? null, nowIso, spool.id)
    .run();

  if (printer.live_state_json) {
    const live = JSON.parse(printer.live_state_json) as { trays?: EnrichedTrayView[] };
    if (Array.isArray(live.trays)) {
      live.trays = live.trays.map((t) => {
        if (t.location === location && t.slotIndex === (parsed.data.amsSlot ?? null)) {
          return {
            ...t,
            linkedSpoolId: spool.id,
            linkedSpoolCode: spool.spool_code,
            linkedRemainingG: round1(Number(spool.remaining_g)),
            linkedReservedG: round1(Number(spool.reserved_g)),
            linkedMeasurementSource: spool.measurement_source,
            linkedMeasurementReliability: Number(spool.measurement_reliability),
            measurementDecision: 'linked_no_weight',
          };
        }
        return t;
      });
      await c.env.DB.prepare('UPDATE printers SET live_state_json = ?1 WHERE id = ?2')
        .bind(JSON.stringify(live), printerId)
        .run();
    }
  }

  const user = c.get('adminUser')!;
  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'printer_slot_linked',
    entityType: 'spool',
    entityId: spool.spool_code,
    details: { printerCode: printer.code, location, amsSlot: parsed.data.amsSlot ?? null },
  });

  return c.json({ ok: true, spoolCode: spool.spool_code, location, amsSlot: parsed.data.amsSlot ?? null });
});

bambuAdminRoutes.get('/print-jobs', async (c) => {
  const filter = c.req.query('filter')?.trim() || 'all';
  let where = '';
  if (filter === 'unreconciled') where = 'WHERE pj.filament_reconciled = 0';
  else if (filter === 'business') where = `WHERE pj.job_type = 'business'`;
  else if (filter === 'personal') where = `WHERE pj.job_type = 'personal'`;
  else if (filter === 'failed') where = `WHERE pj.job_type = 'failed'`;

  const res = await c.env.DB.prepare(
    `SELECT pj.*, pr.name as printer_name, pr.code as printer_code,
            q.quote_number, s.spool_code
     FROM print_jobs pj
     JOIN printers pr ON pr.id = pj.printer_id
     LEFT JOIN quotes q ON q.id = pj.quote_id
     LEFT JOIN spools s ON s.id = pj.spool_id
     ${where}
     ORDER BY pj.created_at DESC
     LIMIT 100`,
  ).all<Record<string, unknown>>();

  return c.json({
    jobs: (res.results ?? []).map((j) => ({
      id: Number(j.id),
      printerId: Number(j.printer_id),
      printerName: String(j.printer_name),
      printerCode: String(j.printer_code),
      quoteId: j.quote_id === null ? null : Number(j.quote_id),
      quoteNumber: j.quote_number ? String(j.quote_number) : null,
      spoolId: j.spool_id === null ? null : Number(j.spool_id),
      spoolCode: j.spool_code ? String(j.spool_code) : null,
      externalJobKey: String(j.external_job_key),
      subtaskName: String(j.subtask_name),
      jobType: String(j.job_type),
      gcodeState: String(j.gcode_state),
      progressPercent: j.progress_percent === null ? null : Number(j.progress_percent),
      estimatedGrams: j.estimated_grams === null ? null : round1(Number(j.estimated_grams)),
      actualGrams: j.actual_grams === null ? null : round1(Number(j.actual_grams)),
      wastedGrams: j.wasted_grams === null ? null : round1(Number(j.wasted_grams)),
      durationMinutes: j.duration_minutes === null ? null : round1(Number(j.duration_minutes)),
      isSimulated: j.is_simulated === 1,
      filamentReconciled: j.filament_reconciled === 1,
      hoursRecorded: j.hours_recorded === 1,
      deductionSkippedReason: String(j.deduction_skipped_reason ?? ''),
      notes: String(j.notes ?? ''),
      startedAt: String(j.started_at),
      completedAt: j.completed_at ? String(j.completed_at) : null,
      createdAt: String(j.created_at),
    })),
  });
});

bambuAdminRoutes.post('/print-jobs', async (c) => {
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = manualPrintJobCreateSchema.safeParse(rawBody);
  if (!parsed.success) return c.json({ error: 'Invalid manual print job payload.' }, 400);

  const d = parsed.data;
  const printer = await c.env.DB.prepare('SELECT id, code FROM printers WHERE id = ?1')
    .bind(d.printerId)
    .first<{ id: number; code: string }>();
  if (!printer) return c.json({ error: 'Printer not found.' }, 404);

  const nowIso = new Date().toISOString();
  const user = c.get('adminUser')!;
  const grams = d.grams ?? 0;
  const key = `MANUAL:${printer.code}:${Date.now()}:${generateRandomToken(4)}`;
  const gcodeState = d.classification === 'failed' ? 'FAILED' : 'FINISH';

  let deductionSkippedReason = '';
  const statements: D1PreparedStatement[] = [];

  if (d.classification === 'business' && d.quoteId) {
    const consumed = await c.env.DB.prepare(
      `SELECT COUNT(*) as cnt FROM spool_reservations WHERE quote_id = ?1 AND status = 'consumed'`,
    )
      .bind(d.quoteId)
      .first<{ cnt: number }>();
    if ((consumed?.cnt ?? 0) > 0) {
      deductionSkippedReason = 'Already consumed via order reservation';
    }
  }

  if (d.spoolId && grams > 0 && !deductionSkippedReason) {
    const spool = await c.env.DB.prepare('SELECT id, remaining_g FROM spools WHERE id = ?1')
      .bind(d.spoolId)
      .first<{ id: number; remaining_g: number }>();
    if (!spool) return c.json({ error: 'Selected spool not found.' }, 404);
    const prevG = Number(spool.remaining_g);
    const newG = round1(Math.max(0, prevG - grams));
    const method =
      d.classification === 'personal'
        ? 'personal_print'
        : d.classification === 'failed'
          ? 'failed_print'
          : 'business_print';
    statements.push(
      c.env.DB.prepare(
        `UPDATE spools SET
           remaining_g = ?1,
           status = CASE WHEN ?1 <= 0 THEN 'empty' ELSE status END,
           location = CASE WHEN ?1 <= 0 THEN 'empty_discarded' ELSE location END,
           last_measured_at = ?2,
           measurement_source = 'print_deduction',
           measurement_reliability = ?3,
           updated_at = ?2
         WHERE id = ?4`,
      ).bind(newG, nowIso, MEASUREMENT_RELIABILITY.print_deduction, d.spoolId),
      c.env.DB.prepare(
        `INSERT INTO spool_adjustments (
           spool_id, previous_g, new_g, delta_g, method, reason, is_personal_print,
           quote_id, actor_type, actor_id, created_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'admin', ?9, ?10)`,
      ).bind(
        d.spoolId,
        prevG,
        newG,
        round1(newG - prevG),
        method,
        `Manual ${d.classification} print: ${d.subtaskName}`,
        d.classification === 'personal' ? 1 : 0,
        d.quoteId ?? null,
        user.id,
        nowIso,
      ),
    );
  }

  statements.push(
    c.env.DB.prepare(
      `UPDATE printers SET
         operating_hours = ROUND(operating_hours + ?1, 2),
         failed_print_count = failed_print_count + ?2,
         total_wasted_grams = ROUND(total_wasted_grams + ?3, 1),
         updated_at = ?4
       WHERE id = ?5`,
    ).bind(
      Math.round((d.durationMinutes / 60) * 100) / 100,
      d.classification === 'failed' ? 1 : 0,
      d.classification === 'failed' ? grams : 0,
      nowIso,
      d.printerId,
    ),
    c.env.DB.prepare(
      `INSERT INTO print_jobs (
         printer_id, quote_id, external_job_key, subtask_name, job_type,
         gcode_state, progress_percent, estimated_grams, actual_grams, wasted_grams,
         duration_minutes, is_simulated, filament_reconciled, hours_recorded,
         spool_id, deduction_skipped_reason, notes, started_at, completed_at, created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 100, ?7, ?8, ?9, ?10, 0, 1, 1, ?11, ?12, ?13, ?14, ?14, ?14, ?14)`,
    ).bind(
      d.printerId,
      d.quoteId ?? null,
      key,
      d.subtaskName,
      d.classification,
      gcodeState,
      grams || null,
      d.classification === 'failed' ? 0 : grams || null,
      d.classification === 'failed' ? grams || null : 0,
      d.durationMinutes,
      d.spoolId ?? null,
      deductionSkippedReason,
      d.notes,
      nowIso,
    ),
  );

  await c.env.DB.batch(statements);
  return c.json({ ok: true, externalJobKey: key, deductionSkippedReason }, 201);
});

bambuAdminRoutes.post('/print-jobs/:id/reconcile', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid print job ID.' }, 400);

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = reconcilePrintJobSchema.safeParse(rawBody);
  if (!parsed.success) return c.json({ error: 'Invalid reconciliation payload.' }, 400);

  const job = await c.env.DB.prepare(
    `SELECT * FROM print_jobs WHERE id = ?1`,
  )
    .bind(id)
    .first<Record<string, unknown>>();
  if (!job) return c.json({ error: 'Print job not found.' }, 404);
  if (job.filament_reconciled === 1) {
    return c.json(
      { error: 'This print job has already been reconciled.', code: 'ALREADY_RECONCILED' },
      409,
    );
  }

  const d = parsed.data;
  const user = c.get('adminUser')!;
  const nowIso = new Date().toISOString();
  const grams = round1(d.grams ?? Number(job.estimated_grams ?? 0));
  const quoteId = d.quoteId !== undefined ? d.quoteId : (job.quote_id === null ? null : Number(job.quote_id));

  let deductionSkippedReason = '';
  const statements: D1PreparedStatement[] = [];

  if (d.skipFilamentDeduction) {
    deductionSkippedReason = 'Skipped manually by owner';
  } else if (d.classification === 'business' && quoteId !== null) {
    const consumedRow = await c.env.DB.prepare(
      `SELECT COUNT(*) as cnt FROM spool_reservations WHERE quote_id = ?1 AND status = 'consumed'`,
    )
      .bind(quoteId)
      .first<{ cnt: number }>();
    if ((consumedRow?.cnt ?? 0) > 0) {
      deductionSkippedReason = 'Already consumed via order reservation';
    }
  }

  if (!deductionSkippedReason && d.spoolId && grams > 0) {
    const spool = await c.env.DB.prepare(
      `SELECT id, remaining_g FROM spools WHERE id = ?1`,
    )
      .bind(d.spoolId)
      .first<{ id: number; remaining_g: number }>();
    if (!spool) return c.json({ error: 'Selected spool not found.' }, 404);
    const prevG = Number(spool.remaining_g);
    const newG = round1(Math.max(0, prevG - grams));
    const method =
      d.classification === 'personal'
        ? 'personal_print'
        : d.classification === 'failed'
          ? 'failed_print'
          : 'business_print';

    statements.push(
      c.env.DB.prepare(
        `UPDATE spools SET
           remaining_g = ?1,
           status = CASE WHEN ?1 <= 0 THEN 'empty' ELSE status END,
           location = CASE WHEN ?1 <= 0 THEN 'empty_discarded' ELSE location END,
           last_measured_at = ?2,
           measurement_source = 'print_deduction',
           measurement_reliability = ?3,
           updated_at = ?2
         WHERE id = ?4`,
      ).bind(newG, nowIso, MEASUREMENT_RELIABILITY.print_deduction, d.spoolId),
      c.env.DB.prepare(
        `INSERT INTO spool_adjustments (
           spool_id, previous_g, new_g, delta_g, method, reason, is_personal_print,
           quote_id, actor_type, actor_id, created_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'admin', ?9, ?10)`,
      ).bind(
        d.spoolId,
        prevG,
        newG,
        round1(newG - prevG),
        method,
        `Reconciled ${d.classification} print: ${String(job.subtask_name)}`,
        d.classification === 'personal' ? 1 : 0,
        quoteId,
        user.id,
        nowIso,
      ),
    );
  }

  const addWasteG = d.classification === 'failed' && !deductionSkippedReason ? grams : 0;
  const addFailedCount = d.classification === 'failed' && String(job.gcode_state) !== 'FAILED' ? 1 : 0;
  if (addWasteG > 0 || addFailedCount > 0) {
    statements.push(
      c.env.DB.prepare(
        `UPDATE printers SET
           failed_print_count = failed_print_count + ?1,
           total_wasted_grams = ROUND(total_wasted_grams + ?2, 1),
           updated_at = ?3
         WHERE id = ?4`,
      ).bind(addFailedCount, addWasteG, nowIso, Number(job.printer_id)),
    );
  }

  statements.push(
    c.env.DB.prepare(
      `UPDATE print_jobs SET
         job_type = ?1,
         quote_id = ?2,
         spool_id = ?3,
         actual_grams = ?4,
         wasted_grams = ?5,
         duration_minutes = COALESCE(?6, duration_minutes),
         filament_reconciled = 1,
         deduction_skipped_reason = ?7,
         notes = CASE WHEN ?8 != '' THEN ?8 ELSE notes END,
         updated_at = ?9
       WHERE id = ?10`,
    ).bind(
      d.classification,
      quoteId,
      d.spoolId ?? null,
      d.classification === 'failed' ? 0 : grams || null,
      d.classification === 'failed' ? grams || null : 0,
      d.actualDurationMinutes ?? null,
      deductionSkippedReason,
      d.notes,
      nowIso,
      id,
    ),
    c.env.DB.prepare(
      `INSERT INTO audit_logs (actor_type, actor_id, action, entity_type, entity_id, details_json, ip_hash, created_at)
       VALUES ('admin', ?1, 'print_job_reconciled', 'print_job', ?2, ?3, '', ?4)`,
    ).bind(
      user.id,
      String(id),
      JSON.stringify({ classification: d.classification, grams, spoolId: d.spoolId ?? null, deductionSkippedReason }),
      nowIso,
    ),
  );

  await c.env.DB.batch(statements);
  return c.json({
    ok: true,
    id,
    jobType: d.classification,
    filamentReconciled: true,
    deductionSkippedReason,
    grams,
  });
});
