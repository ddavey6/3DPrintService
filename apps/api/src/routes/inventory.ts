import {
  LOW_STOCK_THRESHOLD_G,
  MEASUREMENT_RELIABILITY,
  SPOOL_LOCATIONS,
  bulkCatalogueImportRequestSchema,
  bulkSpoolImportRequestSchema,
  calculateRemainingFromPercent,
  calculateRemainingFromScale,
  classifyProductAvailability,
  createReservationBatchSchema,
  filamentProductCreateSchema,
  filamentProductUpdateSchema,
  planSpoolAllocation,
  reservationPlanRequestSchema,
  resolveReservationSchema,
  shouldAcceptMeasurement,
  spoolAdjustSchema,
  spoolCreateSchema,
  spoolUpdateSchema,
  type SpoolLocation,
  type SpoolStatus,
} from '@cv3dp/core';
import { Hono } from 'hono';
import type { HonoEnv } from '../types.ts';
import { generateRandomHex } from '../lib/crypto.ts';
import { getActivePricingVersion, writeAuditLog } from '../lib/seed.ts';

export const inventoryRoutes = new Hono<HonoEnv>();

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function getStr(obj: Record<string, unknown>, ...keys: string[]): string {
  for (const k of keys) {
    const val = obj[k];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  return '';
}

function normalizeRowKeys(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    const nk = k.toLowerCase().replace(/[^a-z0-9]/g, '');
    out[nk] = v;
  }
  return out;
}

function parseOptionalNumber(val: unknown): number | null {
  if (val === undefined || val === null || String(val).trim() === '') return null;
  const cleaned = String(val).replace(/[$,CAD\s]/gi, '');
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function normalizeMaterialCode(raw: string): string {
  const upper = raw.trim().toUpperCase().replace(/[\s-]+/g, '_');
  const valid = new Set([
    'PLA_BASIC',
    'PLA_MATTE',
    'PLA_SILK',
    'PETG_BASIC_HF',
    'PETG_TRANSLUCENT',
    'ABS',
    'ASA',
    'PLA_CF',
    'PETG_CF',
    'TPU',
    'PC',
    'PA_CF',
  ]);
  if (valid.has(upper)) return upper;
  if (upper === 'PLA') return 'PLA_BASIC';
  if (upper === 'PETG' || upper === 'PETG_HF' || upper === 'PETG_BASIC') return 'PETG_BASIC_HF';
  if (upper.includes('MATTE')) return 'PLA_MATTE';
  if (upper.includes('SILK')) return 'PLA_SILK';
  if (upper.includes('TRANSLUCENT')) return 'PETG_TRANSLUCENT';
  if (upper.includes('PA') && upper.includes('CF')) return 'PA_CF';
  return 'PLA_BASIC';
}

function normalizeLocation(raw: string): SpoolLocation {
  const key = raw.trim().toLowerCase().replace(/[\s/-]+/g, '_');
  if ((SPOOL_LOCATIONS as readonly string[]).includes(key)) {
    return key as SpoolLocation;
  }
  if (key.includes('x2d')) return 'x2d_ams';
  if (key.includes('a1')) return 'a1_mini_ams';
  if (key.includes('external')) return 'external_spool_holder';
  if (key.includes('dryer')) return 'filament_dryer';
  if (key.includes('unopened') || key.includes('sealed')) return 'unopened_stock';
  if (key.includes('empty') || key.includes('discard')) return 'empty_discarded';
  return 'storage_shelf';
}

function normalizeHex(raw: string): string {
  const cleaned = raw.trim().replace(/^#/, '').toUpperCase();
  return /^[0-9A-F]{6}$/.test(cleaned) ? `#${cleaned}` : '';
}

async function generateNextSpoolCode(db: D1Database): Promise<string> {
  const row = await db.prepare('SELECT COALESCE(MAX(id), 0) as max_id FROM spools').first<{ max_id: number }>();
  const next = (row?.max_id ?? 0) + 1;
  return `SP-${String(next).padStart(4, '0')}`;
}

function mapProductRow(p: Record<string, unknown>, rateMap: Map<string, { name: string; ratePer100gCents: number }>) {
  const physicalG = Number(p.physical_g ?? 0);
  const reservedG = Number(p.reserved_g ?? 0);
  const avail = classifyProductAvailability({
    isActive: p.is_active === 1,
    specialOrderable: p.special_orderable === 1,
    physicalGrams: physicalG,
    reservedGrams: reservedG,
    lowStockThresholdG: LOW_STOCK_THRESHOLD_G,
  });
  const materialCode = String(p.material_code);
  const rate = rateMap.get(materialCode);
  return {
    id: Number(p.id),
    externalSource: String(p.external_source),
    externalId: p.external_id ? String(p.external_id) : null,
    manufacturer: String(p.manufacturer),
    materialCode,
    materialName: rate?.name ?? materialCode,
    materialType: String(p.material_type),
    productName: String(p.product_name),
    colourName: String(p.colour_name),
    colourCode: String(p.colour_code ?? ''),
    sku: String(p.sku ?? ''),
    swatchHex: String(p.swatch_hex ?? ''),
    swatchHexes: JSON.parse(String(p.swatch_hexes_json ?? '[]')) as string[],
    nominalWeightG: Number(p.nominal_weight_g),
    emptySpoolWeightG: Number(p.empty_spool_weight_g),
    retailPriceCadCents: p.retail_price_cad_cents === null || p.retail_price_cad_cents === undefined ? null : Number(p.retail_price_cad_cents),
    format: String(p.format),
    supplierUrl: String(p.supplier_url ?? ''),
    characteristics: String(p.characteristics ?? ''),
    printerCompatibility: JSON.parse(String(p.printer_compatibility_json ?? '[]')) as string[],
    amsCompatible: p.ams_compatible === 1,
    specialOrderable: p.special_orderable === 1,
    isActive: p.is_active === 1,
    physicalGrams: round1(physicalG),
    reservedGrams: round1(reservedG),
    availableGrams: avail.availableGrams,
    overReservedGrams: avail.overReservedGrams,
    activeSpoolCount: Number(p.active_spool_count ?? 0),
    availabilityStatus: avail.status,
    ratePer100gCents: rate?.ratePer100gCents ?? 1200,
    updatedAt: String(p.updated_at),
  };
}

function mapSpoolRow(s: Record<string, unknown>) {
  const originalG = Number(s.original_weight_g);
  const remainingG = Number(s.remaining_g);
  const reservedG = Number(s.reserved_g);
  const net = round1(remainingG - reservedG);
  const availableG = Math.max(0, net);
  const isOverReserved = net < 0;
  const remainingPercent = originalG > 0 ? Math.min(100, Math.round((remainingG / originalG) * 100)) : 0;

  return {
    id: Number(s.id),
    spoolCode: String(s.spool_code),
    productId: Number(s.product_id),
    manufacturer: String(s.manufacturer),
    materialCode: String(s.material_code),
    materialType: String(s.material_type),
    productName: String(s.product_name),
    colourName: String(s.colour_name),
    colourCode: String(s.colour_code ?? ''),
    swatchHex: String(s.swatch_hex ?? ''),
    swatchHexes: JSON.parse(String(s.swatch_hexes_json ?? '[]')) as string[],
    rfidUid: s.rfid_uid ? String(s.rfid_uid) : null,
    originalWeightG: round1(originalG),
    remainingG: round1(remainingG),
    reservedG: round1(reservedG),
    availableG,
    isOverReserved,
    overReservedG: isOverReserved ? round1(Math.abs(net)) : 0,
    remainingPercent,
    isLowStock: s.status === 'active' && (availableG < LOW_STOCK_THRESHOLD_G || isOverReserved),
    emptySpoolWeightG: round1(Number(s.empty_spool_weight_g)),
    purchaseDate: s.purchase_date ? String(s.purchase_date) : null,
    purchaseCostCadCents:
      s.purchase_cost_cad_cents === null || s.purchase_cost_cad_cents === undefined
        ? null
        : Number(s.purchase_cost_cad_cents),
    retailReplacementCadCents:
      s.retail_replacement_cad_cents === null || s.retail_replacement_cad_cents === undefined
        ? null
        : Number(s.retail_replacement_cad_cents),
    location: String(s.location) as SpoolLocation,
    printerId: s.printer_id === null || s.printer_id === undefined ? null : Number(s.printer_id),
    printerName: s.printer_name ? String(s.printer_name) : null,
    amsSlot: s.ams_slot === null || s.ams_slot === undefined ? null : Number(s.ams_slot),
    status: String(s.status) as SpoolStatus,
    lastMeasuredAt: String(s.last_measured_at),
    measurementSource: String(s.measurement_source),
    measurementReliability: Number(s.measurement_reliability),
    notes: String(s.notes ?? ''),
    createdAt: String(s.created_at),
    updatedAt: String(s.updated_at),
  };
}

// ---------- CATALOGUE ----------

inventoryRoutes.get('/catalogue', async (c) => {
  const materialFilter = c.req.query('material')?.trim() || '';
  const mfrFilter = c.req.query('manufacturer')?.trim() || '';
  const stockedOnly = c.req.query('stocked') === '1';
  const search = c.req.query('q')?.trim().toLowerCase() || '';

  const [activePricing, rowsResult, mfrResult] = await Promise.all([
    getActivePricingVersion(c.env.DB),
    c.env.DB.prepare(
      `SELECT p.*,
              COALESCE(SUM(CASE WHEN s.status = 'active' THEN s.remaining_g ELSE 0 END), 0) as physical_g,
              COALESCE(SUM(CASE WHEN s.status = 'active' THEN s.reserved_g ELSE 0 END), 0) as reserved_g,
              COUNT(CASE WHEN s.status = 'active' THEN s.id END) as active_spool_count
       FROM filament_products p
       LEFT JOIN spools s ON s.product_id = p.id AND s.status = 'active'
       GROUP BY p.id
       ORDER BY (COUNT(CASE WHEN s.status = 'active' THEN s.id END) > 0) DESC,
                p.manufacturer ASC, p.material_code ASC, p.colour_name ASC`,
    ).all<Record<string, unknown>>(),
    c.env.DB.prepare('SELECT DISTINCT manufacturer FROM filament_products ORDER BY manufacturer ASC').all<{
      manufacturer: string;
    }>(),
  ]);

  const rateMap = new Map(activePricing.rules.materials.map((m) => [m.code, m]));
  let products = (rowsResult.results ?? []).map((r) => mapProductRow(r, rateMap));

  if (materialFilter) products = products.filter((p) => p.materialCode === materialFilter);
  if (mfrFilter) products = products.filter((p) => p.manufacturer === mfrFilter);
  if (stockedOnly) products = products.filter((p) => p.activeSpoolCount > 0 || p.availableGrams > 0);
  if (search) {
    products = products.filter(
      (p) =>
        p.colourName.toLowerCase().includes(search) ||
        p.manufacturer.toLowerCase().includes(search) ||
        p.productName.toLowerCase().includes(search) ||
        p.materialType.toLowerCase().includes(search) ||
        p.colourCode.toLowerCase().includes(search) ||
        p.sku.toLowerCase().includes(search),
    );
  }

  return c.json({
    count: products.length,
    manufacturers: (mfrResult.results ?? []).map((m) => m.manufacturer),
    products,
  });
});

inventoryRoutes.post('/catalogue', async (c) => {
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = filamentProductCreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'Invalid catalogue product data.', issues: parsed.error.flatten().fieldErrors }, 400);
  }

  const d = parsed.data;
  const now = new Date().toISOString();
  const hexes = d.swatchHexes && d.swatchHexes.length > 0 ? d.swatchHexes : d.swatchHex ? [d.swatchHex] : [];
  const externalId = d.externalId || `manual_${d.manufacturer}_${d.materialCode}_${d.colourName}_${generateRandomHex(3)}`.toLowerCase().replace(/[^a-z0-9_]+/g, '_');

  let result;
  try {
    result = await c.env.DB.prepare(
      `INSERT INTO filament_products (
        external_source, external_id, manufacturer, material_code, material_type,
        product_name, colour_name, colour_code, sku, swatch_hex, swatch_hexes_json,
        image_url, nominal_weight_g, empty_spool_weight_g, retail_price_cad_cents,
        format, supplier_url, characteristics, printer_compatibility_json,
        ams_compatible, special_orderable, is_active, created_at, updated_at
      ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, '', ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?22)`,
    )
      .bind(
        'manual',
        externalId,
        d.manufacturer,
        d.materialCode,
        d.materialType,
        d.productName,
        d.colourName,
        d.colourCode,
        d.sku,
        d.swatchHex,
        JSON.stringify(hexes),
        d.nominalWeightG,
        d.emptySpoolWeightG,
        d.retailPriceCadCents,
        d.format,
        d.supplierUrl,
        d.characteristics,
        JSON.stringify(d.printerCompatibility),
        d.amsCompatible ? 1 : 0,
        d.specialOrderable ? 1 : 0,
        d.isActive ? 1 : 0,
        now,
      )
      .run();
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      return c.json({ error: 'A catalogue entry with that external ID already exists.' }, 409);
    }
    throw err;
  }

  const user = c.get('adminUser')!;
  const id = Number(result.meta.last_row_id);
  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'catalogue_product_created',
    entityType: 'filament_product',
    entityId: String(id),
    details: { manufacturer: d.manufacturer, materialCode: d.materialCode, colourName: d.colourName },
  });

  return c.json({ ok: true, id }, 201);
});

