import { unzipSync } from 'fflate';
import type { QuotePlateInput } from './pricing.ts';
import { inspectZipCentralDirectory } from './files.ts';

export type SlicerFileFormat =
  | 'bambu_sliced_3mf'
  | 'bambu_unsliced_3mf'
  | 'gcode'
  | 'geometry_only'
  | 'unknown';

export interface ConfiguredFilamentHint {
  index: number;
  type: string;
  materialCode: string;
  settingsId?: string;
  colourHex?: string;
  density?: number;
}

export interface ParsedSlicerMetadata {
  slicerApp?: string;
  slicerVersion?: string;
  printerModel?: string;
  printerSettingsId?: string;
  printSettingsId?: string;
  layerHeightMm?: number;
  infillDensity?: string;
  wallLoops?: number;
  supportEnabled?: boolean;
  faceCount?: number;
  configuredFilaments: ConfiguredFilamentHint[];
}

export interface ParsedPlateDetail {
  index: number;
  name: string;
  printTimeSeconds: number;
  printTimeMinutes: number;
  reportedWeightGrams: number | null;
  filaments: Array<{
    id: string;
    materialCode: string;
    rawType: string;
    colourHex?: string;
    usedGrams: number;
    usedMeters?: number;
  }>;
}

export interface SlicerParseResult {
  fileFormat: SlicerFileFormat;
  hasSlicingStats: boolean;
  plates: QuotePlateInput[];
  plateDetails: ParsedPlateDetail[];
  metadata: ParsedSlicerMetadata;
  thumbnailBytes?: Uint8Array;
  warnings: string[];
  message: string;
  error?: string;
}

const MAX_METADATA_ENTRY_BYTES = 16 * 1024 * 1024; // 16 MiB cap per extracted entry
const textDecoder = new TextDecoder('utf-8', { fatal: false });

export function normalizeHexColour(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) return `#${cleaned.toUpperCase()}`;
  if (/^[0-9a-fA-F]{8}$/.test(cleaned)) return `#${cleaned.slice(0, 6).toUpperCase()}`; // strip AA alpha
  return undefined;
}

export function mapBambuMaterialToCode(typeStr: string, settingsId?: string): string {
  const t = (typeStr || '').trim().toUpperCase();
  const s = (settingsId || '').trim().toUpperCase();
  const combined = `${t} ${s}`;

  if (combined.includes('PAHT-CF') || combined.includes('PA6-CF') || combined.includes('PA12-CF') || combined.includes('PA-CF') || combined.includes('NYLON-CF') || (combined.includes('PA6') && combined.includes('CF'))) {
    return 'PA_CF';
  }
  if (combined.includes('PETG-CF') || combined.includes('PETG CF') || (t === 'PETG' && s.includes('CF'))) {
    return 'PETG_CF';
  }
  if (combined.includes('PLA-CF') || combined.includes('PLA CF') || (t === 'PLA' && s.includes('CF'))) {
    return 'PLA_CF';
  }
  if (t.includes('TPU') || s.includes('TPU')) return 'TPU';
  if (t === 'PC' || t.startsWith('PC-') || s.includes('POLYCARBONATE') || /\bPC\b/.test(s)) return 'PC';
  if (t.includes('ASA') || s.includes('ASA')) return 'ASA';
  if (t.includes('ABS') || s.includes('ABS')) return 'ABS';
  if (t.includes('PETG') || s.includes('PETG')) {
    if (combined.includes('TRANSLUCENT')) return 'PETG_TRANSLUCENT';
    return 'PETG_BASIC_HF';
  }
  if (t.includes('PLA') || s.includes('PLA')) {
    if (combined.includes('SILK')) return 'PLA_SILK';
    if (combined.includes('MATTE')) return 'PLA_MATTE';
    return 'PLA_BASIC';
  }
  return 'PLA_BASIC';
}

function parseXmlAttrs(tagAttrs: string): Record<string, string> {
  const out: Record<string, string> = {};
  const attrRe = /([A-Za-z0-9_:-]+)\s*=\s*"([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(tagAttrs)) !== null) {
    out[m[1]!] = m[2]!;
  }
  return out;
}

function asStringArray(val: unknown): string[] {
  if (Array.isArray(val)) return val.map((v) => String(v));
  if (typeof val === 'string' && val.trim()) return [val.trim()];
  return [];
}

