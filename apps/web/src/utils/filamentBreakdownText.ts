import { formatCad, formatDuration, type QuoteCalculationResult } from '@cv3dp/core';

/**
 * Formats a customer-safe plain-English filament & print-time breakdown for
 * copying into email/Messenger if a customer asks for details.
 * Never includes internal costs, retail spool costs, or profit margins.
 */
export function formatCustomerFilamentBreakdownText(
  quoteNumber: string,
  approved: QuoteCalculationResult,
): string {
  const lines: string[] = [
    `Filament & Print Breakdown — ${quoteNumber}`,
    `Total filament: ${approved.totalFilamentGrams} g (${formatCad(approved.materialTotalCents)} CAD)`,
    `Total print time: ${formatDuration(approved.totalPrintMinutes)} (${formatCad(approved.machineTotalCents)} CAD)`,
  ];

  if (approved.filamentLines.length > 0) {
    lines.push('', 'Filament details:');
    for (const fl of approved.filamentLines) {
      const colourPart = fl.colourName ? ` — ${fl.colourName}` : '';
      const platePrefix = approved.filamentLines.length > 1 ? `${fl.plateName}: ` : '';
      let line = `• ${platePrefix}${fl.materialName}${colourPart}: ${fl.effectiveGrams} g (${formatCad(fl.costCents)})`;
      if (fl.breakdown) {
        const sub: string[] = [];
        if (fl.breakdown.modelGrams) sub.push(`model ${fl.breakdown.modelGrams} g`);
        if (fl.breakdown.supportGrams) sub.push(`supports ${fl.breakdown.supportGrams} g`);
        if (fl.breakdown.supportInterfaceGrams) {
          sub.push(`support interface ${fl.breakdown.supportInterfaceGrams} g`);
        }
        if (fl.breakdown.flushedGrams) sub.push(`flush/purge ${fl.breakdown.flushedGrams} g`);
        if (fl.breakdown.primeTowerGrams) sub.push(`prime tower ${fl.breakdown.primeTowerGrams} g`);
        if (fl.breakdown.brimGrams) sub.push(`brim ${fl.breakdown.brimGrams} g`);
        if (fl.breakdown.otherGrams) sub.push(`other ${fl.breakdown.otherGrams} g`);
        if (sub.length > 0) {
          line += ` [${sub.join(', ')}]`;
        }
      }
      lines.push(line);
    }
  }

  if (approved.manualAdjustmentCents) {
    const sign = approved.manualAdjustmentCents > 0 ? '+' : '';
    const reason = approved.manualAdjustmentReason ? ` (${approved.manualAdjustmentReason})` : '';
    lines.push(`Price adjustment${reason}: ${sign}${formatCad(approved.manualAdjustmentCents)}`);
  }

  lines.push(`Quote total: ${formatCad(approved.grandTotalCents)} CAD`);
  return lines.join('\n');
}