inventoryRoutes.patch('/catalogue/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid product ID.' }, 400);

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = filamentProductUpdateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'Invalid product update.', issues: parsed.error.flatten().fieldErrors }, 400);
  }

  const existing = await c.env.DB.prepare('SELECT * FROM filament_products WHERE id = ?1')
    .bind(id)
    .first<Record<string, unknown>>();
  if (!existing) return c.json({ error: 'Product not found.' }, 404);

  const d = parsed.data;
  const now = new Date().toISOString();
  const nextHex = d.swatchHex !== undefined ? d.swatchHex : String(existing.swatch_hex ?? '');
  const nextHexes =
    d.swatchHexes !== undefined
      ? d.swatchHexes
      : d.swatchHex !== undefined
        ? nextHex
          ? [nextHex]
          : []
        : JSON.parse(String(existing.swatch_hexes_json ?? '[]'));

  await c.env.DB.prepare(
    `UPDATE filament_products SET
       manufacturer = ?1, material_code = ?2, material_type = ?3,
       product_name = ?4, colour_name = ?5, colour_code = ?6, sku = ?7,
       swatch_hex = ?8, swatch_hexes_json = ?9, nominal_weight_g = ?10,
       empty_spool_weight_g = ?11, retail_price_cad_cents = ?12,
       format = ?13, supplier_url = ?14, characteristics = ?15,
       printer_compatibility_json = ?16, ams_compatible = ?17,
       special_orderable = ?18, is_active = ?19, updated_at = ?20
     WHERE id = ?21`,
  )
    .bind(
      d.manufacturer ?? existing.manufacturer,
      d.materialCode ?? existing.material_code,
      d.materialType ?? existing.material_type,
      d.productName ?? existing.product_name,
      d.colourName ?? existing.colour_name,
      d.colourCode ?? existing.colour_code,
      d.sku ?? existing.sku,
      nextHex,
      JSON.stringify(nextHexes),
      d.nominalWeightG ?? existing.nominal_weight_g,
      d.emptySpoolWeightG ?? existing.empty_spool_weight_g,
      d.retailPriceCadCents !== undefined ? d.retailPriceCadCents : existing.retail_price_cad_cents,
      d.format ?? existing.format,
      d.supplierUrl ?? existing.supplier_url,
      d.characteristics ?? existing.characteristics,
      d.printerCompatibility ? JSON.stringify(d.printerCompatibility) : existing.printer_compatibility_json,
      d.amsCompatible !== undefined ? (d.amsCompatible ? 1 : 0) : existing.ams_compatible,
      d.specialOrderable !== undefined ? (d.specialOrderable ? 1 : 0) : existing.special_orderable,
      d.isActive !== undefined ? (d.isActive ? 1 : 0) : existing.is_active,
      now,
      id,
    )
    .run();

  const user = c.get('adminUser')!;
  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'catalogue_product_updated',
    entityType: 'filament_product',
    entityId: String(id),
  });

  return c.json({ ok: true, id, updatedAt: now });
});