function extractConfiguredFilaments(
  projectSettings?: Record<string, unknown>,
): ConfiguredFilamentHint[] {
  if (!projectSettings) return [];
  const types = asStringArray(projectSettings.filament_type);
  const colours = asStringArray(projectSettings.filament_colour);
  const settingsIds = asStringArray(projectSettings.filament_settings_id);
  const densities = asStringArray(projectSettings.filament_density);

  const count = Math.max(types.length, colours.length, settingsIds.length);
  const out: ConfiguredFilamentHint[] = [];
  for (let i = 0; i < count; i++) {
    const type = types[i] ?? 'PLA';
    const settingsId = settingsIds[i];
    const densityNum = densities[i] !== undefined ? Number(densities[i]) : undefined;
    out.push({
      index: i + 1,
      type,
      materialCode: mapBambuMaterialToCode(type, settingsId),
      settingsId: settingsId || undefined,
      colourHex: normalizeHexColour(colours[i]),
      density: densityNum && Number.isFinite(densityNum) ? densityNum : undefined,
    });
  }
  return out;
}

function parsePlateNamesFromModelSettings(xml?: string): Map<number, string> {
  const names = new Map<number, string>();
  if (!xml) return names;
  const plateRe = /<plate\b[^>]*>([\s\S]*?)<\/plate>/gi;
  let m: RegExpExecArray | null;
  while ((m = plateRe.exec(xml)) !== null) {
    const block = m[1]!;
    const idMatch = /<metadata\s+key="plater_id"\s+value="(\d+)"/i.exec(block);
    const nameMatch = /<metadata\s+key="plater_name"\s+value="([^"]*)"/i.exec(block);
    if (idMatch) {
      const id = Number(idMatch[1]);
      if (nameMatch && nameMatch[1]!.trim()) {
        names.set(id, nameMatch[1]!.trim());
      }
    }
  }
  return names;
}

function extractTotalFaceCountFromModelSettings(xml?: string): number | undefined {
  if (!xml) return undefined;
  let total = 0;
  let found = false;
  const re = /<metadata\s+face_count="(\d+)"/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    total += Number(m[1]);
    found = true;
  }
  if (!found) {
    const statRe = /<mesh_stat\b[^>]*face_count="(\d+)"/gi;
    while ((m = statRe.exec(xml)) !== null) {
      total += Number(m[1]);
      found = true;
    }
  }
  return found ? total : undefined;
}

