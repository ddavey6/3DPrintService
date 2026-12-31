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

  // Retain line boundaries. A length in metres is not a time in minutes.
  const rows = normalized.split('\n').map(line => line.trim()).filter(Boolean);
  const plateRows: string[] = [];
  for (const line of rows) {
    if (/^plate\s*#?\s*\d+\b/i.test(line)) plateRows.push(line);
    else if (plateRows.length && /^(?:print(?:ing)? time|weight|filament|\d+\s*h)/i.test(line))
      plateRows[plateRows.length - 1] += ' ' + line;
  }
  const count = Number(/\b(\d+)\s*plates\b|\bplates\s*[:=]\s*(\d+)/i.exec(normalized)?.slice(1).find(Boolean) ?? 0);
  const totalRow = rows.find(line => /^(?:grand\s+total|total|all plates)\b/i.test(line) && /\d\s*(?:kg|g)\b/i.test(line));
  const lastWeight = (line: string) => {
    const weight = [...line.matchAll(/(\d+(?:\.\d+)?)\s*(kg|g)\b/gi)].at(-1);
    return weight ? parseWeightToGrams(weight[1]!, weight[2]!) : null;
  };
  const rowTime = (line: string) => parseDurationTextToMinutes(
    line.replace(/\d+(?:\.\d+)?\s*m\s*(?=\/|\()/gi, '')
      .replace(/\d+\.\d+\s*m\b/gi, '')
  );
  // 1. Duration extraction (prefer labeled Total / Print / Estimated time lines)
  let totalPrintMinutes: number | null = null;
  const lines = normalized.split('\n').map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    if (/(total\s*time|print(?:ing)?\s*time|estimated\s*time|model\s*printing\s*time|time\b)/i.test(line)) {
      const m = rowTime(line);
      if (m !== null && (totalPrintMinutes === null || m > totalPrintMinutes)) {
        totalPrintMinutes = m;
      }
    }
  }
  if (totalPrintMinutes === null) {
    for (const line of lines) {
      if (/\b\d+\s*[dhm]\b/i.test(line) && !/\bmm\b/i.test(line)) {
        const m = rowTime(line);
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

  if (totalRow) {
    totalGrams = lastWeight(totalRow) ?? totalGrams;
    const time = rowTime(totalRow);
    if (time) totalPrintMinutes = time;
  }
  const explicitTime = rows.find(line => /^(?:total(?: estimated)? time|total printing time)\b/i.test(line));
  if (explicitTime) totalPrintMinutes = rowTime(explicitTime) ?? totalPrintMinutes;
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

  let plates: QuotePlateInput[] =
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

  const expected = Math.max(count, plateRows.length);
  if (expected > 1) {
    const individual = plateRows.map(line => ({
      name: 'Plate ' + Number(/^plate\s*#?\s*(\d+)/i.exec(line)?.[1]),
      grams: lastWeight(line), minutes: rowTime(line),
    }));
    const grams = Math.round(individual.reduce((n, p) => n + (p.grams ?? 0), 0) * 100) / 100;
    const mins = individual.reduce((n, p) => n + (p.minutes ?? 0), 0);
    const complete = individual.length === expected && new Set(individual.map(p => p.name)).size === expected
      && individual.every(p => p.grams && p.minutes)
      && (!totalRow || Math.abs(grams - (totalGrams ?? 0)) < 0.011)
      && (!(explicitTime || (totalRow && rowTime(totalRow))) || mins === totalPrintMinutes);
    if (complete) {
      for (let i = warnings.length - 1; i >= 0; i--) {
        if (warnings[i]!.startsWith('Could not reliably extract')) warnings.splice(i, 1);
      }
      totalGrams = grams;
      totalPrintMinutes = mins;
      plates = individual.map(p => ({ name: p.name, copies: 1, quantitiesAlreadyMultiplied: true,
        printTimeMinutes: p.minutes!, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: p.grams! }] }));
      warnings.push('Check the material for each plate. The screenshot supplies plate totals only.');
    } else if (totalRow && (explicitTime || rowTime(totalRow)) && totalGrams && totalPrintMinutes) {
      plates = [{ name: `${expected} plates combined`, copies: 1, quantitiesAlreadyMultiplied: true,
        printTimeMinutes: totalPrintMinutes, filaments: [{ materialCode: 'PLA_BASIC', totalGrams }] }];
      warnings.push('Plate rows are incomplete or disagree. Using the overall totals once. Verify the material and totals.');
    } else {
      plates = [];
      warnings.push('Incomplete multi-plate summary. Enter the overall grams and time or select all sliced files together.');
    }
  } else if (totalGrams && detectedMaterials.length && Math.abs(detectedMaterials.reduce((n,m) => n + m.grams, 0) - totalGrams) > 0.1) {
    plates = [];
    warnings.push('Material weights disagree with the total. Check the breakdown before importing.');
  }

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