inventoryRoutes.post('/catalogue/import/preview', async (c) => {
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = bulkCatalogueImportRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'Invalid import payload.', issues: parsed.error.flatten().fieldErrors }, 400);
  }

  const existing = await c.env.DB.prepare(
    `SELECT id, external_id, manufacturer, material_code, colour_name, format FROM filament_products`,
  ).all<{
    id: number;
    external_id: string | null;
    manufacturer: string;
    material_code: string;
    colour_name: string;
    format: string;
  }>();

  const byExternal = new Map<string, number>();
  const byKey = new Map<string, number>();
  for (const r of existing.results ?? []) {
    if (r.external_id) byExternal.set(r.external_id.toLowerCase(), r.id);
    byKey.set(
      `${r.manufacturer}|${r.material_code}|${r.colour_name}|${r.format}`.toLowerCase(),
      r.id,
    );
  }

  const preview = parsed.data.rows.map((raw, index) => {
    const n = normalizeRowKeys(raw);
    const manufacturer = getStr(n, 'manufacturer', 'brand') || 'Bambu Lab';
    const materialRaw = getStr(n, 'materialcode', 'material', 'materialtype') || 'PLA_BASIC';
    const materialCode = normalizeMaterialCode(materialRaw);
    const materialType = getStr(n, 'materialtype', 'material') || materialCode.replace(/_/g, ' ');
    const colourName = getStr(n, 'colourname', 'colorname', 'colour', 'color', 'name');
    const productName = getStr(n, 'productname', 'product') || materialType;
    const format = getStr(n, 'format').toLowerCase() === 'refill' ? 'refill' : 'spool';
    const externalId = getStr(n, 'externalid', 'id');
    const swatchHex = normalizeHex(getStr(n, 'swatchhex', 'hex', 'colorhex', 'colourhex'));
    const retailCad = parseOptionalNumber(n.retailpricecad ?? n.retailprice ?? n.pricecad);
    const nominalWeightG = parseOptionalNumber(n.nominalweightg ?? n.weightg ?? n.weight) ?? 1000;
    const emptySpoolWeightG = parseOptionalNumber(n.emptyspoolweightg ?? n.tareg ?? n.spoolweight) ?? 250;

    const errors: string[] = [];
    if (!colourName) errors.push('Missing colour_name');
    if (nominalWeightG <= 0) errors.push('nominal_weight_g must be > 0');

    const matchId =
      (externalId ? byExternal.get(externalId.toLowerCase()) : undefined) ??
      byKey.get(`${manufacturer}|${materialCode}|${colourName}|${format}`.toLowerCase());

    return {
      rowIndex: index + 1,
      valid: errors.length === 0,
      errors,
      isDuplicate: Boolean(matchId),
      existingProductId: matchId ?? null,
      normalized: {
        externalId: externalId || undefined,
        manufacturer,
        materialCode,
        materialType,
        productName,
        colourName,
        colourCode: getStr(n, 'colourcode', 'colorcode'),
        sku: getStr(n, 'sku'),
        swatchHex,
        nominalWeightG,
        emptySpoolWeightG,
        retailPriceCadCents: retailCad !== null && retailCad >= 0 ? Math.round(retailCad * 100) : null,
        format,
        supplierUrl: getStr(n, 'supplierurl', 'url'),
        characteristics: getStr(n, 'characteristics', 'notes'),
      },
    };
  });

  return c.json({
    total: preview.length,
    validCount: preview.filter((r) => r.valid).length,
    invalidCount: preview.filter((r) => !r.valid).length,
    duplicateCount: preview.filter((r) => r.isDuplicate).length,
    rows: preview,
  });
});

inventoryRoutes.post('/catalogue/import/commit', async (c) => {
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = bulkCatalogueImportRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'Invalid import commit payload.' }, 400);
  }
  if (parsed.data.rows.length > 25) {
    return c.json({ error: 'Commit chunk size cannot exceed 25 rows per request.' }, 400);
  }

  const now = new Date().toISOString();
  let created = 0;
  let updated = 0;
  let skipped = 0;
  const user = c.get('adminUser')!;

  for (const raw of parsed.data.rows) {
    const n = normalizeRowKeys(raw);
    const manufacturer = getStr(n, 'manufacturer', 'brand') || 'Bambu Lab';
    const materialCode = normalizeMaterialCode(getStr(n, 'materialcode', 'material', 'materialtype') || 'PLA_BASIC');
    const materialType = getStr(n, 'materialtype', 'material') || materialCode.replace(/_/g, ' ');
    const colourName = getStr(n, 'colourname', 'colorname', 'colour', 'color', 'name');
    if (!colourName) {
      skipped++;
      continue;
    }
    const format = getStr(n, 'format').toLowerCase() === 'refill' ? 'refill' : 'spool';
    const externalId = getStr(n, 'externalid', 'id') || null;
    const swatchHex = normalizeHex(getStr(n, 'swatchhex', 'hex', 'colorhex', 'colourhex'));
    const retailCad = parseOptionalNumber(n.retailpricecad ?? n.retailprice ?? n.pricecad);
    const retailCents = retailCad !== null && retailCad >= 0 ? Math.round(retailCad * 100) : null;
    const nominalWeightG = parseOptionalNumber(n.nominalweightg ?? n.weightg ?? n.weight) ?? 1000;
    const emptySpoolWeightG = parseOptionalNumber(n.emptyspoolweightg ?? n.tareg ?? n.spoolweight) ?? 250;
    const productName = getStr(n, 'productname', 'product') || materialType;

    const match = await c.env.DB.prepare(
      `SELECT id FROM filament_products
       WHERE (external_id IS NOT NULL AND LOWER(external_id) = LOWER(?1))
          OR (LOWER(manufacturer) = LOWER(?2) AND material_code = ?3 AND LOWER(colour_name) = LOWER(?4) AND format = ?5)
       LIMIT 1`,
    )
      .bind(externalId ?? '__none__', manufacturer, materialCode, colourName, format)
      .first<{ id: number }>();

    if (match) {
      if (parsed.data.duplicateStrategy === 'update') {
        await c.env.DB.prepare(
          `UPDATE filament_products SET
             colour_code = COALESCE(NULLIF(?1, ''), colour_code),
             sku = COALESCE(NULLIF(?2, ''), sku),
             swatch_hex = COALESCE(NULLIF(?3, ''), swatch_hex),
             retail_price_cad_cents = COALESCE(?4, retail_price_cad_cents),
             supplier_url = COALESCE(NULLIF(?5, ''), supplier_url),
             nominal_weight_g = ?6,
             empty_spool_weight_g = ?7,
             updated_at = ?8
           WHERE id = ?9`,
        )
          .bind(
            getStr(n, 'colourcode', 'colorcode'),
            getStr(n, 'sku'),
            swatchHex,
            retailCents,
            getStr(n, 'supplierurl', 'url'),
            nominalWeightG,
            emptySpoolWeightG,
            now,
            match.id,
          )
          .run();
        updated++;
      } else {
        skipped++;
      }
    } else {
      const extKey =
        externalId ??
        `import_${manufacturer}_${materialCode}_${colourName}_${generateRandomHex(3)}`
          .toLowerCase()
          .replace(/[^a-z0-9_]+/g, '_');
      await c.env.DB.prepare(
        `INSERT INTO filament_products (
           external_source, external_id, manufacturer, material_code, material_type,
           product_name, colour_name, colour_code, sku, swatch_hex, swatch_hexes_json,
           image_url, nominal_weight_g, empty_spool_weight_g, retail_price_cad_cents,
           format, supplier_url, characteristics, printer_compatibility_json,
           ams_compatible, special_orderable, is_active, created_at, updated_at
         ) VALUES ('import', ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, '', ?11, ?12, ?13, ?14, ?15, ?16, ?17, 1, 1, 1, ?18, ?18)`,
      )
        .bind(
          extKey,
          manufacturer,
          materialCode,
          materialType,
          productName,
          colourName,
          getStr(n, 'colourcode', 'colorcode'),
          getStr(n, 'sku'),
          swatchHex,
          JSON.stringify(swatchHex ? [swatchHex] : []),
          nominalWeightG,
          emptySpoolWeightG,
          retailCents,
          format,
          getStr(n, 'supplierurl', 'url'),
          getStr(n, 'characteristics', 'notes'),
          JSON.stringify(['ABS', 'ASA', 'PETG_CF', 'PC', 'PA_CF'].includes(materialCode) ? ['X2D'] : ['X2D', 'A1_MINI']),
          now,
        )
        .run();
      created++;
    }
  }

  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'catalogue_bulk_import',
    entityType: 'filament_product',
    details: { created, updated, skipped },
  });

  return c.json({ ok: true, created, updated, skipped });
});