export function parseBambuSliceInfoXml(
  xml: string,
  projectSettings?: Record<string, unknown>,
  modelSettingsXml?: string,
): {
  plates: QuotePlateInput[];
  plateDetails: ParsedPlateDetail[];
  metadata: ParsedSlicerMetadata;
  warnings: string[];
} {
  const warnings: string[] = [];
  const configuredFilaments = extractConfiguredFilaments(projectSettings);
  const plateNames = parsePlateNamesFromModelSettings(modelSettingsXml);

  let slicerApp: string | undefined;
  let slicerVersion: string | undefined;
  const headerItemRe = /<header_item\b([^>]*?)\/>/gi;
  let hm: RegExpExecArray | null;
  while ((hm = headerItemRe.exec(xml)) !== null) {
    const attrs = parseXmlAttrs(hm[1]!);
    if (attrs.key === 'X-BBL-Client-Type') slicerApp = attrs.value;
    if (attrs.key === 'X-BBL-Client-Version') slicerVersion = attrs.value;
  }

  const plateDetails: ParsedPlateDetail[] = [];
  const plates: QuotePlateInput[] = [];
  const plateBlockRe = /<plate\b[^>]*>([\s\S]*?)<\/plate>/gi;
  let pm: RegExpExecArray | null;
  let fallbackIdx = 1;

  while ((pm = plateBlockRe.exec(xml)) !== null) {
    const block = pm[1]!;
    const meta: Record<string, string> = {};
    const metaRe = /<metadata\b([^>]*?)\/>/gi;
    let mm: RegExpExecArray | null;
    while ((mm = metaRe.exec(block)) !== null) {
      const attrs = parseXmlAttrs(mm[1]!);
      if (attrs.key && attrs.value !== undefined) {
        meta[attrs.key] = attrs.value;
      }
    }

    const index = Number(meta.index ?? fallbackIdx);
    fallbackIdx += 1;
    const predictionSec = Number(meta.prediction ?? 0);
    const printTimeSeconds = Number.isFinite(predictionSec) && predictionSec > 0 ? predictionSec : 0;
    const printTimeMinutes = Math.round((printTimeSeconds / 60) * 100) / 100;
    const weightNum = meta.weight !== undefined ? Number(meta.weight) : NaN;
    const reportedWeightGrams = Number.isFinite(weightNum) && weightNum >= 0 ? Math.round(weightNum * 100) / 100 : null;

    const plateFilaments: ParsedPlateDetail['filaments'] = [];
    const filRe = /<filament\b([^>]*?)\/>/gi;
    let fm: RegExpExecArray | null;
    while ((fm = filRe.exec(block)) !== null) {
      const attrs = parseXmlAttrs(fm[1]!);
      const id = attrs.id || String(plateFilaments.length + 1);
      const idNum = Number(id);
      const hint = configuredFilaments.find((f) => f.index === idNum);
      const rawType = attrs.type || hint?.type || 'PLA';
      const usedG = Number(attrs.used_g ?? 0);
      const usedM = attrs.used_m !== undefined ? Number(attrs.used_m) : undefined;
      if (!Number.isFinite(usedG) || usedG <= 0) continue;

      plateFilaments.push({
        id,
        materialCode: mapBambuMaterialToCode(rawType, hint?.settingsId),
        rawType,
        colourHex: normalizeHexColour(attrs.color) ?? hint?.colourHex,
        usedGrams: Math.round(usedG * 100) / 100,
        usedMeters: usedM !== undefined && Number.isFinite(usedM) ? Math.round(usedM * 100) / 100 : undefined,
      });
    }

    const sumUsedG = plateFilaments.reduce((acc, f) => acc + f.usedGrams, 0);
    if (reportedWeightGrams !== null && plateFilaments.length > 0) {
      const tolerance = Math.max(1, reportedWeightGrams * 0.02);
      if (Math.abs(sumUsedG - reportedWeightGrams) > tolerance) {
        warnings.push(
          `Plate ${index}: sum of filament entries (${sumUsedG.toFixed(1)} g) differs from reported plate weight (${reportedWeightGrams.toFixed(1)} g). Using per-filament used_g totals to avoid double-counting.`,
        );
      }
    }

    // If Bambu wrote weight but no per-filament entries, fall back to a single line item
    if (plateFilaments.length === 0 && reportedWeightGrams !== null && reportedWeightGrams > 0) {
      const primary = configuredFilaments[0];
      plateFilaments.push({
        id: '1',
        materialCode: primary?.materialCode ?? 'PLA_BASIC',
        rawType: primary?.type ?? 'PLA',
        colourHex: primary?.colourHex,
        usedGrams: reportedWeightGrams,
      });
    }

    const name = meta.plater_name?.trim() || plateNames.get(index) || `Plate ${index}`;
    plateDetails.push({
      index,
      name,
      printTimeSeconds,
      printTimeMinutes,
      reportedWeightGrams,
      filaments: plateFilaments,
    });

    if (plateFilaments.length > 0 || printTimeMinutes > 0) {
      plates.push({
        name,
        copies: 1,
        quantitiesAlreadyMultiplied: true,
        printTimeMinutes: Math.max(0, Math.round(printTimeMinutes)),
        filaments:
          plateFilaments.length > 0
            ? plateFilaments.map((f) => ({
                materialCode: f.materialCode,
                colourName: f.colourHex ? `${f.rawType} ${f.colourHex}` : f.rawType,
                totalGrams: f.usedGrams,
              }))
            : [
                {
                  materialCode: configuredFilaments[0]?.materialCode ?? 'PLA_BASIC',
                  totalGrams: 0,
                },
              ],
      });
    }
  }

  const layerHeightRaw = projectSettings?.layer_height;
  const layerHeightMm =
    layerHeightRaw !== undefined && Number.isFinite(Number(layerHeightRaw))
      ? Number(layerHeightRaw)
      : undefined;
  const wallLoopsRaw = projectSettings?.wall_loops;
  const wallLoops =
    wallLoopsRaw !== undefined && Number.isFinite(Number(wallLoopsRaw))
      ? Number(wallLoopsRaw)
      : undefined;
  const supportRaw = projectSettings?.enable_support;
  const supportEnabled =
    supportRaw === 1 || supportRaw === '1' || supportRaw === true || supportRaw === 'true'
      ? true
      : supportRaw === 0 || supportRaw === '0' || supportRaw === false || supportRaw === 'false'
        ? false
        : undefined;

  return {
    plates,
    plateDetails,
    metadata: {
      slicerApp: slicerApp === 'slicer' ? 'Bambu Studio' : slicerApp,
      slicerVersion,
      printerModel: typeof projectSettings?.printer_model === 'string' ? projectSettings.printer_model : undefined,
      printerSettingsId:
        typeof projectSettings?.printer_settings_id === 'string' ? projectSettings.printer_settings_id : undefined,
      printSettingsId:
        typeof projectSettings?.print_settings_id === 'string' ? projectSettings.print_settings_id : undefined,
      layerHeightMm,
      infillDensity:
        typeof projectSettings?.sparse_infill_density === 'string'
          ? projectSettings.sparse_infill_density
          : undefined,
      wallLoops,
      supportEnabled,
      faceCount: extractTotalFaceCountFromModelSettings(modelSettingsXml),
      configuredFilaments,
    },
    warnings,
  };
}

