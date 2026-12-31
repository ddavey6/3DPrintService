import { z } from 'zod';
import { SPOOL_LOCATIONS, type SpoolLocation } from './inventory.ts';

export const BAMBU_GCODE_STATES = [
  'IDLE',
  'PREPARE',
  'RUNNING',
  'PAUSE',
  'FINISH',
  'FAILED',
  'OFFLINE',
  'UNKNOWN',
] as const;

export type BambuGcodeState = (typeof BAMBU_GCODE_STATES)[number];

export const PRINTER_AVAILABILITY_STATUSES = [
  'idle',
  'printing',
  'paused',
  'offline',
  'error',
  'maintenance',
] as const;

export type PrinterAvailabilityStatus = (typeof PRINTER_AVAILABILITY_STATUSES)[number];

export const PRINTER_SYNC_STALE_MINUTES = 5;
export const PRINTER_SYNC_OFFLINE_MINUTES = 30;

export type PrinterSyncHealth = 'unconfigured' | 'live' | 'stale' | 'offline' | 'error';

export function classifyPrinterSyncHealth(
  lastSyncAt: string | null,
  lastSyncStatus: string,
  nowMs = Date.now(),
): { health: PrinterSyncHealth; ageMinutes: number | null; label: string } {
  if (lastSyncStatus === 'error') {
    const parsedMs = lastSyncAt ? Date.parse(lastSyncAt) : Number.NaN;
    const ageMinutes = Number.isFinite(parsedMs)
      ? Math.max(0, Math.round((nowMs - parsedMs) / 60_000))
      : null;
    return { health: 'error', ageMinutes, label: 'Sync Error' };
  }
  if (!lastSyncAt || lastSyncStatus === 'never') {
    return { health: 'unconfigured', ageMinutes: null, label: 'Not Connected' };
  }
  const parsedMs = Date.parse(lastSyncAt);
  if (!Number.isFinite(parsedMs)) {
    return { health: 'unconfigured', ageMinutes: null, label: 'Not Connected' };
  }
  const ageMinutes = Math.max(0, Math.round((nowMs - parsedMs) / 60_000));
  if (ageMinutes <= PRINTER_SYNC_STALE_MINUTES) {
    return { health: 'live', ageMinutes, label: 'Live' };
  }
  if (ageMinutes <= PRINTER_SYNC_OFFLINE_MINUTES) {
    return { health: 'stale', ageMinutes, label: 'Stale' };
  }
  return { health: 'offline', ageMinutes, label: 'Offline' };
}

/**
 * Converts 8-char RGBA (e.g. "0D8A82FF") or 6-char hex ("#0d8a82") to uppercase "#RRGGBB".
 */