// ---------- PHYSICAL SPOOLS ----------

inventoryRoutes.get('/spools', async (c) => {
  const materialFilter = c.req.query('material')?.trim() || '';
  const locationFilter = c.req.query('location')?.trim() || '';
  const statusFilter = c.req.query('status')?.trim() || '';
  const lowStockOnly = c.req.query('lowStock') === '1';
  const search = c.req.query('q')?.trim().toLowerCase() || '';

  const rows = await c.env.DB.prepare(
    `SELECT s.*,
            p.manufacturer, p.material_code, p.material_type, p.product_name,
            p.colour_name, p.colour_code, p.swatch_hex, p.swatch_hexes_json,
            pr.name as printer_name
     FROM spools s
     JOIN filament_products p ON p.id = s.product_id
     LEFT JOIN printers pr ON pr.id = s.printer_id
     ORDER BY (s.status = 'active') DESC, (s.remaining_g - s.reserved_g) ASC, s.spool_code ASC`,
  ).all<Record<string, unknown>>();

  let spools = (rows.results ?? []).map(mapSpoolRow);

  if (materialFilter) spools = spools.filter((s) => s.materialCode === materialFilter);
  if (locationFilter) spools = spools.filter((s) => s.location === locationFilter);
  if (statusFilter) spools = spools.filter((s) => s.status === statusFilter);
  if (lowStockOnly) spools = spools.filter((s) => s.isLowStock);
  if (search) {
    spools = spools.filter(
      (s) =>
        s.spoolCode.toLowerCase().includes(search) ||
        s.colourName.toLowerCase().includes(search) ||
        s.manufacturer.toLowerCase().includes(search) ||
        s.productName.toLowerCase().includes(search) ||
        (s.rfidUid ?? '').toLowerCase().includes(search),
    );
  }

  return c.json({ count: spools.length, spools });
});