export function parseDurationTextToMinutes(text: string): number | null {
  const clean = text.trim().replace(/(\d[dhm])(?=\d)/gi, '$1 ');
  if (!clean) return null;

  let totalMinutes = 0;
  let matched = false;

  const dMatch = /(\d+)\s*d(?:ays?)?\b/i.exec(clean);
  if (dMatch) {
    totalMinutes += Number(dMatch[1]) * 1440;
    matched = true;
  }
  const hMatch = /(\d+)\s*h(?:ours?|rs?)?\b/i.exec(clean);
  if (hMatch) {
    totalMinutes += Number(hMatch[1]) * 60;
    matched = true;
  }
  const mMatch = /(\d+)\s*m(?:in(?:utes?|s)?)?\b/i.exec(clean);
  if (mMatch) {
    totalMinutes += Number(mMatch[1]);
    matched = true;
  }
  const sMatch = /(\d+)\s*s(?:ec(?:onds?|s)?)?\b/i.exec(clean);
  if (sMatch) {
    totalMinutes += Number(sMatch[1]) / 60;
    matched = true;
  }
  if (!matched) {
    const colonMatch = /\b(\d{1,3}):([0-5]\d)(?::([0-5]\d))?\b/.exec(clean);
    if (colonMatch) {
      totalMinutes =
        Number(colonMatch[1]) * 60 +
        Number(colonMatch[2]) +
        (colonMatch[3] ? Number(colonMatch[3]) / 60 : 0);
      matched = true;
    }
  }
  if (!matched || totalMinutes <= 0) return null;
  return Math.round(totalMinutes);
}

