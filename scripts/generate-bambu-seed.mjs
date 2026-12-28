import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SOURCE_URL = 'https://donkie.github.io/SpoolmanDB/filaments.json';
const OUT_FILE = join(import.meta.dirname, '../apps/api/migrations/0003_seed_bambu_catalogue.sql');

function sqlStr(val) {
  if (val === null || val === undefined) return 'NULL';
  return `'${String(val).replace(/'/g, "''")}'`;
}

function sqlNum(val) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return 'NULL';
  return String(Number(val));
}

function normalizeHex(hex) {
  if (!hex || typeof hex !== 'string') return '';
  const cleaned = hex.trim().replace(/^#/, '').toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(cleaned)) return '';
  return `#${cleaned}`;
}

function mapMaterialCode(entry) {
  const mat = String(entry.material || '').trim().toUpperCase();
  const name = String(entry.name || '').trim();
  const finish = String(entry.finish || '').trim().toLowerCase();
  const translucent = Boolean(entry.translucent);

  if (mat === 'PLA-CF') return 'PLA_CF';
  if (mat === 'PLA' || mat === 'PLA+WOOD' || mat === 'PVA') {
    if (finish === 'matte' || /\bmatte\b/i.test(name)) return 'PLA_MATTE';
    if (finish === 'glossy' || /\bsilk\b/i.test(name)) return 'PLA_SILK';
    return 'PLA_BASIC';
  }
  if (mat === 'PETG-CF' || mat === 'PET-CF') return 'PETG_CF';
  if (mat === 'PETG') {
    if (translucent || /\b(translucent|clear)\b/i.test(name)) return 'PETG_TRANSLUCENT';
    return 'PETG_BASIC_HF';
  }
  if (mat === 'ABS' || mat === 'ABS-GF') return 'ABS';
  if (mat === 'ASA' || mat === 'ASA-CF') return 'ASA';
  if (mat === 'TPU' || mat.startsWith('TPU-')) return 'TPU';
  if (mat === 'PC') return 'PC';
  if (mat === 'PA' || mat === 'PA6-CF' || mat === 'PA6-GF' || mat === 'PAHT-CF' || mat === 'PPS-CF') return 'PA_CF';
  return 'PLA_BASIC';
}

function getPrinterCompatibility(materialCode) {
  if (['ABS', 'ASA', 'PETG_CF', 'PC', 'PA_CF'].includes(materialCode)) {
    return ['X2D'];
  }
  return ['X2D', 'A1_MINI'];
}

function getAmsCompatible(entry, materialCode) {
  const name = String(entry.name || '');
  if (materialCode === 'TPU') {
    return /\bfor ams\b/i.test(name) ? 1 : 0;
  }
  if (materialCode === 'PA_CF') {
    return /\bpaht\b/i.test(String(entry.material || '')) ? 0 : 0;
  }
  return 1;
}

function buildCharacteristics(entry) {
  const parts = [];
  if (entry.extruder_temp) parts.push(`Nozzle ${entry.extruder_temp}°C`);
  if (entry.bed_temp) parts.push(`Bed ${entry.bed_temp}°C`);
  if (entry.density) parts.push(`Density ${entry.density} g/cm³`);
  if (entry.finish) parts.push(`Finish: ${entry.finish}`);
  if (entry.translucent) parts.push('Translucent');
  if (entry.glow) parts.push('Glow-in-the-dark');
  return parts.join(' · ');
}

function buildProductName(entry, materialCode) {
  const matLabel = String(entry.material || materialCode).trim();
  const name = String(entry.name || '').trim();
  if (/^matte\b/i.test(name) && matLabel.toUpperCase() === 'PLA') return 'PLA Matte';
  if (/^silk\b/i.test(name) && matLabel.toUpperCase() === 'PLA') return 'PLA Silk';
  if (/^hf\b/i.test(name) && matLabel.toUpperCase() === 'PETG') return 'PETG HF';
  if (/^translucent\b/i.test(name) && matLabel.toUpperCase() === 'PETG') return 'PETG Translucent';
  return matLabel;
}

async function run() {
  const res = await fetch(SOURCE_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch SpoolmanDB: HTTP ${res.status}`);
  }
  const allEntries = await res.json();
  const bambuEntries = allEntries
    .filter((f) => f && f.manufacturer === 'Bambu Lab')
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));

  if (bambuEntries.length === 0) {
    throw new Error('No Bambu Lab entries found in SpoolmanDB.');
  }

  const lines = [
    '-- Migration 0003: Official Bambu Lab filament catalogue seeded from Donkie/SpoolmanDB (MIT License)',
    `-- Source: ${SOURCE_URL}`,
    `-- Generated entries: ${bambuEntries.length}`,
    '-- Note: retail_price_cad_cents, sku, colour_code, and supplier_url are intentionally left NULL/empty (never invented).',
    '',
  ];

  const timestamp = '2026-12-27T00:00:00.000Z';

  for (const entry of bambuEntries) {
    const materialCode = mapMaterialCode(entry);
    const productName = buildProductName(entry, materialCode);
    const swatchHex = normalizeHex(entry.color_hex);
    const rawHexes = Array.isArray(entry.color_hexes)
      ? entry.color_hexes.map(normalizeHex).filter(Boolean)
      : swatchHex
        ? [swatchHex]
        : [];
    const nominalWeight = Number.isFinite(Number(entry.weight)) && Number(entry.weight) > 0 ? Number(entry.weight) : 1000;
    const emptySpoolWeight =
      Number.isFinite(Number(entry.spool_weight)) && Number(entry.spool_weight) >= 0 ? Number(entry.spool_weight) : 250;
    const compatJson = JSON.stringify(getPrinterCompatibility(materialCode));
    const amsCompat = getAmsCompatible(entry, materialCode);
    const characteristics = buildCharacteristics(entry);

    lines.push(
      `INSERT OR IGNORE INTO filament_products (` +
        `external_source, external_id, manufacturer, material_code, material_type, ` +
        `product_name, colour_name, colour_code, sku, swatch_hex, swatch_hexes_json, ` +
        `image_url, nominal_weight_g, empty_spool_weight_g, retail_price_cad_cents, ` +
        `format, supplier_url, characteristics, printer_compatibility_json, ` +
        `ams_compatible, special_orderable, is_active, created_at, updated_at` +
        `) VALUES (` +
        `${sqlStr('spoolmandb')}, ${sqlStr(entry.id)}, ${sqlStr('Bambu Lab')}, ${sqlStr(materialCode)}, ${sqlStr(entry.material)}, ` +
        `${sqlStr(productName)}, ${sqlStr(entry.name)}, '', '', ${sqlStr(swatchHex)}, ${sqlStr(JSON.stringify(rawHexes))}, ` +
        `'', ${sqlNum(nominalWeight)}, ${sqlNum(emptySpoolWeight)}, NULL, ` +
        `'spool', '', ${sqlStr(characteristics)}, ${sqlStr(compatJson)}, ` +
        `${amsCompat}, 1, 1, ${sqlStr(timestamp)}, ${sqlStr(timestamp)}` +
        `);`,
    );
  }

  lines.push('');
  writeFileSync(OUT_FILE, lines.join('\n'), 'utf8');
  console.log(`Generated ${bambuEntries.length} Bambu Lab entries in ${OUT_FILE}`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