inventoryRoutes.post('/spools', async (c) => {
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = spoolCreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'Invalid spool fields.', issues: parsed.error.flatten().fieldErrors }, 400);
  }

  const d = parsed.data;
  const product = await c.env.DB.prepare(
    'SELECT id, nominal_weight_g, empty_spool_weight_g, retail_price_cad_cents FROM filament_products WHERE id = ?1',
  )
    .bind(d.productId)
    .first<{
      id: number;
      nominal_weight_g: number;
      empty_spool_weight_g: number;
      retail_price_cad_cents: number | null;
    }>();
  if (!product) {
    return c.json({ error: 'Selected catalogue product was not found.' }, 404);
  }

  const spoolCode = d.spoolCode && d.spoolCode.length > 0 ? d.spoolCode.toUpperCase() : await generateNextSpoolCode(c.env.DB);
  const originalWeightG = round1(d.originalWeightG ?? product.nominal_weight_g);
  const remainingG = round1(d.remainingG ?? originalWeightG);
  const emptySpoolWeightG = round1(d.emptySpoolWeightG ?? product.empty_spool_weight_g);
  const retailReplacement = d.retailReplacementCadCents ?? product.retail_price_cad_cents;
  const status: SpoolStatus = remainingG <= 0 ? 'empty' : 'active';
  const now = new Date().toISOString();
  const user = c.get('adminUser')!;

  let insertResult;
  try {
    insertResult = await c.env.DB.prepare(
      `INSERT INTO spools (
         spool_code, product_id, rfid_uid, original_weight_g, remaining_g, reserved_g,
         empty_spool_weight_g, purchase_date, purchase_cost_cad_cents,
         retail_replacement_cad_cents, location, printer_id, ams_slot, status,
         last_measured_at, measurement_source, measurement_reliability, notes,
         created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 'initial_entry', ?15, ?16, ?14, ?14)`,
    )
      .bind(
        spoolCode,
        d.productId,
        d.rfidUid ?? null,
        originalWeightG,
        remainingG,
        emptySpoolWeightG,
        d.purchaseDate || null,
        d.purchaseCostCadCents ?? null,
        retailReplacement ?? null,
        d.location,
        d.printerId ?? null,
        d.amsSlot ?? null,
        status,
        now,
        MEASUREMENT_RELIABILITY.initial_entry,
        d.notes,
      )
      .run();
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      return c.json({ error: 'A spool with that spool code or RFID UID already exists.' }, 409);
    }
    throw err;
  }

  const spoolId = Number(insertResult.meta.last_row_id);
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO spool_adjustments (
         spool_id, previous_g, new_g, delta_g, method, reason, is_personal_print,
         actor_type, actor_id, created_at
       ) VALUES (?1, 0, ?2, ?2, 'initial_entry', 'Spool added to inventory', 0, 'admin', ?3, ?4)`,
    ).bind(spoolId, remainingG, user.id, now),
    c.env.DB.prepare(
      `INSERT INTO audit_logs (actor_type, actor_id, action, entity_type, entity_id, details_json, ip_hash, created_at)
       VALUES ('admin', ?1, 'spool_created', 'spool', ?2, ?3, '', ?4)`,
    ).bind(user.id, spoolCode, JSON.stringify({ productId: d.productId, remainingG }), now),
  ]);

  return c.json({ ok: true, id: spoolId, spoolCode }, 201);
});

inventoryRoutes.get('/spools/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid spool ID.' }, 400);

  const [spoolRow, adjRows, resRows] = await Promise.all([
    c.env.DB.prepare(
      `SELECT s.*,
              p.manufacturer, p.material_code, p.material_type, p.product_name,
              p.colour_name, p.colour_code, p.swatch_hex, p.swatch_hexes_json,
              pr.name as printer_name
       FROM spools s
       JOIN filament_products p ON p.id = s.product_id
       LEFT JOIN printers pr ON pr.id = s.printer_id
       WHERE s.id = ?1`,
    )
      .bind(id)
      .first<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT * FROM spool_adjustments WHERE spool_id = ?1 ORDER BY created_at DESC, id DESC LIMIT 50`,
    )
      .bind(id)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT * FROM spool_reservations WHERE spool_id = ?1 ORDER BY (status = 'active') DESC, created_at DESC LIMIT 30`,
    )
      .bind(id)
      .all<Record<string, unknown>>(),
  ]);

  if (!spoolRow) return c.json({ error: 'Spool not found.' }, 404);

  return c.json({
    spool: mapSpoolRow(spoolRow),
    adjustments: (adjRows.results ?? []).map((a) => ({
      id: Number(a.id),
      previousG: round1(Number(a.previous_g)),
      newG: round1(Number(a.new_g)),
      deltaG: round1(Number(a.delta_g)),
      method: String(a.method),
      reason: String(a.reason),
      isPersonalPrint: a.is_personal_print === 1,
      grossWeightG: a.gross_weight_g === null ? null : round1(Number(a.gross_weight_g)),
      tareWeightG: a.tare_weight_g === null ? null : round1(Number(a.tare_weight_g)),
      quoteId: a.quote_id === null ? null : Number(a.quote_id),
      actorType: String(a.actor_type),
      createdAt: String(a.created_at),
    })),
    reservations: (resRows.results ?? []).map((r) => ({
      id: Number(r.id),
      orderReference: String(r.order_reference),
      quoteId: r.quote_id === null ? null : Number(r.quote_id),
      estimatedGrams: round1(Number(r.estimated_grams)),
      reservePercent: Number(r.reserve_percent),
      reservedGrams: round1(Number(r.reserved_grams)),
      status: String(r.status),
      riskLevel: String(r.risk_level),
      notes: String(r.notes),
      createdAt: String(r.created_at),
      resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
    })),
  });
});

inventoryRoutes.patch('/spools/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid spool ID.' }, 400);

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = spoolUpdateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'Invalid spool update.', issues: parsed.error.flatten().fieldErrors }, 400);
  }

  const existing = await c.env.DB.prepare('SELECT * FROM spools WHERE id = ?1')
    .bind(id)
    .first<Record<string, unknown>>();
  if (!existing) return c.json({ error: 'Spool not found.' }, 404);

  const d = parsed.data;
  const now = new Date().toISOString();

  try {
    await c.env.DB.prepare(
      `UPDATE spools SET
         rfid_uid = ?1, empty_spool_weight_g = ?2, purchase_date = ?3,
         purchase_cost_cad_cents = ?4, retail_replacement_cad_cents = ?5,
         location = ?6, printer_id = ?7, ams_slot = ?8, status = ?9,
         notes = ?10, updated_at = ?11
       WHERE id = ?12`,
    )
      .bind(
        d.rfidUid !== undefined ? d.rfidUid : existing.rfid_uid,
        d.emptySpoolWeightG ?? existing.empty_spool_weight_g,
        d.purchaseDate !== undefined ? d.purchaseDate : existing.purchase_date,
        d.purchaseCostCadCents !== undefined ? d.purchaseCostCadCents : existing.purchase_cost_cad_cents,
        d.retailReplacementCadCents !== undefined ? d.retailReplacementCadCents : existing.retail_replacement_cad_cents,
        d.location ?? existing.location,
        d.printerId !== undefined ? d.printerId : existing.printer_id,
        d.amsSlot !== undefined ? d.amsSlot : existing.ams_slot,
        d.status ?? existing.status,
        d.notes ?? existing.notes,
        now,
        id,
      )
      .run();
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      return c.json({ error: 'Another spool already uses that RFID UID.' }, 409);
    }
    throw err;
  }

  const user = c.get('adminUser')!;
  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'spool_updated',
    entityType: 'spool',
    entityId: String(existing.spool_code),
  });

  return c.json({ ok: true, id, updatedAt: now });
});

inventoryRoutes.post('/spools/:id/adjust', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid spool ID.' }, 400);

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = spoolAdjustSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'Invalid adjustment payload.', issues: parsed.error.flatten().fieldErrors }, 400);
  }

  const spool = await c.env.DB.prepare('SELECT * FROM spools WHERE id = ?1')
    .bind(id)
    .first<Record<string, unknown>>();
  if (!spool) return c.json({ error: 'Spool not found.' }, 404);

  const d = parsed.data;
  const prevG = Number(spool.remaining_g);
  const originalG = Number(spool.original_weight_g);
  const existingTare = Number(spool.empty_spool_weight_g);
  const now = d.measuredAt || new Date().toISOString();

  let newG = prevG;
  let source: keyof typeof MEASUREMENT_RELIABILITY = 'manual_grams';
  let grossWeightG: number | null = null;
  let tareWeightG: number | null = null;
  let isPersonalPrint = 0;

  switch (d.method) {
    case 'percent_estimate': {
      if (d.percent === undefined) return c.json({ error: 'percent is required for percent_estimate.' }, 400);
      newG = calculateRemainingFromPercent(originalG, d.percent);
      source = 'manual_percent';
      break;
    }
    case 'gram_estimate':
    case 'manual_correction': {
      if (d.grams === undefined) return c.json({ error: 'grams is required.' }, 400);
      newG = round1(Math.max(0, d.grams));
      source = 'manual_grams';
      break;
    }
    case 'physical_weighing': {
      if (d.grossWeightG === undefined) return c.json({ error: 'grossWeightG is required for scale weighing.' }, 400);
      grossWeightG = round1(d.grossWeightG);
      tareWeightG = round1(d.tareWeightG ?? existingTare);
      newG = calculateRemainingFromScale(grossWeightG, tareWeightG);
      source = 'scale';
      break;
    }
    case 'business_print':
    case 'personal_print':
    case 'failed_print': {
      if (d.deductGrams === undefined) return c.json({ error: 'deductGrams is required.' }, 400);
      newG = round1(Math.max(0, prevG - d.deductGrams));
      source = 'print_deduction';
      isPersonalPrint = d.method === 'personal_print' ? 1 : 0;
      break;
    }
    case 'ams_sync': {
      if (d.grams === undefined && d.percent === undefined) {
        return c.json({ error: 'grams or percent is required for ams_sync.' }, 400);
      }
      newG =
        d.grams !== undefined
          ? round1(Math.max(0, d.grams))
          : calculateRemainingFromPercent(originalG, d.percent!);
      source = 'ams_sync';
      break;
    }
  }

  const incomingReliability = MEASUREMENT_RELIABILITY[source];
  const guard = shouldAcceptMeasurement({
    existingSource: String(spool.measurement_source),
    existingReliability: Number(spool.measurement_reliability),
    existingMeasuredAt: String(spool.last_measured_at),
    incomingSource: source,
    incomingReliability,
    incomingMeasuredAt: now,
  });

  if (!guard.accept) {
    return c.json({ error: guard.reason }, 409);
  }

  const deltaG = round1(newG - prevG);
  const nextStatus = newG <= 0 && d.markEmptyIfZero ? 'empty' : newG > 0 && spool.status === 'empty' ? 'active' : String(spool.status);
  const nextLocation =
    nextStatus === 'empty' && d.markEmptyIfZero ? 'empty_discarded' : String(spool.location);
  const nextTare = d.method === 'physical_weighing' && tareWeightG !== null ? tareWeightG : existingTare;
  const reason =
    d.reason.trim() ||
    (d.method === 'physical_weighing'
      ? `Weighed ${grossWeightG}g gross − ${tareWeightG}g tare`
      : d.method === 'percent_estimate'
        ? `Quick estimate: ${d.percent}%`
        : d.method === 'personal_print'
          ? 'Personal print deduction (no revenue)'
          : d.method === 'failed_print'
            ? 'Failed print waste'
            : d.method === 'business_print'
              ? 'Business print consumption'
              : 'Manual adjustment');

  const user = c.get('adminUser')!;
  const reservedG = Number(spool.reserved_g);

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE spools SET
         remaining_g = ?1, empty_spool_weight_g = ?2, status = ?3, location = ?4,
         last_measured_at = ?5, measurement_source = ?6, measurement_reliability = ?7,
         updated_at = ?8
       WHERE id = ?9`,
    ).bind(
      newG,
      nextTare,
      nextStatus,
      nextLocation,
      now,
      source,
      incomingReliability,
      new Date().toISOString(),
      id,
    ),
    c.env.DB.prepare(
      `INSERT INTO spool_adjustments (
         spool_id, previous_g, new_g, delta_g, method, reason, is_personal_print,
         gross_weight_g, tare_weight_g, quote_id, actor_type, actor_id, created_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'admin', ?11, ?12)`,
    ).bind(
      id,
      prevG,
      newG,
      deltaG,
      d.method,
      reason,
      isPersonalPrint,
      grossWeightG,
      tareWeightG,
      d.quoteId ?? null,
      user.id,
      new Date().toISOString(),
    ),
    c.env.DB.prepare(
      `INSERT INTO audit_logs (actor_type, actor_id, action, entity_type, entity_id, details_json, ip_hash, created_at)
       VALUES ('admin', ?1, 'spool_adjusted', 'spool', ?2, ?3, '', ?4)`,
    ).bind(
      user.id,
      String(spool.spool_code),
      JSON.stringify({ method: d.method, prevG, newG, deltaG, isPersonalPrint: isPersonalPrint === 1 }),
      new Date().toISOString(),
    ),
  ]);

  return c.json({
    ok: true,
    spoolId: id,
    previousG: prevG,
    remainingG: newG,
    reservedG,
    availableG: Math.max(0, round1(newG - reservedG)),
    overReserved: newG < reservedG,
    deltaG,
    status: nextStatus,
    measurementSource: source,
    measurementReliability: incomingReliability,
  });
});