export function parseBambuGcodeText(text: string): SlicerParseResult {
  const warnings: string[] = [];
  let printTimeMinutes = 0;
  let totalWeightG: number | null = null;
  let perFilamentWeights: number[] = [];
  let filamentTypes: string[] = [];
  let filamentColours: string[] = [];
  let printerModel: string | undefined;

  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line.startsWith(';')) continue;
    const content = line.slice(1).trim();

    // Bambu puts model time and total time on the same comment line.
    const duration = /(?:^|;)\s*(?:total estimated time|estimated printing time|total print time|total time)(?:\s*\([^)]*\))?\s*[:=]\s*([^;]+)/i.exec(content);
    if (duration) {
      printTimeMinutes = parseDurationTextToMinutes(duration[1]!) ?? printTimeMinutes;
    } else if (/^total filament weight\s*\[g\]\s*[:=]/i.test(content)) {
      const val = Number(content.split(/[:=]/).pop()?.trim());
      if (Number.isFinite(val) && val > 0) totalWeightG = Math.round(val * 100) / 100;
    } else if (/^filament used\s*\[g\]\s*=/i.test(content)) {
      const rhs = content.split('=').slice(1).join('=');
      perFilamentWeights = rhs
        .split(/[;,]/)
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n));
    } else if (/^filament_type\s*=/i.test(content)) {
      filamentTypes = content
        .split('=')
        .slice(1)
        .join('=')
        .split(/[;,]/)
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (/^filament_colour\s*=/i.test(content)) {
      filamentColours = content
        .split('=')
        .slice(1)
        .join('=')
        .split(/[;,]/)
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (/^printer_model\s*=/i.test(content)) {
      printerModel = content.split('=').slice(1).join('=').trim() || undefined;
    }
  }

  const filaments: ParsedPlateDetail['filaments'] = [];
  const usedList = perFilamentWeights.filter((w) => w > 0);
  if (usedList.length > 0) {
    perFilamentWeights.forEach((w, idx) => {
      if (w <= 0) return;
      const rawType = filamentTypes[idx] ?? filamentTypes[0] ?? 'PLA';
      const colourHex = normalizeHexColour(filamentColours[idx]);
      filaments.push({
        id: String(idx + 1),
        materialCode: mapBambuMaterialToCode(rawType),
        rawType,
        colourHex,
        usedGrams: Math.round(w * 100) / 100,
      });
    });
  } else if (totalWeightG !== null && totalWeightG > 0) {
    const rawType = filamentTypes[0] ?? 'PLA';
    filaments.push({
      id: '1',
      materialCode: mapBambuMaterialToCode(rawType),
      rawType,
      colourHex: normalizeHexColour(filamentColours[0]),
      usedGrams: totalWeightG,
    });
  }

  const sumUsedG = filaments.reduce((acc, f) => acc + f.usedGrams, 0);
  if (totalWeightG !== null && filaments.length > 0) {
    const tol = Math.max(1, totalWeightG * 0.02);
    if (Math.abs(sumUsedG - totalWeightG) > tol) {
      warnings.push(
        `G-code per-filament sum (${sumUsedG.toFixed(1)} g) differs from total filament weight (${totalWeightG.toFixed(1)} g).`,
      );
    }
  }

  if (!printTimeMinutes) warnings.push('No total time found. Enter the full print time before pricing.');
  if (!filaments.length) warnings.push('No filament weight found. Enter grams before pricing.');
  const hasStats = printTimeMinutes > 0 || filaments.length > 0;
  const plates: QuotePlateInput[] = hasStats
    ? [
        {
          name: 'Plate 1',
          copies: 1,
          quantitiesAlreadyMultiplied: true,
          printTimeMinutes,
          filaments:
            filaments.length > 0
              ? filaments.map((f) => ({
                  materialCode: f.materialCode,
                  colourName: f.colourHex ? `${f.rawType} ${f.colourHex}` : f.rawType,
                  totalGrams: f.usedGrams,
                }))
              : [{ materialCode: 'PLA_BASIC', totalGrams: 0 }],
        },
      ]
    : [];

  return {
    fileFormat: hasStats ? 'gcode' : 'unknown',
    hasSlicingStats: hasStats,
    plates,
    plateDetails: hasStats
      ? [
          {
            index: 1,
            name: 'Plate 1',
            printTimeSeconds: printTimeMinutes * 60,
            printTimeMinutes,
            reportedWeightGrams: totalWeightG ?? (sumUsedG > 0 ? sumUsedG : null),
            filaments,
          },
        ]
      : [],
    metadata: {
      printerModel,
      configuredFilaments: filamentTypes.map((type, idx) => ({
        index: idx + 1,
        type,
        materialCode: mapBambuMaterialToCode(type),
        colourHex: normalizeHexColour(filamentColours[idx]),
      })),
    },
    warnings,
    message: hasStats
      ? `One plate only: ${sumUsedG.toFixed(2)} g · ${printTimeMinutes ? printTimeMinutes + ' min' : 'time missing'}. For multiple plates select all G-code files together.`
      : 'No Bambu/Orca slicing statistics comments found in this G-code file.',
  };
}