export function normalizeBambuHex(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().replace(/^#/, '').toUpperCase();
  if (/^[0-9A-F]{8}$/.test(cleaned)) {
    return `#${cleaned.slice(0, 6)}`;
  }
  if (/^[0-9A-F]{6}$/.test(cleaned)) {
    return `#${cleaned}`;
  }
  return '';
}

/**
 * Checks tray_uuid first, then tag_uid. Ignores empty strings and all-zero placeholders.
 */
export function normalizeBambuRfidUid(tray: Record<string, unknown>): string | null {
  for (const key of ['tray_uuid', 'tag_uid'] as const) {
    const raw = tray[key];
    if (typeof raw !== 'string') continue;
    const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (!cleaned || /^0+$/.test(cleaned)) continue;
    return cleaned.slice(0, 80);
  }
  return null;
}

/**
 * Maps Bambu MQTT tray_type + tray_sub_brands onto CV3DP canonical material codes (e.g. PETG_BASIC_HF).
 */
export function mapBambuTrayMaterialToCode(trayType: string, subBrands = ''): string {
  const type = trayType.trim().toUpperCase();
  const sub = subBrands.trim().toUpperCase();
  const combined = `${type} ${sub}`;

  if (type === 'PLA' || combined.includes('PLA')) {
    if (combined.includes('CF')) return 'PLA_CF';
    if (combined.includes('MATTE')) return 'PLA_MATTE';
    if (combined.includes('SILK') || combined.includes('METAL') || combined.includes('GALAXY')) return 'PLA_SILK';
    return 'PLA_BASIC';
  }
  if (type === 'PETG' || combined.includes('PETG')) {
    if (combined.includes('CF')) return 'PETG_CF';
    if (combined.includes('TRANSLUCENT')) return 'PETG_TRANSLUCENT';
    return 'PETG_BASIC_HF';
  }
  if (type === 'ABS' || combined.includes('ABS')) return 'ABS';
  if (type === 'ASA' || combined.includes('ASA')) return 'ASA';
  if (type === 'TPU' || combined.includes('TPU')) return 'TPU';
  if (type === 'PC' || combined.includes('POLYCARBONATE')) return 'PC';
  if (type === 'PA' || combined.includes('PAHT') || combined.includes('PA-CF') || combined.includes('PA6') || combined.includes('NYLON')) {
    return 'PA_CF';
  }
  return 'PLA_BASIC';
}

export const normalizedTraySchema = z.object({
  amsUnitIndex: z.number().int().min(0).max(16).nullable(),
  trayId: z.number().int().min(0).max(255),
  slotIndex: z.number().int().min(1).max(16).nullable(),
  location: z.enum(SPOOL_LOCATIONS),
  isEmpty: z.boolean(),
  rfidUid: z.string().trim().max(80).nullable(),
  trayType: z.string().trim().max(40),
  subBrands: z.string().trim().max(80),
  materialCode: z.string().trim().max(40),
  colourHex: z.string().trim().max(16),
  colourHexes: z.array(z.string().trim().max(16)).max(8).optional(),
  nominalWeightG: z.number().positive().max(25000).nullable(),
  remainPercent: z.number().min(0).max(100).nullable(),
  estimatedGrams: z.number().min(0).max(25000).nullable(),
  remainReliabilityNote: z.string().trim().max(200),
});

export type NormalizedTray = z.infer<typeof normalizedTraySchema>;

export const normalizedActiveJobSchema = z.object({
  externalJobKey: z.string().trim().min(1).max(160),
  taskId: z.string().trim().max(120),
  subtaskName: z.string().trim().max(160),
  gcodeState: z.enum(BAMBU_GCODE_STATES),
  progressPercent: z.number().min(0).max(100).nullable(),
  remainingMinutes: z.number().min(0).max(100000).nullable(),
  elapsedMinutes: z.number().min(0).max(100000).nullable(),
  estimatedGrams: z.number().min(0).max(25000).nullable(),
  amsMapping: z.array(z.number().int()).max(32),
});

export type NormalizedActiveJob = z.infer<typeof normalizedActiveJobSchema>;

export const normalizedBambuReportSchema = z.object({
  printerCode: z.string().trim().min(1).max(40),
  reportedAt: z.string().trim().min(1).max(60),
  isSimulated: z.boolean().default(false),
  firmwareVersion: z.string().trim().max(60).default(''),
  gcodeState: z.enum(BAMBU_GCODE_STATES),
  availabilityStatus: z.enum(PRINTER_AVAILABILITY_STATUSES),
  remainEstimateEnabled: z.boolean(),
  isAmsLite: z.boolean().default(false),
  progressPercent: z.number().min(0).max(100).nullable(),
  remainingMinutes: z.number().min(0).max(100000).nullable(),
  nozzleTempC: z.number().min(-50).max(600).nullable(),
  bedTempC: z.number().min(-50).max(250).nullable(),
  chamberTempC: z.number().min(-50).max(200).nullable(),
  amsHumidityLevel: z.number().min(0).max(100).nullable(),
  amsTempC: z.number().min(-50).max(150).nullable(),
  amsDryTimeMinutes: z.number().min(0).max(10000).nullable(),
  amsMapping: z.array(z.number().int()).max(32),
  trays: z.array(normalizedTraySchema).max(32),
  activeJob: normalizedActiveJobSchema.nullable(),
});

export type NormalizedBambuReport = z.infer<typeof normalizedBambuReportSchema>;

function toFiniteNum(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

function normalizeGcodeState(raw: unknown): BambuGcodeState {
  if (typeof raw !== 'string') return 'UNKNOWN';
  const upper = raw.trim().toUpperCase();
  if ((BAMBU_GCODE_STATES as readonly string[]).includes(upper)) {
    return upper as BambuGcodeState;
  }
  return 'UNKNOWN';
}

function gcodeStateToAvailability(state: BambuGcodeState): PrinterAvailabilityStatus {
  switch (state) {
    case 'RUNNING':
    case 'PREPARE':
      return 'printing';
    case 'PAUSE':
      return 'paused';
    case 'FAILED':
      return 'error';
    case 'OFFLINE':
      return 'offline';
    default:
      return 'idle';
  }
}

function parseTrayObject(
  tray: Record<string, unknown>,
  params: {
    amsUnitIndex: number | null;
    location: SpoolLocation;
    defaultTrayId: number;
    remainEstimateEnabled: boolean;
    isAmsLite: boolean;
  },
): NormalizedTray {
  const rawTrayId = toFiniteNum(tray.id);
  const trayId = rawTrayId !== null ? Math.max(0, Math.min(255, Math.round(rawTrayId))) : params.defaultTrayId;
  const slotIndex =
    params.amsUnitIndex !== null
      ? Math.max(1, Math.min(16, params.amsUnitIndex * 4 + trayId + 1))
      : null;

  const trayType = typeof tray.tray_type === 'string' ? tray.tray_type.trim().slice(0, 40) : '';
  const subBrands =
    typeof tray.tray_sub_brands === 'string' ? tray.tray_sub_brands.trim().slice(0, 80) : '';
  const rawRemain = toFiniteNum(tray.remain);
  const rfidUid = normalizeBambuRfidUid(tray);
  const rawCols = Array.isArray(tray.cols) ? tray.cols : [];
  const parsedCols: string[] = [];
  for (const col of rawCols) {
    const h = normalizeBambuHex(col);
    if (h && !parsedCols.includes(h)) parsedCols.push(h);
  }
  const colourHex = normalizeBambuHex(tray.tray_color) || parsedCols[0] || '';
  const colourHexes =
    parsedCols.length > 0 ? parsedCols : colourHex ? [colourHex] : [];

  // Critical three-state remain check:
  // absent remain + empty tray_type => empty slot (NOT 0% remaining!).
  if (!trayType && rawRemain === null) {
    return {
      amsUnitIndex: params.amsUnitIndex,
      trayId,
      slotIndex,
      location: params.location,
      isEmpty: true,
      rfidUid: null,
      trayType: '',
      subBrands: '',
      materialCode: '',
      colourHex: '',
      colourHexes: [],
      nominalWeightG: null,
      remainPercent: null,
      estimatedGrams: null,
      remainReliabilityNote: 'Empty slot',
    };
  }

  // tray_weight of "0" or non-positive is common on non-Bambu spools — never multiply by 0.
  const rawWeight = toFiniteNum(tray.tray_weight);
  const nominalWeightG = rawWeight !== null && rawWeight > 0 ? rawWeight : null;

  let remainPercent: number | null = null;
  let estimatedGrams: number | null = null;
  let remainReliabilityNote = '';

  if (rawRemain === -1 || rawRemain === null) {
    remainReliabilityNote = 'Untagged / third-party spool (AMS % unavailable)';
  } else if (rawRemain >= 0 && rawRemain <= 100) {
    if (!params.remainEstimateEnabled) {
      remainReliabilityNote = 'AMS remaining estimate disabled on printer settings';
    } else if (params.isAmsLite) {
      remainReliabilityNote = 'AMS Lite reports static 100% — ignored for weight estimates';
    } else {
      remainPercent = Math.round(rawRemain);
      if (nominalWeightG !== null) {
        estimatedGrams = Math.round((nominalWeightG * remainPercent) / 100);
        remainReliabilityNote = 'AMS est. (~1% steps; may over-read 25–70 g vs scale)';
      } else {
        remainReliabilityNote = 'Nominal spool weight missing — % shown as low-filament hint only';
      }
    }
  } else {
    remainReliabilityNote = 'Invalid AMS remain value ignored';
  }

  return {
    amsUnitIndex: params.amsUnitIndex,
    trayId,
    slotIndex,
    location: params.location,
    isEmpty: false,
    rfidUid,
    trayType,
    subBrands,
    materialCode: trayType ? mapBambuTrayMaterialToCode(trayType, subBrands) : 'PLA_BASIC',
    colourHex,
    colourHexes,
    nominalWeightG,
    remainPercent,
    estimatedGrams,
    remainReliabilityNote,
  };
}

/**
 * Parses a raw Bambu Lab MQTT JSON status message (with or without outer `{ print: ... }`).
 * Strictly strips sensitive fields (ip, wifi, access_code, dev_id, serial).
 */
export function parseRawBambuMqttReport(
  printerCode: string,
  rawPayload: Record<string, unknown>,
  options?: {
    reportedAt?: string;
    isSimulated?: boolean;
    amsModel?: string | null;
    elapsedMinutes?: number | null;
    estimatedGrams?: number | null;
  },
): NormalizedBambuReport {
  const cleanCode = printerCode.trim().toUpperCase();
  const printObj =
    rawPayload.print && typeof rawPayload.print === 'object' && !Array.isArray(rawPayload.print)
      ? (rawPayload.print as Record<string, unknown>)
      : rawPayload;

  const gcodeState = normalizeGcodeState(printObj.gcode_state);
  const availabilityStatus = gcodeStateToAvailability(gcodeState);
  const homeFlag = toFiniteNum(printObj.home_flag);
  const remainEstimateEnabled = homeFlag !== null ? Boolean(Math.trunc(homeFlag) & 0x80) : true;
  const isAmsLite = (options?.amsModel ?? '').toLowerCase().includes('lite');
  const amsLocation: SpoolLocation = cleanCode === 'A1_MINI' ? 'a1_mini_ams' : 'x2d_ams';

  const trays: NormalizedTray[] = [];
  let amsHumidityLevel: number | null = null;
  let amsTempC: number | null = null;
  let amsDryTimeMinutes: number | null = null;

  const amsRoot =
    printObj.ams && typeof printObj.ams === 'object' && !Array.isArray(printObj.ams)
      ? (printObj.ams as Record<string, unknown>)
      : null;

  if (amsRoot && Array.isArray(amsRoot.ams)) {
    amsRoot.ams.forEach((unitRaw, fallbackIdx) => {
      if (!unitRaw || typeof unitRaw !== 'object' || Array.isArray(unitRaw)) return;
      const unit = unitRaw as Record<string, unknown>;
      const rawUnitId = toFiniteNum(unit.id);
      const amsUnitIndex = rawUnitId !== null ? Math.max(0, Math.min(16, Math.round(rawUnitId))) : fallbackIdx;

      if (amsHumidityLevel === null) {
        const hum = toFiniteNum(unit.humidity_raw ?? unit.humidity);
        if (hum !== null) amsHumidityLevel = Math.max(0, Math.min(100, hum));
      }
      if (amsTempC === null) {
        const t = toFiniteNum(unit.temp);
        if (t !== null) amsTempC = t;
      }
      if (amsDryTimeMinutes === null) {
        const dt = toFiniteNum(unit.dry_time);
        if (dt !== null && dt >= 0) amsDryTimeMinutes = Math.round(dt);
      }

      if (Array.isArray(unit.tray)) {
        unit.tray.forEach((trayRaw, trayIdx) => {
          if (!trayRaw || typeof trayRaw !== 'object' || Array.isArray(trayRaw)) return;
          trays.push(
            parseTrayObject(trayRaw as Record<string, unknown>, {
              amsUnitIndex,
              location: amsLocation,
              defaultTrayId: trayIdx,
              remainEstimateEnabled,
              isAmsLite,
            }),
          );
        });
      }
    });
  }

  if (printObj.vt_tray && typeof printObj.vt_tray === 'object' && !Array.isArray(printObj.vt_tray)) {
    const extTray = parseTrayObject(printObj.vt_tray as Record<string, unknown>, {
      amsUnitIndex: null,
      location: 'external_spool_holder',
      defaultTrayId: 254,
      remainEstimateEnabled: false,
      isAmsLite: false,
    });
    if (!extTray.isEmpty) {
      trays.push(extTray);
    }
  }

  const amsMapping: number[] = Array.isArray(printObj.ams_mapping)
    ? printObj.ams_mapping
        .map((v) => Number(v))
        .filter((n) => Number.isInteger(n))
        .slice(0, 32)
    : [];

  const taskId = typeof printObj.task_id === 'string' ? printObj.task_id.trim().slice(0, 120) : '';
  const subtaskName =
    typeof printObj.subtask_name === 'string'
      ? printObj.subtask_name.trim().slice(0, 160)
      : typeof printObj.gcode_file === 'string'
        ? printObj.gcode_file.trim().slice(0, 160)
        : '';

  const progressRaw = toFiniteNum(printObj.mc_percent);
  const progressPercent =
    progressRaw !== null ? Math.max(0, Math.min(100, Math.round(progressRaw))) : null;
  const remRaw = toFiniteNum(printObj.mc_remaining_time);
  const remainingMinutes = remRaw !== null && remRaw >= 0 ? Math.round(remRaw) : null;

  const hasJobIdentifier = Boolean(taskId || subtaskName);
  const isJobState =
    gcodeState === 'PREPARE' ||
    gcodeState === 'RUNNING' ||
    gcodeState === 'PAUSE' ||
    gcodeState === 'FINISH' ||
    gcodeState === 'FAILED';

  let activeJob: NormalizedActiveJob | null = null;
  if (hasJobIdentifier && (isJobState || gcodeState !== 'IDLE')) {
    const slug = (taskId || subtaskName)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    activeJob = {
      externalJobKey: `${cleanCode}:${slug || 'job'}`,
      taskId,
      subtaskName: subtaskName || `Print Job ${taskId}`,
      gcodeState,
      progressPercent,
      remainingMinutes,
      elapsedMinutes:
        typeof options?.elapsedMinutes === 'number' && Number.isFinite(options.elapsedMinutes) && options.elapsedMinutes >= 0
          ? Math.round(options.elapsedMinutes * 10) / 10
          : null,
      estimatedGrams:
        typeof options?.estimatedGrams === 'number' && Number.isFinite(options.estimatedGrams) && options.estimatedGrams >= 0
          ? Math.round(options.estimatedGrams * 10) / 10
          : null,
      amsMapping,
    };
  }

  const firmwareVersion =
    typeof printObj.ota_ver === 'string'
      ? printObj.ota_ver.trim().slice(0, 60)
      : typeof printObj.ver === 'string'
        ? printObj.ver.trim().slice(0, 60)
        : '';

  const reportedAt =
    options?.reportedAt && Number.isFinite(Date.parse(options.reportedAt))
      ? new Date(Date.parse(options.reportedAt)).toISOString()
      : new Date().toISOString();

  return {
    printerCode: cleanCode,
    reportedAt,
    isSimulated: Boolean(options?.isSimulated),
    firmwareVersion,
    gcodeState,
    availabilityStatus,
    remainEstimateEnabled,
    isAmsLite,
    progressPercent,
    remainingMinutes,
    nozzleTempC: toFiniteNum(printObj.nozzle_temper),
    bedTempC: toFiniteNum(printObj.bed_temper),
    chamberTempC: toFiniteNum(printObj.chamber_temper ?? printObj.ctc_temper),
    amsHumidityLevel,
    amsTempC,
    amsDryTimeMinutes,
    amsMapping,
    trays,
    activeJob,
  };
}

export const bambuSyncPushSchema = z.union([
  z.object({
    report: normalizedBambuReportSchema,
  }),
  z.object({
    printerCode: z.string().trim().min(1).max(40),
    rawReport: z.record(z.string(), z.unknown()),
    reportedAt: z.string().trim().max(60).optional(),
    isSimulated: z.boolean().optional(),
    elapsedMinutes: z.number().min(0).max(100000).nullable().optional(),
    estimatedGrams: z.number().min(0).max(25000).nullable().optional(),
  }),
]);

export const bambuSyncErrorSchema = z.object({
  printerCode: z.string().trim().min(1).max(40),
  errorMessage: z.string().trim().min(1).max(300),
  reportedAt: z.string().trim().max(60).optional(),
});

export const bridgeTokenCreateSchema = z.object({
  label: z.string().trim().min(2).max(80),
});

export const adminSimulateSyncSchema = z.object({
  printerCode: z.string().trim().min(1).max(40),
  scenario: z.enum([
    'ams_loaded',
    'spool_removed',
    'print_running',
    'print_completed',
    'print_failed',
    'stale_reading',
    'sync_error',
  ]),
});

export const linkSlotSpoolSchema = z.object({
  spoolId: z.number().int().positive(),
  amsSlot: z.number().int().min(1).max(16).nullable().optional(),
  location: z.enum(SPOOL_LOCATIONS).optional(),
});

export const reconcilePrintJobSchema = z.object({
  classification: z.enum(['business', 'personal', 'failed']),
  quoteId: z.number().int().positive().nullable().optional(),
  spoolId: z.number().int().positive().nullable().optional(),
  grams: z.number().min(0).max(25000).optional(),
  actualDurationMinutes: z.number().min(0).max(100000).optional(),
  skipFilamentDeduction: z.boolean().optional(),
  notes: z.string().trim().max(500).optional().default(''),
});

export const manualPrintJobCreateSchema = z.object({
  printerId: z.number().int().positive(),
  classification: z.enum(['business', 'personal', 'failed']),
  quoteId: z.number().int().positive().nullable().optional(),
  subtaskName: z.string().trim().min(1).max(160),
  spoolId: z.number().int().positive().nullable().optional(),
  grams: z.number().min(0).max(25000).optional(),
  durationMinutes: z.number().min(0).max(100000).default(60),
  notes: z.string().trim().max(500).optional().default(''),
});

export const adminPrinterUpdateSchema = z.object({
  availabilityStatus: z.enum(PRINTER_AVAILABILITY_STATUSES).optional(),
  notes: z.string().trim().max(1000).optional(),
  amsModel: z.string().trim().max(80).nullable().optional(),
  wattsEstimate: z.number().int().min(10).max(5000).optional(),
  operatingHours: z.number().min(0).max(100000).optional(),
  purchaseCostCents: z.number().int().min(0).max(50_000_000).optional(),
  usefulHours: z.number().int().min(1).max(100_000).optional(),
  residualValueCents: z.number().int().min(0).max(50_000_000).optional(),
});