// ---------- BULK SPOOL IMPORT ----------

inventoryRoutes.post('/inventory/import/preview', async (c) => {
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = bulkSpoolImportRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'Invalid import payload.' }, 400);
  }

  const [spoolsRes, productsRes] = await Promise.all([
    c.env.DB.prepare('SELECT id, spool_code, rfid_uid FROM spools').all<{
      id: number;
      spool_code: string;
      rfid_uid: string | null;
    }>(),
    c.env.DB.prepare(
      'SELECT id, external_id, manufacturer, material_code, colour_name FROM filament_products',
    ).all<{
      id: number;
      external_id: string | null;
      manufacturer: string;
      material_code: string;
      colour_name: string;
    }>(),
  ]);

  const byCode = new Map<string, number>();
  const byRfid = new Map<string, number>();
  for (const s of spoolsRes.results ?? []) {
    byCode.set(s.spool_code.toUpperCase(), s.id);
    if (s.rfid_uid) byRfid.set(s.rfid_uid.toUpperCase(), s.id);
  }

  const prodByExt = new Map<string, number>();
  const prodByKey = new Map<string, number>();
  for (const p of productsRes.results ?? []) {
    if (p.external_id) prodByExt.set(p.external_id.toLowerCase(), p.id);
    prodByKey.set(`${p.manufacturer}|${p.material_code}|${p.colour_name}`.toLowerCase(), p.id);
  }

  const seenCodes = new Set<string>();
  const rows = parsed.data.rows.map((raw, idx) => {
    const n = normalizeRowKeys(raw);
    const spoolCode = getStr(n, 'spoolcode', 'code').toUpperCase();
    const rfidUid = getStr(n, 'rfiduid', 'rfid').toUpperCase();
    const manufacturer = getStr(n, 'manufacturer', 'brand') || 'Bambu Lab';
    const materialCode = normalizeMaterialCode(getStr(n, 'materialcode', 'material', 'materialtype') || 'PLA_BASIC');
    const colourName = getStr(n, 'colourname', 'colorname', 'colour', 'color', 'name');
    const externalId = getStr(n, 'externalid', 'productexternalid');
    const originalWeightG = parseOptionalNumber(n.originalweightg ?? n.nominalweightg ?? n.weightg) ?? 1000;
    const remainingG = parseOptionalNumber(n.remainingg ?? n.remaininggrams ?? n.remaining);
    const emptySpoolWeightG = parseOptionalNumber(n.emptyspoolweightg ?? n.tareg ?? n.tare) ?? 250;
    const purchaseCostCad = parseOptionalNumber(n.purchasecostcad ?? n.purchasecost ?? n.costcad);
    const retailPriceCad = parseOptionalNumber(n.retailpricecad ?? n.retailprice);
    const location = normalizeLocation(getStr(n, 'location') || 'storage_shelf');
    const amsSlotRaw = parseOptionalNumber(n.amsslot ?? n.slot);
    const amsSlot = amsSlotRaw !== null && Number.isInteger(amsSlotRaw) && amsSlotRaw >= 1 && amsSlotRaw <= 16 ? amsSlotRaw : null;

    const errors: string[] = [];
    if (!colourName) errors.push('Missing colour_name');
    if (remainingG === null || remainingG < 0) errors.push('remaining_g must be a number >= 0');
    if (originalWeightG <= 0) errors.push('original_weight_g must be > 0');

    let isDuplicate = false;
    let duplicateReason = '';
    if (spoolCode && byCode.has(spoolCode)) {
      isDuplicate = true;
      duplicateReason = `Spool code ${spoolCode} already exists`;
    } else if (spoolCode && seenCodes.has(spoolCode)) {
      isDuplicate = true;
      duplicateReason = `Duplicate spool code ${spoolCode} in upload`;
    } else if (rfidUid && byRfid.has(rfidUid)) {
      isDuplicate = true;
      duplicateReason = `RFID ${rfidUid} already assigned`;
    }
    if (spoolCode) seenCodes.add(spoolCode);

    const matchedProductId =
      (externalId ? prodByExt.get(externalId.toLowerCase()) : undefined) ??
      prodByKey.get(`${manufacturer}|${materialCode}|${colourName}`.toLowerCase()) ??
      null;

    return {
      rowIndex: idx + 1,
      valid: errors.length === 0,
      errors,
      isDuplicate,
      duplicateReason,
      matchedProductId,
      normalized: {
        spoolCode,
        externalId,
        manufacturer,
        materialCode,
        colourName,
        swatchHex: normalizeHex(getStr(n, 'swatchhex', 'hex', 'colorhex')),
        rfidUid,
        originalWeightG,
        remainingG: remainingG ?? 0,
        emptySpoolWeightG,
        purchaseDate: getStr(n, 'purchasedate'),
        purchaseCostCad,
        retailPriceCad,
        location,
        amsSlot,
        notes: getStr(n, 'notes'),
      },
    };
  });

  return c.json({
    total: rows.length,
    validCount: rows.filter((r) => r.valid).length,
    invalidCount: rows.filter((r) => !r.valid).length,
    duplicateCount: rows.filter((r) => r.isDuplicate).length,
    rows,
  });
});

