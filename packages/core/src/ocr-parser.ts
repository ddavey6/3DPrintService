import type { FilamentBreakdown, QuotePlateInput } from './pricing.ts';
import { mapBambuMaterialToCode, parseDurationTextToMinutes } from './slicer-parser.ts';

export interface ParsedScreenshotOcrResult {
  plates: QuotePlateInput[];
  breakdown: Partial<FilamentBreakdown>;
  totalGrams: number | null;
  totalPrintMinutes: number | null;
  detectedMaterials: Array<{
    slot?: number;
    label: string;
    materialCode: string;
    grams: number;
  }>;
  confidence: number | null;
  warnings: string[];
  rawText: string;
}

function parseWeightToGrams(valueStr: string, unitStr: string): number | null {
  const cleaned = valueStr.replace(/,/g, '').trim();
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0 || num > 50000) return null;
  const unit = unitStr.toLowerCase();
  if (unit === 'kg') return Math.round(num * 1000 * 100) / 100;
  return Math.round(num * 100) / 100;
}

function extractLabeledGrams(text: string, labelPattern: RegExp): number | null {
  const m = labelPattern.exec(text);
  if (!m) return null;
  return parseWeightToGrams(m[1]!, m[2]!);
}

export function parseBambuScreenshotOcrText(
  rawText: string,
  confidence: number | null = null,
): ParsedScreenshotOcrResult {
  const warnings: string[] = [];
  const normalized = rawText
    .replace(/\r\n/g, '\n')
    .replace(/[|]/g, ' ')
    .replace(/(\d)\s*,\s*(\d{1,2})\s*(g|kg)\b/gi, '$1.$2$3'); // common OCR comma-as-decimal quirk

  if (confidence !== null && confidence < 75) {
    warnings.push(
      `Low OCR confidence (${Math.round(confidence)}%). Carefully verify every number before approving the quote.`,
    );
  }

  // 1. Duration extraction (prefer labeled Total / Print / Estimated time lines)
  let totalPrintMinutes: number | null = null;
  const lines = normalized.split('\n').map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    if (/(total\s*time|print(?:ing)?\s*time|estimated\s*time|model\s*printing\s*time|time\b)/i.test(line)) {
      const m = parseDurationTextToMinutes(line);
      if (m !== null && (totalPrintMinutes === null || m > totalPrintMinutes)) {
        totalPrintMinutes = m;
      }
    }
  }
  if (totalPrintMinutes === null) {
    for (const line of lines) {
      if (/\b\d+\s*[dhm]\b/i.test(line) && !/\bmm\b/i.test(line)) {
        const m = parseDurationTextToMinutes(line);
        if (m !== null) {
          totalPrintMinutes = m;
          break;
        }
      }
    }
  }

  // 2. Breakdown components (never double-counted with Total)
  const breakdown: Partial<FilamentBreakdown> = {};
  const modelG = extractLabeledGrams(normalized, /\bmodel(?:\s+filament)?[^\d\n]{0,20}(\d+(?:\.\d+)?)\s*(kg|g)\b/i);
  const supportInterfaceG = extractLabeledGrams(
    normalized,
    /\bsupport\s+interface[^\d\n]{0,20}(\d+(?:\.\d+)?)\s*(kg|g)\b/i,
  );
  const supportG = extractLabeledGrams(
    normalized,
    /\bsupport(?!\s+interface)[^\d\n]{0,20}(\d+(?:\.\d+)?)\s*(kg|g)\b/i,
  );
  const flushedG = extractLabeledGrams(
    normalized,
    /\b(?:flushed|flush|purge[d]?)[^\d\n]{0,20}(\d+(?:\.\d+)?)\s*(kg|g)\b/i,
  );
  const towerG = extractLabeledGrams(
    normalized,
    /\b(?:prime\s+)?tower[^\d\n]{0,20}(\d+(?:\.\d+)?)\s*(kg|g)\b/i,
  );
  const brimG = extractLabeledGrams(normalized, /\bbrim[^\d\n]{0,20}(\d+(?:\.\d+)?)\s*(kg|g)\b/i);

  if (modelG !== null) breakdown.modelGrams = modelG;
  if (supportG !== null) breakdown.supportGrams = supportG;
  if (supportInterfaceG !== null) breakdown.supportInterfaceGrams = supportInterfaceG;
  if (flushedG !== null) breakdown.flushedGrams = flushedG;
  if (towerG !== null) breakdown.primeTowerGrams = towerG;
  if (brimG !== null) breakdown.brimGrams = brimG;

  const componentSum =
    (breakdown.modelGrams ?? 0) +
    (breakdown.supportGrams ?? 0) +
    (breakdown.supportInterfaceGrams ?? 0) +
    (breakdown.flushedGrams ?? 0) +
    (breakdown.primeTowerGrams ?? 0) +
    (breakdown.brimGrams ?? 0);

  // 3. Explicit Total filament grams
  let totalGrams =
    extractLabeledGrams(
      normalized,
      /\btotal\s*(?:filament)?(?:\s*weight)?[^\d\n]{0,20}(\d+(?:\.\d+)?)\s*(kg|g)\b/i,
    ) ??
    extractLabeledGrams(
      normalized,
      /\bfilament\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(kg|g)\b/i,
    );

  // 4. Per-filament rows (e.g. "1 PLA Basic 82.4g" or "2 PETG-CF 19.6 g")
  const detectedMaterials: ParsedScreenshotOcrResult['detectedMaterials'] = [];
  const matRowRe =
    /(?:^|\n)\s*(?:(\d{1,2})\s+)?((?:PLA|PETG|ABS|ASA|TPU|PC|PA)(?:[-\s]?(?:Basic|Matte|Silk|HF|Translucent|CF|GF|HT|6|12))*)[^\d\n]{0,20}(\d+(?:\.\d+)?)\s*(kg|g)\b/gi;
  let mr: RegExpExecArray | null;
  while ((mr = matRowRe.exec(normalized)) !== null) {
    const grams = parseWeightToGrams(mr[3]!, mr[4]!);
    if (!grams) continue;
    const label = mr[2]!.trim().replace(/\s+/g, ' ');
    detectedMaterials.push({
      slot: mr[1] ? Number(mr[1]) : undefined,
      label,
      materialCode: mapBambuMaterialToCode(label),
      grams,
    });
  }

  // Double-count guard between explicit Total and components
  if (totalGrams !== null && componentSum > 0) {
    const tolerance = Math.max(1.5, totalGrams * 0.03);
    if (Math.abs(componentSum - totalGrams) > tolerance) {
      warnings.push(
        `COMPONENT_SUM_MISMATCH: Extracted Total (${totalGrams.toFixed(1)} g) differs from breakdown sum (${componentSum.toFixed(1)} g). Using Total to avoid double-counting.`,
      );
    }
  } else if (totalGrams === null && componentSum > 0) {
    totalGrams = Math.round(componentSum * 100) / 100;
  } else if (totalGrams === null && detectedMaterials.length > 0) {
    totalGrams = Math.round(detectedMaterials.reduce((acc, m) => acc + m.grams, 0) * 100) / 100;
  }

  if (totalGrams === null) {
    warnings.push('Could not reliably extract filament grams — enter grams manually.');
  }
  if (totalPrintMinutes === null) {
    warnings.push('Could not reliably extract print time — enter hours and minutes manually.');
  }

  // Detect plate label if visible
  const plateMatch = /\bplate\s*(\d+)\b/i.exec(normalized);
  const plateName = plateMatch ? `Plate ${plateMatch[1]}` : 'Plate 1';

  const filaments =
    detectedMaterials.length > 0
      ? detectedMaterials.map((m) => ({
          materialCode: m.materialCode,
          colourName: m.label,
          totalGrams: m.grams,
        }))
      : totalGrams !== null
        ? [
            {
              materialCode: 'PLA_BASIC',
              totalGrams,
              ...(componentSum > 0 ? { breakdown } : {}),
            },
          ]
        : [];

  const plates: QuotePlateInput[] =
    filaments.length > 0 || totalPrintMinutes !== null
      ? [
          {
            name: plateName,
            copies: 1,
            quantitiesAlreadyMultiplied: true,
            printTimeMinutes: totalPrintMinutes ?? 0,
            filaments: filaments.length > 0 ? filaments : [{ materialCode: 'PLA_BASIC', totalGrams: 0 }],
          },
        ]
      : [];

  return {
    plates,
    breakdown,
    totalGrams,
    totalPrintMinutes,
    detectedMaterials,
    confidence,
    warnings,
    rawText,
  };
}
