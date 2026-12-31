import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { AVAILABILITY_LABELS, formatCad } from '@cv3dp/core';
import { api, type AdminCatalogueProduct, type ImportPreviewResponse } from '../../api/client.ts';
import { ColourSwatch } from '../../components/ColourSwatch.tsx';
import { usePublicConfig } from '../../context/ConfigContext.tsx';
import {
  CATALOGUE_IMPORT_HEADERS,
  downloadCsv,
  downloadXlsx,
  parseSpreadsheetFile,
  type SpreadsheetRow,
} from '../../utils/spreadsheets.ts';

function dollarsToCentsOrNull(val: string): number | null {
  const t = val.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}

export function AdminCataloguePage() {
  const { config } = usePublicConfig();
  const [products, setProducts] = useState<AdminCatalogueProduct[]>([]);
  const [manufacturers, setManufacturers] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [materialFilter, setMaterialFilter] = useState('');
  const [mfrFilter, setMfrFilter] = useState('');
  const [stockedOnly, setStockedOnly] = useState(false);
  const [limit, setLimit] = useState(40);

  // Edit / Create Modal
  const [editing, setEditing] = useState<AdminCatalogueProduct | null>(null);
  const [creating, setCreating] = useState(false);
  const [fMfr, setFMfr] = useState('Polymaker');
  const [fMatCode, setFMatCode] = useState('PLA_BASIC');
  const [fMatType, setFMatType] = useState('PLA');
  const [fProdName, setFProdName] = useState('PolyLite PLA');
  const [fColour, setFColour] = useState('');
  const [fColourCode, setFColourCode] = useState('');
  const [fSku, setFSku] = useState('');
  const [fHex, setFHex] = useState('#2B6CB0');
  const [fWeightG, setFWeightG] = useState('1000');
  const [fTareG, setFTareG] = useState('250');
  const [fRetailCad, setFRetailCad] = useState('');
  const [fFormat, setFFormat] = useState<'spool' | 'refill'>('spool');
  const [fSupplierUrl, setFSupplierUrl] = useState('');
  const [fSpecialOrderable, setFSpecialOrderable] = useState(true);
  const [fActive, setFActive] = useState(true);
  const [saving, setSaving] = useState(false);

  // Bulk import
  const [importRows, setImportRows] = useState<SpreadsheetRow[]>([]);
  const [importPreview, setImportPreview] = useState<ImportPreviewResponse | null>(null);
  const [importStrategy, setImportStrategy] = useState<'skip' | 'update'>('update');

  const loadCatalogue = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listAdminCatalogue();
      setProducts(res.products);
      setManufacturers(res.manufacturers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load filament catalogue.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalogue();
  }, [loadCatalogue]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (materialFilter && p.materialCode !== materialFilter) return false;
      if (mfrFilter && p.manufacturer !== mfrFilter) return false;
      if (stockedOnly && p.activeSpoolCount === 0) return false;
      if (q) {
        const hay = `${p.manufacturer} ${p.materialCode} ${p.productName} ${p.colourName} ${p.colourCode} ${p.sku}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [products, search, materialFilter, mfrFilter, stockedOnly]);

  const openEdit = (p: AdminCatalogueProduct) => {
    setCreating(false);
    setEditing(p);
    setFMfr(p.manufacturer);
    setFMatCode(p.materialCode);
    setFMatType(p.materialType);
    setFProdName(p.productName);
    setFColour(p.colourName);
    setFColourCode(p.colourCode);
    setFSku(p.sku);
    setFHex(p.swatchHex || '#CCCCCC');
    setFWeightG(String(p.nominalWeightG));
    setFTareG(String(p.emptySpoolWeightG));
    setFRetailCad(p.retailPriceCadCents !== null ? (p.retailPriceCadCents / 100).toFixed(2) : '');
    setFFormat(p.format);
    setFSupplierUrl(p.supplierUrl);
    setFSpecialOrderable(p.specialOrderable);
    setFActive(p.isActive);
  };

  const openCreate = () => {
    setEditing(null);
    setCreating(true);
    setFMfr('Polymaker');
    setFMatCode('PLA_BASIC');
    setFMatType('PLA');
    setFProdName('PLA Pro');
    setFColour('');
    setFColourCode('');
    setFSku('');
    setFHex('#0E6B5B');
    setFWeightG('1000');
    setFTareG('250');
    setFRetailCad('');
    setFFormat('spool');
    setFSupplierUrl('');
    setFSpecialOrderable(true);
    setFActive(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    const body = {
      manufacturer: fMfr.trim(),
      materialCode: fMatCode,
      materialType: fMatType.trim() || fMatCode,
      productName: fProdName.trim() || fMatType.trim(),
      colourName: fColour.trim(),
      colourCode: fColourCode.trim(),
      sku: fSku.trim(),
      swatchHex: fHex.trim(),
      nominalWeightG: Number(fWeightG) || 1000,
      emptySpoolWeightG: Number(fTareG) || 250,
      retailPriceCadCents: dollarsToCentsOrNull(fRetailCad),
      format: fFormat,
      supplierUrl: fSupplierUrl.trim(),
      specialOrderable: fSpecialOrderable,
      isActive: fActive,
    };
    try {
      if (editing) {
        await api.updateCatalogueProduct(editing.id, body);
        setNotice(`Updated ${fMfr} ${fColour}.`);
      } else {
        await api.createCatalogueProduct(body);
        setNotice(`Added ${fMfr} ${fColour} to catalogue.`);
      }
      setEditing(null);
      setCreating(false);
      await loadCatalogue();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save catalogue entry.');
    } finally {
      setSaving(false);
    }
  };

  const handleImportFile = async (file: File) => {
    setError(null);
    try {
      const rows = await parseSpreadsheetFile(file);
      setImportRows(rows);
      setImportPreview(await api.previewCatalogueImport(rows));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read spreadsheet.');
    }
  };

  const handleCommitImport = async () => {
    if (!importPreview) return;
    const validIdx = new Set(importPreview.rows.filter((r) => r.valid).map((r) => r.rowIndex - 1));
    const toCommit = importRows.filter((_, i) => validIdx.has(i));
    let created = 0;
    let updated = 0;
    let skipped = 0;
    try {
      for (let i = 0; i < toCommit.length; i += 20) {
        const res = await api.commitCatalogueImport(toCommit.slice(i, i + 20), importStrategy);
        created += res.created;
        updated += res.updated;
        skipped += res.skipped;
      }
      setImportPreview(null);
      setImportRows([]);
      setNotice(`Catalogue import done: ${created} created, ${updated} updated, ${skipped} skipped.`);
      await loadCatalogue();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Catalogue import failed.');
    }
  };

  const exportRows = (): SpreadsheetRow[] =>
    products.map((p) => ({
      external_id: p.externalId ?? '',
      manufacturer: p.manufacturer,
      material_code: p.materialCode,
      material_type: p.materialType,
      product_name: p.productName,
      colour_name: p.colourName,
      colour_code: p.colourCode,
      sku: p.sku,
      swatch_hex: p.swatchHex,
      nominal_weight_g: p.nominalWeightG,
      empty_spool_weight_g: p.emptySpoolWeightG,
      retail_price_cad: p.retailPriceCadCents !== null ? (p.retailPriceCadCents / 100).toFixed(2) : '',
      format: p.format,
      supplier_url: p.supplierUrl,
      characteristics: p.characteristics,
    }));

  return (
    <div className="stack">
      <div className="row-between">
        <div>
          <h1>Filament Catalogue</h1>
          <p className="small muted">
            {products.length} products (seeded from MIT-licensed SpoolmanDB Bambu Lab data; prices/SKUs left blank until you enter them).
          </p>
        </div>
        <div className="row" style={{ gap: '8px' }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => downloadCsv('cv3dp-catalogue.csv', CATALOGUE_IMPORT_HEADERS, exportRows())}>
            Export CSV
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void downloadXlsx('cv3dp-catalogue.xlsx', CATALOGUE_IMPORT_HEADERS, exportRows())}>
            Export Excel
          </button>
          <button id="add-catalogue-btn" type="button" className="btn btn-primary btn-sm" onClick={openCreate}>
            + Add Product
          </button>
        </div>
      </div>

      {notice && <div className="callout callout-ok small">{notice}</div>}
      {error && <div className="callout callout-danger small">{error}</div>}

      <div className="row">
        <input
          id="catalogue-search"
          className="input"
          type="search"
          placeholder="Search colour, brand, SKU, or code..."
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setLimit(40);
          }}
          style={{ flex: 1, minWidth: '200px' }}
        />
        <select
          className="select"
          value={mfrFilter}
          onChange={(e) => setMfrFilter(e.target.value)}
          style={{ width: 'auto' }}
          aria-label="Filter by manufacturer"
        >
          <option value="">All Brands</option>
          {manufacturers.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <select
          className="select"
          value={materialFilter}
          onChange={(e) => setMaterialFilter(e.target.value)}
          style={{ width: 'auto' }}
          aria-label="Filter by material"
        >
          <option value="">All Materials</option>
          {config.pricing.rules.materials.map((m) => (
            <option key={m.code} value={m.code}>
              {m.name}
            </option>
          ))}
        </select>
        <label className="checkbox-row" style={{ minHeight: 'auto', padding: 0 }}>
          <input type="checkbox" checked={stockedOnly} onChange={(e) => setStockedOnly(e.target.checked)} />
          <span className="small">Stocked only</span>
        </label>
      </div>

      {loading ? (
        <p className="small muted">Loading catalogue...</p>
      ) : (
        <>
          <div className="table-wrap">
            <table className="data-table small catalogue-table">
              <thead>
                <tr>
                  <th>Filament</th>
                  <th>Material</th>
                  <th>Stock</th>
                  <th>Retail CAD</th>
                  <th className="align-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {filtered.slice(0, limit).map((p) => (
                  <tr key={p.id}>
                    <td>
                      <div className="row" style={{ gap: '8px', flexWrap: 'nowrap' }}>
                        <ColourSwatch hex={p.swatchHex} hexes={p.swatchHexes} size={22} />
                        <div>
                          <strong>{p.colourName}</strong>
                          <div className="xsmall soft">
                            {p.manufacturer}
                            {p.colourCode ? ` · #${p.colourCode}` : ''}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div>{p.materialName}</div>
                      <div className="xsmall soft">{p.nominalWeightG} g · {p.format}</div>
                    </td>
                    <td>
                      <span className={`badge ${p.activeSpoolCount > 0 ? 'badge-ok' : ''}`}>
                        {AVAILABILITY_LABELS[p.availabilityStatus]}
                      </span>
                      {p.activeSpoolCount > 0 && (
                        <div className="xsmall mono soft">
                          {p.activeSpoolCount} spool(s) · {p.availableGrams} g avail
                        </div>
                      )}
                    </td>
                    <td className="mono"><span className="catalogue-price-label">Retail </span>
                      {p.retailPriceCadCents !== null ? formatCad(p.retailPriceCadCents) : <span className="soft">Not set</span>}
                    </td>
                    <td className="align-right">
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => openEdit(p)}>
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {filtered.length > limit && (
            <div style={{ textAlign: 'center' }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setLimit((n) => n + 40)}>
                Show More ({filtered.length - limit} remaining)
              </button>
            </div>
          )}
        </>
      )}

      <div className="panel stack-sm">
        <h3>Bulk Catalogue Import (CSV / Excel)</h3>
        <div className="row">
          <input
            type="file"
            accept=".csv,.xlsx"
            className="input"
            style={{ maxWidth: '340px' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportFile(f);
            }}
          />
          <select
            className="select"
            value={importStrategy}
            onChange={(e) => setImportStrategy(e.target.value as 'skip' | 'update')}
            style={{ width: 'auto' }}
          >
            <option value="update">Update existing</option>
            <option value="skip">Skip duplicates</option>
          </select>
          {importPreview && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleCommitImport()}>
              Commit {importPreview.validCount} Rows ({importPreview.duplicateCount} dup)
            </button>
          )}
        </div>
      </div>

      {(creating || editing) && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={editing ? 'Edit catalogue product' : 'Add catalogue product'}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setEditing(null);
              setCreating(false);
            }
          }}
        >
          <form className="modal-sheet stack" onSubmit={handleSave}>
            <div className="row-between">
              <h2>{editing ? 'Edit Filament Product' : 'Add Custom Filament'}</h2>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setEditing(null);
                  setCreating(false);
                }}
              >
                Close
              </button>
            </div>

            <div className="grid-2">
              <div className="field">
                <label htmlFor="cat-mfr">Manufacturer *</label>
                <input id="cat-mfr" className="input" required value={fMfr} onChange={(e) => setFMfr(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="cat-mat">Pricing Category *</label>
                <select id="cat-mat" className="select" value={fMatCode} onChange={(e) => setFMatCode(e.target.value)}>
                  {config.pricing.rules.materials.map((m) => (
                    <option key={m.code} value={m.code}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid-2">
              <div className="field">
                <label htmlFor="cat-colour">Colour Name *</label>
                <input id="cat-colour" className="input" required value={fColour} onChange={(e) => setFColour(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="cat-prodname">Product Name</label>
                <input id="cat-prodname" className="input" value={fProdName} onChange={(e) => setFProdName(e.target.value)} />
              </div>
            </div>

            <div className="grid-3">
              <div className="field">
                <label htmlFor="cat-hex">Swatch Hex</label>
                <input id="cat-hex" className="input mono" placeholder="#0E6B5B" value={fHex} onChange={(e) => setFHex(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="cat-code">Colour Code</label>
                <input id="cat-code" className="input mono" value={fColourCode} onChange={(e) => setFColourCode(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="cat-sku">SKU</label>
                <input id="cat-sku" className="input mono" value={fSku} onChange={(e) => setFSku(e.target.value)} />
              </div>
            </div>

            <div className="grid-3">
              <div className="field">
                <label htmlFor="cat-retail">Retail Price ($ CAD)</label>
                <input id="cat-retail" className="input mono" type="number" step="0.01" min="0" value={fRetailCad} onChange={(e) => setFRetailCad(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="cat-weight">Nominal (g)</label>
                <input id="cat-weight" className="input mono" type="number" min="1" value={fWeightG} onChange={(e) => setFWeightG(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="cat-format">Format</label>
                <select id="cat-format" className="select" value={fFormat} onChange={(e) => setFFormat(e.target.value as 'spool' | 'refill')}>
                  <option value="spool">Spool</option>
                  <option value="refill">Refill</option>
                </select>
              </div>
            </div>

            <div className="field">
              <label htmlFor="cat-url">Supplier URL (optional HTTPS)</label>
              <input id="cat-url" className="input" type="url" placeholder="https://ca.store.bambulab.com/..." value={fSupplierUrl} onChange={(e) => setFSupplierUrl(e.target.value)} />
            </div>

            <div className="row">
              <label className="checkbox-row" style={{ minHeight: 'auto', padding: 0 }}>
                <input type="checkbox" checked={fSpecialOrderable} onChange={(e) => setFSpecialOrderable(e.target.checked)} />
                <span className="small">Available by special order</span>
              </label>
              <label className="checkbox-row" style={{ minHeight: 'auto', padding: 0 }}>
                <input type="checkbox" checked={fActive} onChange={(e) => setFActive(e.target.checked)} />
                <span className="small">Active on storefront</span>
              </label>
            </div>

            <button id="save-catalogue-btn" type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Add Product'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