inventoryRoutes.post('/inventory/import/commit', async (c) => {
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = bulkSpoolImportRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'Invalid import commit payload.' }, 400);
  }
  if (parsed.data.rows.length > 20) {
    return c.json({ error: 'Commit chunk size cannot exceed 20 spools per request.' }, 400);
  }

  const now = new Date().toISOString();
  const user = c.get('adminUser')!;
  let created = 0;
  let updated = 0;
  let skipped = 0;

  for (const raw of parsed.data.rows) {
    const n = normalizeRowKeys(raw);
    const colourName = getStr(n, 'colourname', 'colorname', 'colour', 'color', 'name');
    const remainingG = parseOptionalNumber(n.remainingg ?? n.remaininggrams ?? n.remaining);
    if (!colourName || remainingG === null || remainingG < 0) {
      skipped++;
      continue;
    }

    const manufacturer = getStr(n, 'manufacturer', 'brand') || 'Bambu Lab';
    const materialCode = normalizeMaterialCode(getStr(n, 'materialcode', 'material', 'materialtype') || 'PLA_BASIC');
    const externalId = getStr(n, 'externalid', 'productexternalid') || null;
    const rawCode = getStr(n, 'spoolcode', 'code').toUpperCase();
    const spoolCode = rawCode || (await generateNextSpoolCode(c.env.DB));
    const rfidUid = getStr(n, 'rfiduid', 'rfid').toUpperCase() || null;
    const originalWeightG = parseOptionalNumber(n.originalweightg ?? n.nominalweightg ?? n.weightg) ?? 1000;
    const emptySpoolWeightG = parseOptionalNumber(n.emptyspoolweightg ?? n.tareg ?? n.tare) ?? 250;
    const purchaseCostCad = parseOptionalNumber(n.purchasecostcad ?? n.purchasecost ?? n.costcad);
    const retailPriceCad = parseOptionalNumber(n.retailpricecad ?? n.retailprice);
    const location = normalizeLocation(getStr(n, 'location') || 'storage_shelf');
    const amsSlotRaw = parseOptionalNumber(n.amsslot ?? n.slot);
    const amsSlot = amsSlotRaw !== null && Number.isInteger(amsSlotRaw) && amsSlotRaw >= 1 && amsSlotRaw <= 16 ? amsSlotRaw : null;

    const existingSpool = await c.env.DB.prepare(
      `SELECT id, remaining_g FROM spools WHERE UPPER(spool_code) = UPPER(?1) OR (rfid_uid IS NOT NULL AND UPPER(rfid_uid) = UPPER(?2)) LIMIT 1`,
    )
      .bind(spoolCode, rfidUid ?? '__none__')
      .first<{ id: number; remaining_g: number }>();

    if (existingSpool) {
      if (parsed.data.duplicateStrategy === 'update') {
        const prevG = existingSpool.remaining_g;
        const deltaG = round1(remainingG - prevG);
        await c.env.DB.batch([
          c.env.DB.prepare(
            `UPDATE spools SET
               remaining_g = ?1, empty_spool_weight_g = ?2, location = ?3, ams_slot = ?4,
               purchase_cost_cad_cents = COALESCE(?5, purchase_cost_cad_cents),
               retail_replacement_cad_cents = COALESCE(?6, retail_replacement_cad_cents),
               status = ?7, last_measured_at = ?8, measurement_source = 'bulk_import',
               measurement_reliability = ?9, notes = COALESCE(NULLIF(?10, ''), notes),
               updated_at = ?8
             WHERE id = ?11`,
          ).bind(
            round1(remainingG),
            round1(emptySpoolWeightG),
            location,
            amsSlot,
            purchaseCostCad !== null ? Math.round(purchaseCostCad * 100) : null,
            retailPriceCad !== null ? Math.round(retailPriceCad * 100) : null,
            remainingG <= 0 ? 'empty' : 'active',
            now,
            MEASUREMENT_RELIABILITY.bulk_import,
            getStr(n, 'notes'),
            existingSpool.id,
          ),
          c.env.DB.prepare(
            `INSERT INTO spool_adjustments (
               spool_id, previous_g, new_g, delta_g, method, reason, is_personal_print,
               actor_type, actor_id, created_at
             ) VALUES (?1, ?2, ?3, ?4, 'bulk_import', 'Updated via bulk import', 0, 'admin', ?5, ?6)`,
          ).bind(existingSpool.id, prevG, round1(remainingG), deltaG, user.id, now),
        ]);
        updated++;
      } else {
        skipped++;
      }
      continue;
    }

    let prod = await c.env.DB.prepare(
      `SELECT id FROM filament_products
       WHERE (external_id IS NOT NULL AND LOWER(external_id) = LOWER(?1))
          OR (LOWER(manufacturer) = LOWER(?2) AND material_code = ?3 AND LOWER(colour_name) = LOWER(?4))
       LIMIT 1`,
    )
      .bind(externalId ?? '__none__', manufacturer, materialCode, colourName)
      .first<{ id: number }>();

    if (!prod) {
      if (!parsed.data.createMissingProducts) {
        skipped++;
        continue;
      }
      const hex = normalizeHex(getStr(n, 'swatchhex', 'hex', 'colorhex'));
      const extKey =
        externalId ??
        `import_${manufacturer}_${materialCode}_${colourName}_${generateRandomHex(3)}`
          .toLowerCase()
          .replace(/[^a-z0-9_]+/g, '_');
      const createdProd = await c.env.DB.prepare(
        `INSERT INTO filament_products (
           external_source, external_id, manufacturer, material_code, material_type,
           product_name, colour_name, colour_code, sku, swatch_hex, swatch_hexes_json,
           image_url, nominal_weight_g, empty_spool_weight_g, retail_price_cad_cents,
           format, supplier_url, characteristics, printer_compatibility_json,
           ams_compatible, special_orderable, is_active, created_at, updated_at
         ) VALUES ('import', ?1, ?2, ?3, ?4, ?4, ?5, '', '', ?6, ?7, '', ?8, ?9, ?10, 'spool', '', '', ?11, 1, 1, 1, ?12, ?12)`,
      )
        .bind(
          extKey,
          manufacturer,
          materialCode,
          materialCode.replace(/_/g, ' '),
          colourName,
          hex,
          JSON.stringify(hex ? [hex] : []),
          round1(originalWeightG),
          round1(emptySpoolWeightG),
          retailPriceCad !== null ? Math.round(retailPriceCad * 100) : null,
          JSON.stringify(['ABS', 'ASA', 'PETG_CF', 'PC', 'PA_CF'].includes(materialCode) ? ['X2D'] : ['X2D', 'A1_MINI']),
          now,
        )
        .run();
      prod = { id: Number(createdProd.meta.last_row_id) };
    }

    const ins = await c.env.DB.prepare(
      `INSERT INTO spools (
         spool_code, product_id, rfid_uid, original_weight_g, remaining_g, reserved_g,
         empty_spool_weight_g, purchase_date, purchase_cost_cad_cents,
         retail_replacement_cad_cents, location, ams_slot, status,
         last_measured_at, measurement_source, measurement_reliability, notes,
         created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 'bulk_import', ?14, ?15, ?13, ?13)`,
    )
      .bind(
        spoolCode,
        prod.id,
        rfidUid,
        round1(originalWeightG),
        round1(remainingG),
        round1(emptySpoolWeightG),
        getStr(n, 'purchasedate') || null,
        purchaseCostCad !== null ? Math.round(purchaseCostCad * 100) : null,
        retailPriceCad !== null ? Math.round(retailPriceCad * 100) : null,
        location,
        amsSlot,
        remainingG <= 0 ? 'empty' : 'active',
        now,
        MEASUREMENT_RELIABILITY.bulk_import,
        getStr(n, 'notes'),
      )
      .run();

    await c.env.DB.prepare(
      `INSERT INTO spool_adjustments (
         spool_id, previous_g, new_g, delta_g, method, reason, is_personal_print,
         actor_type, actor_id, created_at
       ) VALUES (?1, 0, ?2, ?2, 'bulk_import', 'Created via bulk import', 0, 'admin', ?3, ?4)`,
    )
      .bind(Number(ins.meta.last_row_id), round1(remainingG), user.id, now)
      .run();

    created++;
  }

  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'spools_bulk_import',
    entityType: 'spool',
    details: { created, updated, skipped },
  });

  return c.json({ ok: true, created, updated, skipped });
});

// ---------- RESERVATIONS & ALLOCATION PLANNER ----------

inventoryRoutes.get('/reservations', async (c) => {
  const statusFilter = c.req.query('status')?.trim() || '';
  const quoteIdFilter = Number(c.req.query('quoteId') || '0');
  const spoolIdFilter = Number(c.req.query('spoolId') || '0');

  let sql = `
    SELECT r.*,
           s.spool_code, s.location as spool_location, s.remaining_g, s.reserved_g,
           p.manufacturer, p.material_code, p.colour_name, p.swatch_hex,
           q.quote_number
    FROM spool_reservations r
    JOIN spools s ON s.id = r.spool_id
    JOIN filament_products p ON p.id = r.product_id
    LEFT JOIN quotes q ON q.id = r.quote_id
  `;
  const clauses: string[] = [];
  const binds: unknown[] = [];

  if (statusFilter) {
    clauses.push(`r.status = ?${binds.length + 1}`);
    binds.push(statusFilter);
  }
  if (quoteIdFilter > 0) {
    clauses.push(`r.quote_id = ?${binds.length + 1}`);
    binds.push(quoteIdFilter);
  }
  if (spoolIdFilter > 0) {
    clauses.push(`r.spool_id = ?${binds.length + 1}`);
    binds.push(spoolIdFilter);
  }
  if (clauses.length > 0) sql += ` WHERE ${clauses.join(' AND ')}`;
  sql += " ORDER BY (r.status = 'active') DESC, r.created_at DESC LIMIT 100";

  const result = await c.env.DB.prepare(sql).bind(...binds).all<Record<string, unknown>>();
  return c.json({
    reservations: (result.results ?? []).map((r) => ({
      id: Number(r.id),
      quoteId: r.quote_id === null ? null : Number(r.quote_id),
      quoteNumber: r.quote_number ? String(r.quote_number) : null,
      orderReference: String(r.order_reference),
      spoolId: Number(r.spool_id),
      spoolCode: String(r.spool_code),
      spoolLocation: String(r.spool_location),
      productId: Number(r.product_id),
      manufacturer: String(r.manufacturer),
      materialCode: String(r.material_code),
      colourName: String(r.colour_name),
      swatchHex: String(r.swatch_hex ?? ''),
      estimatedGrams: round1(Number(r.estimated_grams)),
      reservePercent: Number(r.reserve_percent),
      reservedGrams: round1(Number(r.reserved_grams)),
      status: String(r.status),
      riskLevel: String(r.risk_level),
      notes: String(r.notes),
      createdAt: String(r.created_at),
      resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
    })),
  });
});