export function parseSlicerFile(filename: string, bytes: Uint8Array): SlicerParseResult {
  const lower = filename.trim().toLowerCase();
  if (lower.endsWith('.gcode')) {
    return parseBambuGcodeText(textDecoder.decode(bytes));
  }
  if (lower.endsWith('.stl') || lower.endsWith('.obj') || lower.endsWith('.step') || lower.endsWith('.stp')) {
    return {
      fileFormat: 'geometry_only',
      hasSlicingStats: false,
      plates: [],
      plateDetails: [],
      metadata: { configuredFilaments: [] },
      warnings: [],
      message: 'Geometry-only file — slice it in Bambu Studio and drop the exported .gcode.3mf or paste a screenshot.',
    };
  }
  if (!lower.endsWith('.3mf')) {
    return {
      fileFormat: 'unknown',
      hasSlicingStats: false,
      plates: [],
      plateDetails: [],
      metadata: { configuredFilaments: [] },
      warnings: [],
      message: 'Unsupported file format for slicing statistics.',
      error: 'Unsupported file format.',
    };
  }

  const zipCheck = inspectZipCentralDirectory(bytes);
  if (!zipCheck.valid) {
    return {
      fileFormat: 'unknown',
      hasSlicingStats: false,
      plates: [],
      plateDetails: [],
      metadata: { configuredFilaments: [] },
      warnings: [],
      message: zipCheck.error ?? 'Invalid 3MF archive.',
      error: zipCheck.error ?? 'Invalid 3MF archive.',
    };
  }

  // Selective decompression: NEVER decompress giant 3D/Objects/*.model XML meshes here.
  let skippedGcode = false;
  let extracted: Record<string, Uint8Array>;
  try {
    extracted = unzipSync(bytes, {
      filter(file) {
        const name = file.name.toLowerCase();
        if (file.originalSize > MAX_METADATA_ENTRY_BYTES) {
          if (!zipCheck.hasSliceInfo && name.startsWith('metadata/') && name.endsWith('.gcode')) skippedGcode = true;
          return false;
        }
        return (
          name === 'metadata/slice_info.config' ||
          name === 'metadata/project_settings.config' ||
          name === 'metadata/model_settings.config' ||
          name === 'metadata/plate_1.png' ||
          (name.endsWith('.gcode') && name.startsWith('metadata/') && !zipCheck.hasSliceInfo)
        );
      },
    });
  } catch (err) {
    return {
      fileFormat: 'unknown',
      hasSlicingStats: false,
      plates: [],
      plateDetails: [],
      metadata: { configuredFilaments: [] },
      warnings: [],
      message: 'Failed to unpack 3MF metadata.',
      error: err instanceof Error ? err.message : 'ZIP extraction failed.',
    };
  }

  const byLower = new Map<string, Uint8Array>();
  for (const [k, v] of Object.entries(extracted)) {
    byLower.set(k.toLowerCase(), v);
  }

  let projectSettings: Record<string, unknown> | undefined;
  const projBytes = byLower.get('metadata/project_settings.config');
  if (projBytes) {
    try {
      const parsed = JSON.parse(textDecoder.decode(projBytes));
      if (parsed && typeof parsed === 'object') {
        projectSettings = parsed as Record<string, unknown>;
      }
    } catch {
      // Ignore malformed JSON config
    }
  }

  const modelSettingsXml = byLower.get('metadata/model_settings.config')
    ? textDecoder.decode(byLower.get('metadata/model_settings.config')!)
    : undefined;
  const thumbnailBytes = byLower.get('metadata/plate_1.png');

  const sliceInfoBytes = byLower.get('metadata/slice_info.config');
  if (sliceInfoBytes) {
    const sliceXml = textDecoder.decode(sliceInfoBytes);
    const parsed = parseBambuSliceInfoXml(sliceXml, projectSettings, modelSettingsXml);
    if (parsed.plateDetails.length > 0 && (parsed.plates.some((p) => p.printTimeMinutes > 0) || parsed.plates.some((p) => p.filaments.some((f) => (f.totalGrams ?? 0) > 0)))) {
      if (parsed.plates.length !== parsed.plateDetails.length) throw new Error('Some plates lack slicing data. Slice all plates before exporting.');
      return {
        fileFormat: 'bambu_sliced_3mf',
        hasSlicingStats: true,
        plates: parsed.plates,
        plateDetails: parsed.plateDetails,
        metadata: parsed.metadata,
        thumbnailBytes,
        warnings: parsed.warnings,
        message: `Extracted exact slicing stats for ${parsed.plateDetails.length} plate(s) from Bambu Studio sliced .3mf.`,
      };
    }

    // Unsliced Bambu Studio project (.3mf without <plate> slicing output)
    const hints = parsed.metadata;
    const hintParts: string[] = [];
    if (hints.printerModel) hintParts.push(hints.printerModel);
    if (hints.printSettingsId) hintParts.push(hints.printSettingsId);
    if (hints.faceCount) hintParts.push(`${hints.faceCount.toLocaleString('en-CA')} faces`);
    if (hints.configuredFilaments.length > 0) {
      hintParts.push(`${hints.configuredFilaments.length} configured filament(s)`);
    }
    return {
      fileFormat: 'bambu_unsliced_3mf',
      hasSlicingStats: false,
      plates: [],
      plateDetails: [],
      metadata: hints,
      thumbnailBytes,
      warnings: [
        'This .3mf is an unsliced project file — Bambu Studio has not written plate print time or filament grams into Metadata/slice_info.config.',
      ],
      message:
        `Unsliced Bambu project detected${hintParts.length > 0 ? ` (${hintParts.join(' · ')})` : ''}. Slice in Bambu Studio and choose File → Export → Export plate sliced file (.gcode.3mf), or paste a screenshot of the slicing summary.`,
    };
  }

  // Fallback: check embedded .gcode if slice_info wasn't present
  if (skippedGcode) throw new Error('A plate exceeds the archive import limit. Select the individual G-code files together.');
  const embedded = [...byLower.entries()].filter(([key]) => key.endsWith('.gcode'))
    .sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }));
  if (embedded.length) {
    const parts = embedded.map(([, bytes]) => parseBambuGcodeText(textDecoder.decode(bytes)));
    if (parts.some(part => !part.hasSlicingStats)) throw new Error('Incomplete G-code archive. Export all sliced plates again.');
    return {
      ...parts[0]!, fileFormat: 'bambu_sliced_3mf', thumbnailBytes,
      plates: parts.map((part, i) => ({ ...part.plates[0]!, name: `Plate ${i + 1}` })),
      plateDetails: parts.map((part, i) => ({ ...part.plateDetails[0]!, index: i + 1, name: `Plate ${i + 1}` })),
      warnings: parts.flatMap(part => part.warnings),
      message: `Read ${parts.length} embedded G-code plate(s). Verify the totals against Bambu Studio.`,
    };
  }

  return {
    fileFormat: 'bambu_unsliced_3mf',
    hasSlicingStats: false,
    plates: [],
    plateDetails: [],
    metadata: {
      configuredFilaments: extractConfiguredFilaments(projectSettings),
      faceCount: extractTotalFaceCountFromModelSettings(modelSettingsXml),
    },
    thumbnailBytes,
    warnings: ['No slicing statistics found inside this 3MF file.'],
    message:
      'No slicing stats found in this .3mf. Slice in Bambu Studio and export a .gcode.3mf file, paste a screenshot, or enter values manually.',
  };
}

