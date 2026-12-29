import { sanitizeSpreadsheetCell } from '@cv3dp/core';
import type { Row } from 'write-excel-file/browser';

export type SpreadsheetRow = Record<string, unknown>;

export const SPOOL_IMPORT_HEADERS = [
  'spool_code',
  'manufacturer',
  'material_code',
  'colour_name',
  'swatch_hex',
  'rfid_uid',
  'original_weight_g',
  'remaining_g',
  'empty_spool_weight_g',
  'purchase_date',
  'purchase_cost_cad',
  'retail_price_cad',
  'location',
  'ams_slot',
  'notes',
] as const;

export const CATALOGUE_IMPORT_HEADERS = [
  'external_id',
  'manufacturer',
  'material_code',
  'material_type',
  'product_name',
  'colour_name',
  'colour_code',
  'sku',
  'swatch_hex',
  'nominal_weight_g',
  'empty_spool_weight_g',
  'retail_price_cad',
  'format',
  'supplier_url',
  'characteristics',
] as const;

export async function parseSpreadsheetFile(file: File): Promise<SpreadsheetRow[]> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.csv') || file.type === 'text/csv') {
    const [{ default: Papa }, text] = await Promise.all([
      import('papaparse'),
      file.text(),
    ]);
    const parsed = Papa.parse<Record<string, unknown>>(text, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.trim(),
    });
    if (parsed.errors.length > 0) {
      throw new Error(parsed.errors[0]?.message || 'Unable to parse CSV file.');
    }
    return parsed.data;
  }

  if (name.endsWith('.xlsx')) {
    const { default: readXlsxFile } = await import('read-excel-file/browser');
    const sheets = await readXlsxFile(file);
    const rows = sheets[0]?.data ?? [];
    if (rows.length < 2) return [];
    const headers = rows[0]!.map((h) => String(h ?? '').trim());
    const out: SpreadsheetRow[] = [];
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i]!;
      const obj: SpreadsheetRow = {};
      let hasValue = false;
      for (let c = 0; c < headers.length; c++) {
        const key = headers[c];
        if (!key) continue;
        const val = row[c];
        if (val !== null && val !== undefined && String(val).trim() !== '') {
          hasValue = true;
        }
        obj[key] = val ?? '';
      }
      if (hasValue) out.push(obj);
    }
    return out;
  }

  throw new Error('Please choose a .csv or .xlsx spreadsheet file.');
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function downloadCsv(
  filename: string,
  headers: readonly string[],
  rows: SpreadsheetRow[],
) {
  const { default: Papa } = await import('papaparse');
  const safeRows = rows.map((r) => {
    const out: SpreadsheetRow = {};
    for (const h of headers) {
      out[h] = sanitizeSpreadsheetCell(r[h]);
    }
    return out;
  });
  const csv = Papa.unparse(safeRows, { columns: [...headers] });
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, filename);
}

export async function downloadXlsx(
  filename: string,
  headers: readonly string[],
  rows: SpreadsheetRow[],
) {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const sheetData: Row[] = [
    headers.map((h) => ({ value: String(sanitizeSpreadsheetCell(h)), fontWeight: 'bold' as const })),
    ...rows.map((r) =>
      headers.map((h) => {
        const safe = sanitizeSpreadsheetCell(r[h]);
        if (typeof safe === 'number') {
          return { type: Number, value: safe };
        }
        return { type: String, value: safe };
      }),
    ),
  ];
  await writeXlsxFile(sheetData).toFile(filename);
}

export interface MultiSheetExportDef {
  name: string;
  headers: readonly string[];
  rows: SpreadsheetRow[];
}

export async function downloadMultiSheetXlsx(filename: string, sheets: MultiSheetExportDef[]) {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const payload = sheets.map((s) => {
    const data: Row[] = [
      s.headers.map((h) => ({ value: String(sanitizeSpreadsheetCell(h)), fontWeight: 'bold' as const })),
      ...s.rows.map((r) =>
        s.headers.map((h) => {
          const safe = sanitizeSpreadsheetCell(r[h]);
          if (typeof safe === 'number') {
            return { type: Number, value: safe };
          }
          return { type: String, value: safe };
        }),
      ),
    ];
    return {
      sheet: s.name.slice(0, 31),
      data,
    };
  });
  await writeXlsxFile(payload).toFile(filename);
}