inventoryRoutes.post('/reservations/plan', async (c) => {
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = reservationPlanRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'Invalid allocation plan request.', issues: parsed.error.flatten().fieldErrors }, 400);
  }

  const [activePricing, productRow, spoolRows] = await Promise.all([
    getActivePricingVersion(c.env.DB),
    c.env.DB.prepare('SELECT id, nominal_weight_g, colour_name, material_code FROM filament_products WHERE id = ?1')
      .bind(parsed.data.productId)
      .first<{ id: number; nominal_weight_g: number; colour_name: string; material_code: string }>(),
    c.env.DB.prepare(
      `SELECT id, spool_code, location, status, remaining_g, reserved_g, ams_slot
       FROM spools WHERE product_id = ?1 AND status = 'active'`,
    )
      .bind(parsed.data.productId)
      .all<{
        id: number;
        spool_code: string;
        location: SpoolLocation;
        status: SpoolStatus;
        remaining_g: number;
        reserved_g: number;
        ams_slot: number | null;
      }>(),
  ]);

  if (!productRow) return c.json({ error: 'Product not found.' }, 404);

  const reservePercent = parsed.data.reservePercent ?? activePricing.rules.inventoryReservePercent;
  const plan = planSpoolAllocation({
    spools: (spoolRows.results ?? []).map((s) => ({
      id: s.id,
      spoolCode: s.spool_code,
      location: s.location,
      status: s.status,
      remainingG: Number(s.remaining_g),
      reservedG: Number(s.reserved_g),
      amsSlot: s.ams_slot,
    })),
    nominalWeightG: productRow.nominal_weight_g,
    estimatedGrams: parsed.data.estimatedGrams,
    reservePercent,
    allowMultiSpoolSwap: parsed.data.allowMultiSpoolSwap,
  });

  return c.json({
    product: productRow,
    reservePercent,
    plan,
  });
});

inventoryRoutes.post('/reservations', async (c) => {
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = createReservationBatchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'Invalid reservation request.', issues: parsed.error.flatten().fieldErrors }, 400);
  }

  const d = parsed.data;
  const user = c.get('adminUser')!;
  const now = new Date().toISOString();

  // Look up product_id for each referenced spool so reservations always match actual spool ownership.
  const spoolProducts = new Map<number, number>();
  for (const item of d.items) {
    const row = await c.env.DB.prepare('SELECT id, product_id FROM spools WHERE id = ?1')
      .bind(item.spoolId)
      .first<{ id: number; product_id: number }>();
    if (!row) {
      return c.json({ error: `Spool #${item.spoolId} not found.` }, 404);
    }
    spoolProducts.set(item.spoolId, row.product_id);
  }

  const statements: D1PreparedStatement[] = d.items.map((item) => {
    const reservedGrams =
      item.reservedGrams !== undefined
        ? round1(item.reservedGrams)
        : Math.ceil(item.estimatedGrams * (1 + d.reservePercent / 100));
    return c.env.DB.prepare(
      `INSERT INTO spool_reservations (
         quote_id, order_reference, spool_id, product_id,
         estimated_grams, reserve_percent, reserved_grams,
         status, risk_level, notes, created_by_user_id, created_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'active', ?8, ?9, ?10, ?11)`,
    ).bind(
      d.quoteId ?? null,
      d.orderReference,
      item.spoolId,
      spoolProducts.get(item.spoolId)!,
      round1(item.estimatedGrams),
      d.reservePercent,
      reservedGrams,
      d.riskLevel,
      d.notes,
      user.id,
      now,
    );
  });

  statements.push(
    c.env.DB.prepare(
      `INSERT INTO audit_logs (actor_type, actor_id, action, entity_type, entity_id, details_json, ip_hash, created_at)
       VALUES ('admin', ?1, 'filament_reserved', 'spool_reservation', ?2, ?3, '', ?4)`,
    ).bind(
      user.id,
      d.orderReference || (d.quoteId ? `quote:${d.quoteId}` : 'manual'),
      JSON.stringify({ items: d.items.length, reservePercent: d.reservePercent }),
      now,
    ),
  );

  try {
    const results = await c.env.DB.batch(statements);
    const ids = results.slice(0, d.items.length).map((r) => Number(r.meta.last_row_id));
    return c.json({ ok: true, ids }, 201);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('INSUFFICIENT_AVAILABLE_FILAMENT')) {
      return c.json(
        { error: 'Insufficient available filament on one or more spools. Reservation rolled back atomically.' },
        409,
      );
    }
    if (msg.includes('SPOOL_NOT_ACTIVE')) {
      return c.json({ error: 'Cannot reserve filament from an inactive or empty spool.' }, 409);
    }
    throw err;
  }
});

inventoryRoutes.patch('/reservations/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid reservation ID.' }, 400);

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body.' }, 400);
  }
  const parsed = resolveReservationSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'Invalid reservation action.' }, 400);
  }

  const resRow = await c.env.DB.prepare(
    `SELECT r.*, s.remaining_g, s.spool_code
     FROM spool_reservations r
     JOIN spools s ON s.id = r.spool_id
     WHERE r.id = ?1`,
  )
    .bind(id)
    .first<{
      id: number;
      spool_id: number;
      quote_id: number | null;
      order_reference: string;
      estimated_grams: number;
      reserved_grams: number;
      status: string;
      remaining_g: number;
      spool_code: string;
    }>();

  if (!resRow) return c.json({ error: 'Reservation not found.' }, 404);
  if (resRow.status !== 'active') {
    return c.json({ error: `Reservation is already ${resRow.status}.` }, 409);
  }

  const now = new Date().toISOString();
  const user = c.get('adminUser')!;
  const action = parsed.data.action;

  if (action === 'release' || action === 'cancel') {
    const nextStatus = action === 'release' ? 'released' : 'cancelled';
    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE spool_reservations SET status = ?1, resolved_at = ?2 WHERE id = ?3 AND status = 'active'`,
      ).bind(nextStatus, now, id),
      c.env.DB.prepare(
        `INSERT INTO audit_logs (actor_type, actor_id, action, entity_type, entity_id, details_json, ip_hash, created_at)
         VALUES ('admin', ?1, 'reservation_released', 'spool_reservation', ?2, ?3, '', ?4)`,
      ).bind(user.id, String(id), JSON.stringify({ nextStatus, spoolCode: resRow.spool_code }), now),
    ]);
    return c.json({ ok: true, id, status: nextStatus });
  }

  // Consume: atomically release reservation AND deduct actual consumed filament + log business_print adjustment.
  const consumeG = round1(Math.max(0, parsed.data.actualConsumedGrams ?? resRow.estimated_grams));
  const prevG = Number(resRow.remaining_g);
  const newG = round1(Math.max(0, prevG - consumeG));
  const deltaG = round1(newG - prevG);

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE spool_reservations SET status = 'consumed', resolved_at = ?1 WHERE id = ?2 AND status = 'active'`,
    ).bind(now, id),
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
    ).bind(newG, now, MEASUREMENT_RELIABILITY.print_deduction, resRow.spool_id),
    c.env.DB.prepare(
      `INSERT INTO spool_adjustments (
         spool_id, previous_g, new_g, delta_g, method, reason, is_personal_print,
         quote_id, actor_type, actor_id, created_at
       ) VALUES (?1, ?2, ?3, ?4, 'business_print', ?5, 0, ?6, 'admin', ?7, ?8)`,
    ).bind(
      resRow.spool_id,
      prevG,
      newG,
      deltaG,
      parsed.data.reason || `Consumed for ${resRow.order_reference || `reservation #${id}`}`,
      resRow.quote_id,
      user.id,
      now,
    ),
    c.env.DB.prepare(
      `INSERT INTO audit_logs (actor_type, actor_id, action, entity_type, entity_id, details_json, ip_hash, created_at)
       VALUES ('admin', ?1, 'reservation_consumed', 'spool_reservation', ?2, ?3, '', ?4)`,
    ).bind(user.id, String(id), JSON.stringify({ consumedGrams: consumeG, spoolCode: resRow.spool_code }), now),
  ]);

  return c.json({ ok: true, id, status: 'consumed', consumedGrams: consumeG, remainingG: newG });
});