export interface CustomerMaterialRequest {
  materialCode: string;
  colourName?: string | null;
  productId?: number | null;
}

export interface CatalogueSwatchHint {
  id: number;
  manufacturer?: string;
  materialCode: string;
  colourName: string;
  swatchHex?: string | null;
  swatchHexes?: string[] | null;
}

export interface MappedFilamentMatch {
  customerIndex: number | null;
  materialCode: string;
  colourName: string;
  productId: number | null;
  matchReason:
    | 'hex_match'
    | 'position_match'
    | 'material_match'
    | 'fallback_position'
    | 'unmatched';
}

function extractHexFromText(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const direct = normalizeHexColour(raw);
  if (direct) return direct;
  const embedded = /#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/.exec(raw);
  if (embedded) return normalizeHexColour(embedded[1]);
  return undefined;
}

/**
 * Matches parsed slicer/OCR filament entries to customer-requested material rows 1-to-1
 * without ever reusing a customer row index (P1-4).
 * Priority:
 * 1) Exact hex colour match (alpha stripped) with same materialCode
 * 2) Same filament index unused + same materialCode
 * 3) Next unused customer row matching materialCode
 * 4) If isGenericFallback (e.g. OCR), preserve unused customer item at the same index
 */
export function mapParsedFilamentsToCustomerRequest(
  parsedFilaments: ReadonlyArray<{
    materialCode: string;
    colourHex?: string | null;
    colourName?: string | null;
  }>,
  customerMaterials: ReadonlyArray<CustomerMaterialRequest>,
  catalogueSwatches: ReadonlyArray<CatalogueSwatchHint> = [],
  options?: { isGenericFallback?: boolean },
): MappedFilamentMatch[] {
  const usedIndices = new Set<number>();
  const swatchByProductId = new Map<number, CatalogueSwatchHint>();
  for (const sw of catalogueSwatches) {
    swatchByProductId.set(sw.id, sw);
  }

  const getCustomerHexes = (cust: CustomerMaterialRequest): Set<string> => {
    const out = new Set<string>();
    const fromColour = extractHexFromText(cust.colourName);
    if (fromColour) out.add(fromColour);
    if (typeof cust.productId === 'number' && cust.productId > 0) {
      const sw = swatchByProductId.get(cust.productId);
      if (sw) {
        const primary = normalizeHexColour(sw.swatchHex);
        if (primary) out.add(primary);
        if (Array.isArray(sw.swatchHexes)) {
          for (const h of sw.swatchHexes) {
            const nh = normalizeHexColour(h);
            if (nh) out.add(nh);
          }
        }
      }
    }
    return out;
  };

  const isGenericMaterialLabel = (label: string, matCode: string): boolean => {
    const upper = label.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');
    if (!upper) return true;
    const matNorm = matCode.toUpperCase();
    if (upper === matNorm) return true;
    return [
      'PLA',
      'PLA_BASIC',
      'PLA_MATTE',
      'PLA_SILK',
      'PLA_CF',
      'PETG',
      'PETG_BASIC',
      'PETG_HF',
      'PETG_TRANSLUCENT',
      'PETG_CF',
      'ABS',
      'ASA',
      'TPU',
      'TPU_95A',
      'PC',
      'PA',
      'PA_CF',
      'PA6_CF',
      'PA12_CF',
      'PAHT_CF',
      'MATERIAL',
    ].includes(upper);
  };

  const buildMatchedColourLabel = (
    parsedColourName: string,
    matCode: string,
    cust: CustomerMaterialRequest,
  ): string => {
    const trimmed = parsedColourName.trim();
    const isReplaceable =
      !trimmed ||
      /^#?[0-9a-fA-F]{6,8}$/.test(trimmed) ||
      /^[A-Za-z0-9_-]+\s+#[0-9a-fA-F]{6,8}$/.test(trimmed) ||
      isGenericMaterialLabel(trimmed, matCode);
    if (isReplaceable && cust.colourName?.trim()) {
      return cust.colourName.trim();
    }
    if (!isReplaceable) {
      return trimmed;
    }
    if (typeof cust.productId === 'number' && cust.productId > 0) {
      const sw = swatchByProductId.get(cust.productId);
      if (sw) {
        return sw.manufacturer ? `${sw.manufacturer} ${sw.colourName}` : sw.colourName;
      }
    }
    // A material-only slicer label must not trigger a colour-specific stock check.
    return isGenericMaterialLabel(trimmed, matCode) ? '' : trimmed;
  };

  const isGenericFallback = Boolean(options?.isGenericFallback);

  return parsedFilaments.map((f, fIdx) => {
    const parsedHex = normalizeHexColour(f.colourHex) ?? extractHexFromText(f.colourName);
    const rawColour = (f.colourName ?? '').trim();

    // 1. Exact hex colour match with same materialCode
    if (parsedHex) {
      const hexIdx = customerMaterials.findIndex((cust, idx) => {
        if (usedIndices.has(idx)) return false;
        if (cust.materialCode !== f.materialCode) return false;
        return getCustomerHexes(cust).has(parsedHex);
      });
      if (hexIdx !== -1) {
        usedIndices.add(hexIdx);
        const cust = customerMaterials[hexIdx]!;
        return {
          customerIndex: hexIdx,
          materialCode: f.materialCode,
          colourName: buildMatchedColourLabel(rawColour, f.materialCode, cust),
          productId: cust.productId && cust.productId > 0 ? cust.productId : null,
          matchReason: 'hex_match',
        };
      }
    }

    // 2. Same index fIdx unused + same materialCode
    if (
      fIdx < customerMaterials.length &&
      !usedIndices.has(fIdx) &&
      customerMaterials[fIdx]!.materialCode === f.materialCode
    ) {
      usedIndices.add(fIdx);
      const cust = customerMaterials[fIdx]!;
      return {
        customerIndex: fIdx,
        materialCode: f.materialCode,
        colourName: buildMatchedColourLabel(rawColour, f.materialCode, cust),
        productId: cust.productId && cust.productId > 0 ? cust.productId : null,
        matchReason: 'position_match',
      };
    }

    // 3. Next unused customer row matching materialCode
    const nextMatIdx = customerMaterials.findIndex(
      (cust, idx) => !usedIndices.has(idx) && cust.materialCode === f.materialCode,
    );
    if (nextMatIdx !== -1) {
      usedIndices.add(nextMatIdx);
      const cust = customerMaterials[nextMatIdx]!;
      return {
        customerIndex: nextMatIdx,
        materialCode: f.materialCode,
        colourName: buildMatchedColourLabel(rawColour, f.materialCode, cust),
        productId: cust.productId && cust.productId > 0 ? cust.productId : null,
        matchReason: 'material_match',
      };
    }

    // 4. Generic OCR fallback: preserve unused customer material/colour/product at fIdx
    if (isGenericFallback && fIdx < customerMaterials.length && !usedIndices.has(fIdx)) {
      usedIndices.add(fIdx);
      const cust = customerMaterials[fIdx]!;
      return {
        customerIndex: fIdx,
        materialCode: cust.materialCode,
        colourName: buildMatchedColourLabel(rawColour, cust.materialCode, cust),
        productId: cust.productId && cust.productId > 0 ? cust.productId : null,
        matchReason: 'fallback_position',
      };
    }

    return {
      customerIndex: null,
      materialCode: f.materialCode,
      colourName: isGenericMaterialLabel(rawColour, f.materialCode) ? '' : rawColour,
      productId: null,
      matchReason: 'unmatched',
    };
  });
}
