import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ADJUSTMENT_METHOD_LABELS,
  RESERVE_RISK_PRESETS,
  SPOOL_LOCATIONS,
  SPOOL_LOCATION_LABELS,
  calculateRemainingFromPercent,
  calculateRemainingFromScale,
  type AdjustmentMethod,
  type SpoolLocation,
} from '@cv3dp/core';
import { useSearchParams } from 'react-router-dom';
import {
  api,
  type AdminCatalogueProduct,
  type AdminPrinterInfo,
  type AdminReservation,
  type AdminSpool,
  type AllocationPlanResponse,
  type ImportPreviewResponse,
  type SpoolAdjustmentEntry,
} from '../../api/client.ts';
import { ColourSwatch } from '../../components/ColourSwatch.tsx';
import {
  SPOOL_IMPORT_HEADERS,
  downloadCsv,
  downloadXlsx,
  parseSpreadsheetFile,
  type SpreadsheetRow,
} from '../../utils/spreadsheets.ts';

type MainTab = 'spools' | 'reservations' | 'import';
type AdjustTab = 'percent' | 'grams' | 'scale' | 'deduct';

function dollarsToCentsOrNull(val: string): number | null {
  const t = val.trim();
  if (!t) return null;
  const num = Number(t);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

export function AdminInventoryPage() {
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<MainTab>('spools');

  const [spools, setSpools] = useState<AdminSpool[]>([]);
  const [products, setProducts] = useState<AdminCatalogueProduct[]>([]);
  const [printers, setPrinters] = useState<AdminPrinterInfo[]>([]);
  const [reservations, setReservations] = useState<AdminReservation[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [locationFilter, setLocationFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('active');
  const [lowStockOnly, setLowStockOnly] = useState(searchParams.get('lowStock') === '1');

  // Add Spool Modal
  const [addOpen, setAddOpen] = useState(false);
  const [newSpoolCode, setNewSpoolCode] = useState('');
  const [newProductId, setNewProductId] = useState('');
  const [newProductSearch, setNewProductSearch] = useState('');
  const [newOrigG, setNewOrigG] = useState('1000');
  const [newRemG, setNewRemG] = useState('1000');
  const [newTareG, setNewTareG] = useState('250');
  const [newCostCad, setNewCostCad] = useState('');
  const [newRetailCad, setNewRetailCad] = useState('');
  const [newLocation, setNewLocation] = useState<SpoolLocation>('storage_shelf');
  const [newPrinterId, setNewPrinterId] = useState('');
  const [newAmsSlot, setNewAmsSlot] = useState('');
  const [newRfid, setNewRfid] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [savingAdd, setSavingAdd] = useState(false);

  // Quick Adjust Modal
  const [adjustSpool, setAdjustSpool] = useState<AdminSpool | null>(null);
  const [adjustTab, setAdjustTab] = useState<AdjustTab>('percent');
  const [adjPct, setAdjPct] = useState(75);
  const [adjGrams, setAdjGrams] = useState('');
  const [adjGrossG, setAdjGrossG] = useState('');
  const [adjTareG, setAdjTareG] = useState('250');
  const [adjDeductG, setAdjDeductG] = useState('');
  const [adjDeductMethod, setAdjDeductMethod] = useState<'business_print' | 'personal_print' | 'failed_print'>('business_print');
  const [adjReason, setAdjReason] = useState('');
  const [savingAdj, setSavingAdj] = useState(false);

  // History / Details Modal
  const [historySpool, setHistorySpool] = useState<AdminSpool | null>(null);
  const [historyRows, setHistoryRows] = useState<SpoolAdjustmentEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  // Reservations Planner
  const [planProductId, setPlanProductId] = useState('');
  const [planEstG, setPlanEstG] = useState('200');
  const [planRisk, setPlanRisk] = useState<'standard' | 'high_risk' | 'custom'>('standard');
  const [planReservePct, setPlanReservePct] = useState('15');
  const [planAllowMulti, setPlanAllowMulti] = useState(true);
  const [planOrderRef, setPlanOrderRef] = useState('');
  const [planNotes, setPlanNotes] = useState('');
  const [planResult, setPlanResult] = useState<AllocationPlanResponse | null>(null);
  const [planning, setPlanning] = useState(false);
  const [reserving, setReserving] = useState(false);

  // Consume modal
  const [consumeRes, setConsumeRes] = useState<AdminReservation | null>(null);
  const [consumeActualG, setConsumeActualG] = useState('');

  // Import / Export state
  const [importRows, setImportRows] = useState<SpreadsheetRow[]>([]);
  const [importPreview, setImportPreview] = useState<ImportPreviewResponse | null>(null);
  const [importStrategy, setImportStrategy] = useState<'skip' | 'update'>('skip');
  const [importProgress, setImportProgress] = useState<string | null>(null);
  const [manualBulkText, setManualBulkText] = useState('');

  const applySelectedProductDefaults = useCallback((product: AdminCatalogueProduct) => {
    setNewProductId(String(product.id));
    setNewOrigG(String(product.nominalWeightG));
    setNewRemG(String(product.nominalWeightG));
    setNewTareG(String(product.emptySpoolWeightG));
    setNewRetailCad(
      product.retailPriceCadCents !== null ? (product.retailPriceCadCents / 100).toFixed(2) : '',
    );
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [spRes, catRes, prRes, rRes] = await Promise.all([
        api.listSpools(),
        api.listAdminCatalogue(),
        api.getPrinters(),
        api.listReservations(),
      ]);
      setSpools(spRes.spools);
      setProducts(catRes.products);
      setPrinters(prRes.printers);
      setReservations(rRes.reservations);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load inventory.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const filteredSpools = useMemo(() => {
    const q = search.trim().toLowerCase();
    return spools.filter((s) => {
      if (statusFilter && s.status !== statusFilter) return false;
      if (locationFilter && s.location !== locationFilter) return false;
      if (lowStockOnly && !s.isLowStock) return false;
      if (q) {
        const hay = `${s.spoolCode} ${s.manufacturer} ${s.materialCode} ${s.colourName} ${s.rfidUid ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [spools, search, locationFilter, statusFilter, lowStockOnly]);

  const filteredProductsForAdd = useMemo(() => {
    const q = newProductSearch.trim().toLowerCase();
    if (!q) return products.slice(0, 80);
    const tokens = q.split(/\s+/).filter(Boolean);
    return products
      .filter((p) => {
        const hay =
          `${p.manufacturer} ${p.materialCode} ${p.materialCode.replace(/_/g, ' ')} ${p.productName} ${p.colourName} ${p.colourCode}`.toLowerCase();
        return tokens.every((t) => hay.includes(t));
      })
      .slice(0, 80);
  }, [products, newProductSearch]);

  const stockedProducts = useMemo(() => {
    const withSpools = products.filter((p) => p.activeSpoolCount > 0);
    return withSpools.length > 0 ? withSpools : products.slice(0, 60);
  }, [products]);

  useEffect(() => {
    if (filteredProductsForAdd.length === 0) {
      if (newProductId !== '') setNewProductId('');
      return;
    }
    if (!filteredProductsForAdd.some((p) => String(p.id) === newProductId)) {
      applySelectedProductDefaults(filteredProductsForAdd[0]!);
    }
  }, [filteredProductsForAdd, newProductId, applySelectedProductDefaults]);

  useEffect(() => {
    if (stockedProducts.length > 0 && !stockedProducts.some((p) => String(p.id) === planProductId)) {
      setPlanProductId(String(stockedProducts[0]!.id));
      setPlanResult(null);
    }
  }, [stockedProducts, planProductId]);

  const openAdjust = (s: AdminSpool) => {
    setAdjustSpool(s);
    setAdjustTab('percent');
    setAdjPct(s.remainingPercent);
    setAdjGrams(String(s.remainingG));
    setAdjGrossG(String(Math.round(s.remainingG + s.emptySpoolWeightG)));
    setAdjTareG(String(s.emptySpoolWeightG));
    setAdjDeductG('');
    setAdjDeductMethod('business_print');
    setAdjReason('');
    setError(null);
  };

  const openHistory = async (s: AdminSpool) => {
    setHistorySpool(s);
    setHistoryLoading(true);
    setHistoryRows([]);
    try {
      const detail = await api.getSpoolDetail(s.id);
      setHistoryRows(detail.adjustments);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load adjustment history.');
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleAddSpool = async (e: FormEvent) => {
    e.preventDefault();
    if (!newProductId) return;
    setSavingAdd(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.createSpool({
        spoolCode: newSpoolCode.trim() || undefined,
        productId: Number(newProductId),
        originalWeightG: Number(newOrigG) || 1000,
        remainingG: Number(newRemG) >= 0 ? Number(newRemG) : 0,
        emptySpoolWeightG: Number(newTareG) >= 0 ? Number(newTareG) : 250,
        purchaseCostCadCents: dollarsToCentsOrNull(newCostCad),
        retailReplacementCadCents: dollarsToCentsOrNull(newRetailCad),
        location: newLocation,
        printerId: newPrinterId ? Number(newPrinterId) : null,
        amsSlot: newAmsSlot ? Number(newAmsSlot) : null,
        rfidUid: newRfid.trim() || null,
        notes: newNotes.trim(),
      });
      setAddOpen(false);
      setNewSpoolCode('');
      setNewRfid('');
      setNewNotes('');
      setNotice(`Added spool ${res.spoolCode}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add spool.');
    } finally {
      setSavingAdd(false);
    }
  };

  const handleSaveAdjust = async (e: FormEvent) => {
    e.preventDefault();
    if (!adjustSpool) return;
    setSavingAdj(true);
    setError(null);
    setNotice(null);
    try {
      let body: Record<string, unknown>;
      if (adjustTab === 'percent') {
        body = { method: 'percent_estimate', percent: adjPct, reason: adjReason };
      } else if (adjustTab === 'grams') {
        body = { method: 'gram_estimate', grams: Number(adjGrams), reason: adjReason };
      } else if (adjustTab === 'scale') {
        body = {
          method: 'physical_weighing',
          grossWeightG: Number(adjGrossG),
          tareWeightG: Number(adjTareG),
          reason: adjReason,
        };
      } else {
        body = {
          method: adjDeductMethod,
          deductGrams: Number(adjDeductG),
          reason: adjReason,
        };
      }
      const res = await api.adjustSpool(adjustSpool.id, body);
      setAdjustSpool(null);
      setNotice(
        `Updated ${adjustSpool.spoolCode}: ${res.previousG} g → ${res.remainingG} g (${res.deltaG >= 0 ? '+' : ''}${res.deltaG} g).`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to adjust spool.');
    } finally {
      setSavingAdj(false);
    }
  };

  const handleRunPlan = async () => {
    if (!planProductId) return;
    setPlanning(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.planAllocation({
        productId: Number(planProductId),
        estimatedGrams: Math.max(1, Number(planEstG) || 0),
        reservePercent: Math.max(0, Number(planReservePct) || 0),
        allowMultiSpoolSwap: planAllowMulti,
      });
      setPlanResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to compute allocation plan.');
    } finally {
      setPlanning(false);
    }
  };

  const handleCommitReservation = async () => {
    if (!planResult || !planResult.plan.canFulfill || planResult.plan.allocations.length === 0) return;
    setReserving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.createReservations({
        orderReference: planOrderRef.trim() || 'Manual reservation',
        reservePercent: planResult.reservePercent,
        riskLevel: planRisk,
        notes: planNotes.trim(),
        items: planResult.plan.allocations.map((a) => ({
          spoolId: a.spoolId,
          estimatedGrams: Math.max(1, Number(planEstG) || 1),
          reservedGrams: a.allocateGrams,
        })),
      });
      setNotice(`Reserved ${planResult.plan.allocatedGrams} g across ${res.ids.length} spool(s).`);
      setPlanResult(null);
      setPlanOrderRef('');
      setPlanNotes('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reservation failed (rolled back atomically).');
    } finally {
      setReserving(false);
    }
  };

  const handleResolveReservation = async (
    id: number,
    action: 'consume' | 'release' | 'cancel',
    actualConsumedGrams?: number,
  ) => {
    setError(null);
    setNotice(null);
    try {
      const res = await api.resolveReservation(id, { action, actualConsumedGrams });
      setConsumeRes(null);
      setNotice(
        action === 'consume'
          ? `Reservation consumed (${res.consumedGrams} g deducted).`
          : `Reservation ${res.status}. Held filament released.`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update reservation.');
    }
  };

  const handleFileImport = async (file: File) => {
    setError(null);
    setNotice(null);
    setImportProgress(null);
    try {
      const rows = await parseSpreadsheetFile(file);
      if (rows.length === 0) {
        setError('Spreadsheet contained no data rows.');
        return;
      }
      setImportRows(rows);
      const preview = await api.previewSpoolImport(rows);
      setImportPreview(preview);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read import file.');
    }
  };

  const handleManualBulkPreview = async () => {
    setError(null);
    const lines = manualBulkText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      setError('Paste one spool per line: Manufacturer,Material,Colour,RemainingG,Location');
      return;
    }
    const rows: SpreadsheetRow[] = lines.map((line) => {
      const parts = line.split(',').map((p) => p.trim());
      return {
        manufacturer: parts[0] || 'Bambu Lab',
        material_code: parts[1] || 'PLA_BASIC',
        colour_name: parts[2] || '',
        remaining_g: parts[3] || '1000',
        location: parts[4] || 'storage_shelf',
      };
    });
    setImportRows(rows);
    try {
      const preview = await api.previewSpoolImport(rows);
      setImportPreview(preview);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to preview manual rows.');
    }
  };

  const handleCommitImport = async () => {
    if (!importPreview || importRows.length === 0) return;
    setError(null);
    setNotice(null);
    let totalCreated = 0;
    let totalUpdated = 0;
    let totalSkipped = 0;

    const validIndices = new Set(importPreview.rows.filter((r) => r.valid).map((r) => r.rowIndex - 1));
    const toCommit = importRows.filter((_, idx) => validIndices.has(idx));
    const CHUNK = 20;

    try {
      for (let i = 0; i < toCommit.length; i += CHUNK) {
        const chunk = toCommit.slice(i, i + CHUNK);
        setImportProgress(`Importing ${Math.min(i + chunk.length, toCommit.length)} / ${toCommit.length}...`);
        const res = await api.commitSpoolImport(chunk, importStrategy, true);
        totalCreated += res.created;
        totalUpdated += res.updated;
        totalSkipped += res.skipped;
      }
      setImportProgress(null);
      setImportPreview(null);
      setImportRows([]);
      setManualBulkText('');
      setNotice(`Import complete: ${totalCreated} created, ${totalUpdated} updated, ${totalSkipped} skipped.`);
      await loadAll();
    } catch (err) {
      setImportProgress(null);
      setError(err instanceof Error ? err.message : 'Bulk import failed.');
    }
  };

  const exportRows = (): SpreadsheetRow[] =>
    spools.map((s) => ({
      spool_code: s.spoolCode,
      manufacturer: s.manufacturer,
      material_code: s.materialCode,
      colour_name: s.colourName,
      swatch_hex: s.swatchHex,
      rfid_uid: s.rfidUid ?? '',
      original_weight_g: s.originalWeightG,
      remaining_g: s.remainingG,
      empty_spool_weight_g: s.emptySpoolWeightG,
      purchase_date: s.purchaseDate ?? '',
      purchase_cost_cad: s.purchaseCostCadCents !== null ? (s.purchaseCostCadCents / 100).toFixed(2) : '',
      retail_price_cad: s.retailReplacementCadCents !== null ? (s.retailReplacementCadCents / 100).toFixed(2) : '',
      location: s.location,
      ams_slot: s.amsSlot ?? '',
      notes: s.notes,
    }));

  const templateRows: SpreadsheetRow[] = [
    {
      spool_code: 'SP-0101',
      manufacturer: 'Bambu Lab',
      material_code: 'PLA_BASIC',
      colour_name: 'Black',
      swatch_hex: '#000000',
      rfid_uid: '',
      original_weight_g: 1000,
      remaining_g: 850,
      empty_spool_weight_g: 250,
      purchase_date: '2026-12-27',
      purchase_cost_cad: 22.99,
      retail_price_cad: 27.99,
      location: 'x2d_ams',
      ams_slot: 1,
      notes: 'Example row — replace with your actual spools',
    },
  ];

  const previewScaleRem = calculateRemainingFromScale(Number(adjGrossG) || 0, Number(adjTareG) || 0);
  const previewPctRem = adjustSpool ? calculateRemainingFromPercent(adjustSpool.originalWeightG, adjPct) : 0;

  return (
    <div className="stack">
      <div className="row-between">
        <div>
          <h1>Filament Inventory</h1>
          <p className="small muted">Track individual physical spools, adjust weights from your phone, and reserve filament atomically.</p>
        </div>
        <button id="add-spool-open-btn" type="button" className="btn btn-primary btn-sm" onClick={() => setAddOpen(true)}>
          + Add Spool
        </button>
      </div>

      {notice && <div id="inventory-notice" className="callout callout-ok small">{notice}</div>}
      {error && <div id="inventory-error" className="callout callout-danger small">{error}</div>}

      <div className="tabs-bar" role="tablist">
        <button
          id="tab-spools"
          type="button"
          role="tab"
          aria-selected={tab === 'spools'}
          className={`tab-btn${tab === 'spools' ? ' active' : ''}`}
          onClick={() => setTab('spools')}
        >
          Spools ({spools.filter((s) => s.status === 'active').length})
        </button>
        <button
          id="tab-reservations"
          type="button"
          role="tab"
          aria-selected={tab === 'reservations'}
          className={`tab-btn${tab === 'reservations' ? ' active' : ''}`}
          onClick={() => setTab('reservations')}
        >
          Reservations ({reservations.filter((r) => r.status === 'active').length})
        </button>
        <button
          id="tab-import"
          type="button"
          role="tab"
          aria-selected={tab === 'import'}
          className={`tab-btn${tab === 'import' ? ' active' : ''}`}
          onClick={() => setTab('import')}
        >
          Import / Export
        </button>
      </div>

      {/* ---------- SPOOLS TAB ---------- */}
      {tab === 'spools' && (
        <div className="stack">
          <div className="row">
            <input
              id="spool-search"
              className="input"
              type="search"
              placeholder="Search code, colour, brand, or RFID..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ flex: 1, minWidth: '200px' }}
            />
            <select
              className="select"
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              style={{ width: 'auto', minWidth: '170px' }}
              aria-label="Filter by location"
            >
              <option value="">All locations</option>
              {SPOOL_LOCATIONS.map((loc) => (
                <option key={loc} value={loc}>
                  {SPOOL_LOCATION_LABELS[loc]}
                </option>
              ))}
            </select>
          </div>

          <div className="chip-row">
            <button
              type="button"
              className={`chip${statusFilter === 'active' && !lowStockOnly ? ' active' : ''}`}
              onClick={() => {
                setStatusFilter('active');
                setLowStockOnly(false);
              }}
            >
              Active
            </button>
            <button
              type="button"
              className={`chip${lowStockOnly ? ' active' : ''}`}
              onClick={() => {
                setStatusFilter('active');
                setLowStockOnly((v) => !v);
              }}
            >
              Low Stock
            </button>
            <button
              type="button"
              className={`chip${statusFilter === 'empty' ? ' active' : ''}`}
              onClick={() => {
                setStatusFilter('empty');
                setLowStockOnly(false);
              }}
            >
              Empty
            </button>
            <button
              type="button"
              className={`chip${statusFilter === '' && !lowStockOnly ? ' active' : ''}`}
              onClick={() => {
                setStatusFilter('');
                setLowStockOnly(false);
              }}
            >
              All
            </button>
          </div>

          {loading ? (
            <p className="small muted">Loading spools...</p>
          ) : filteredSpools.length === 0 ? (
            <div className="panel stack-sm">
              <p className="small muted">No matching spools found.</p>
              <div>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAddOpen(true)}>
                  Add your first spool
                </button>
              </div>
            </div>
          ) : (
            <div className="grid-2">
              {filteredSpools.map((s) => {
                const physPct = s.originalWeightG > 0 ? Math.min(100, (s.remainingG / s.originalWeightG) * 100) : 0;
                const resPct = s.originalWeightG > 0 ? Math.min(physPct, (s.reservedG / s.originalWeightG) * 100) : 0;
                const availPct = Math.max(0, physPct - resPct);
                return (
                  <article
                    key={s.id}
                    className={`spool-card${s.isOverReserved ? ' over-reserved' : s.isLowStock ? ' low-stock' : ''}`}
                    data-spool-code={s.spoolCode}
                  >
                    <div className="row-between" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
                      <div className="row" style={{ gap: '10px', flexWrap: 'nowrap', minWidth: 0 }}>
                        <ColourSwatch hex={s.swatchHex} hexes={s.swatchHexes} size={30} />
                        <div style={{ minWidth: 0 }}>
                          <div className="small" style={{ fontWeight: 700 }}>
                            {s.colourName}
                          </div>
                          <div className="xsmall muted">
                            {s.manufacturer} · {s.materialCode.replace(/_/g, ' ')}
                          </div>
                        </div>
                      </div>
                      <span className="mono badge">{s.spoolCode}</span>
                    </div>

                    <div className="stack-sm" style={{ gap: '6px' }}>
                      <div
                        className={`spool-progress-track${s.isOverReserved ? ' over-reserved' : ''}`}
                        aria-label={`${s.remainingPercent}% remaining`}
                      >
                        <div className="spool-progress-physical" style={{ width: `${physPct}%` }} />
                        {resPct > 0 && (
                          <div
                            className="spool-progress-reserved"
                            style={{ left: `${availPct}%`, width: `${resPct}%` }}
                          />
                        )}
                      </div>

                      <div className="row-between xsmall mono">
                        <span>
                          Phys: <strong>{s.remainingG} g</strong> ({s.remainingPercent}%)
                        </span>
                        <span>Res: {s.reservedG} g</span>
                        <span style={{ color: s.isOverReserved ? 'var(--color-danger-ink)' : 'var(--color-accent)', fontWeight: 700 }}>
                          {s.isOverReserved ? `Short ${s.overReservedG} g` : `Avail: ${s.availableG} g`}
                        </span>
                      </div>
                    </div>

                    <div className="row-between xsmall muted">
                      <span>
                        {SPOOL_LOCATION_LABELS[s.location]}
                        {s.amsSlot ? ` · Slot ${s.amsSlot}` : ''}
                      </span>
                      <span>
                        {s.measurementSource} (R{s.measurementReliability})
                      </span>
                    </div>

                    <div className="row" style={{ gap: '8px' }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        style={{ flex: 1 }}
                        onClick={() => openAdjust(s)}
                      >
                        Adjust
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => void openHistory(s)}
                      >
                        History
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ---------- RESERVATIONS TAB ---------- */}
      {tab === 'reservations' && (
        <div className="stack-lg">
          <div className="panel stack">
            <h2>Allocation Planner &amp; Reserve</h2>
            <p className="xsmall muted">
              Checks active spools atomically so two confirmed orders can never reserve the same filament. Default 15% buffer covers minor purge variance (use 100% if a full reprint may be needed).
            </p>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="plan-product">Filament Product</label>
                <select
                  id="plan-product"
                  className="select"
                  value={planProductId}
                  onChange={(e) => {
                    setPlanProductId(e.target.value);
                    setPlanResult(null);
                  }}
                >
                  {stockedProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.manufacturer} {p.materialCode.replace(/_/g, ' ')} — {p.colourName} ({p.availableGrams} g avail)
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="plan-ref">Order / Quote Reference</label>
                <input
                  id="plan-ref"
                  className="input"
                  placeholder="e.g. CV-2026-0001"
                  value={planOrderRef}
                  onChange={(e) => setPlanOrderRef(e.target.value)}
                />
              </div>
            </div>

            <div className="grid-3 align-end">
              <div className="field">
                <label htmlFor="plan-grams">Estimated Print Grams</label>
                <input
                  id="plan-grams"
                  className="input mono"
                  type="number"
                  min="1"
                  step="1"
                  value={planEstG}
                  onChange={(e) => {
                    setPlanEstG(e.target.value);
                    setPlanResult(null);
                  }}
                />
              </div>
              <div className="field">
                <label htmlFor="plan-risk">Reserve Risk Preset</label>
                <select
                  id="plan-risk"
                  className="select"
                  value={planRisk}
                  onChange={(e) => {
                    const next = e.target.value as 'standard' | 'high_risk' | 'custom';
                    setPlanRisk(next);
                    if (next === 'standard') setPlanReservePct(String(RESERVE_RISK_PRESETS.standard.percent));
                    if (next === 'high_risk') setPlanReservePct(String(RESERVE_RISK_PRESETS.high_risk.percent));
                    setPlanResult(null);
                  }}
                >
                  <option value="standard">Standard (15%)</option>
                  <option value="high_risk">High Risk / Full Reprint (100%)</option>
                  <option value="custom">Custom %</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="plan-pct">Reserve Buffer (%)</label>
                <input
                  id="plan-pct"
                  className="input mono"
                  type="number"
                  min="0"
                  max="300"
                  value={planReservePct}
                  onChange={(e) => {
                    setPlanReservePct(e.target.value);
                    setPlanRisk('custom');
                    setPlanResult(null);
                  }}
                />
              </div>
            </div>

            <label className="checkbox-row" style={{ minHeight: 'auto', padding: 0 }}>
              <input
                type="checkbox"
                checked={planAllowMulti}
                onChange={(e) => {
                  setPlanAllowMulti(e.target.checked);
                  setPlanResult(null);
                }}
              />
              <span className="small">Allow splitting across multiple spools (AMS auto-refill or manual swap)</span>
            </label>

            <div>
              <button
                id="plan-allocation-btn"
                type="button"
                className="btn btn-secondary"
                onClick={() => void handleRunPlan()}
                disabled={planning}
              >
                {planning ? 'Checking Spools...' : 'Check Allocation Plan'}
              </button>
            </div>

            {planResult && (
              <div className={`callout ${planResult.plan.canFulfill ? 'callout-ok' : 'callout-warn'} stack-sm`}>
                <div className="row-between">
                  <strong>
                    Required with {planResult.reservePercent}% reserve:{' '}
                    <span id="plan-required-g" className="mono">{planResult.plan.requiredGrams} g</span>
                  </strong>
                  <span className="badge">
                    {planResult.plan.canFulfill
                      ? planResult.plan.requiresSpoolChange
                        ? 'Multi-Spool Split'
                        : 'Single Spool OK'
                      : 'Insufficient Stock'}
                  </span>
                </div>
                {planResult.plan.reprintWarning && (
                  <p className="xsmall">
                    Note: A {planResult.reservePercent}% reserve may not cover a complete failed reprint (consider 100% for risky prints).
                  </p>
                )}
                {planResult.plan.allocations.length > 0 && (
                  <ul className="spec-list" style={{ margin: 0 }}>
                    {planResult.plan.allocations.map((a) => (
                      <li key={a.spoolId} style={{ padding: '6px 0' }}>
                        <span className="mono">
                          {a.spoolCode} ({SPOOL_LOCATION_LABELS[a.location]}
                          {a.amsSlot ? ` #${a.amsSlot}` : ''})
                        </span>
                        <span className="mono">{a.allocateGrams} g of {a.availableBeforeG} g avail</span>
                      </li>
                    ))}
                  </ul>
                )}
                {planResult.plan.needsSpecialOrder && (
                  <p className="small">
                    Shortfall: <strong className="mono">{planResult.plan.shortfallGrams} g</strong> — recommend ordering{' '}
                    <strong>{planResult.plan.recommendedSpoolsToOrder}</strong> spool(s).
                  </p>
                )}
                {planResult.plan.canFulfill && (
                  <div className="row">
                    <button
                      id="commit-reservation-btn"
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => void handleCommitReservation()}
                      disabled={reserving}
                    >
                      {reserving ? 'Reserving...' : 'Reserve Filament Atomically'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="panel stack">
            <h2>Reservation Ledger</h2>
            {reservations.length === 0 ? (
              <p className="small muted">No filament reservations recorded yet.</p>
            ) : (
              <div className="stack-sm">
                {reservations.map((r) => (
                  <div key={r.id} className="panel-subtle stack-sm">
                    <div className="row-between">
                      <div className="row" style={{ gap: '8px' }}>
                        <ColourSwatch hex={r.swatchHex} size={20} />
                        <div>
                          <strong className="small">
                            {r.orderReference || r.quoteNumber || `Reservation #${r.id}`}
                          </strong>
                          <div className="xsmall mono soft">
                            {r.spoolCode} · {r.materialCode.replace(/_/g, ' ')} ({r.colourName})
                          </div>
                        </div>
                      </div>
                      <span
                        className={`badge ${
                          r.status === 'active'
                            ? 'badge-accent'
                            : r.status === 'consumed'
                              ? 'badge-ok'
                              : ''
                        }`}
                      >
                        {r.status}
                      </span>
                    </div>

                    <div className="row-between xsmall mono muted">
                      <span>Est: {r.estimatedGrams} g (+{r.reservePercent}%)</span>
                      <span>
                        Held: <strong>{r.reservedGrams} g</strong>
                      </span>
                    </div>

                    {r.status === 'active' && (
                      <div className="row" style={{ gap: '8px' }}>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => {
                            setConsumeRes(r);
                            setConsumeActualG(String(r.estimatedGrams));
                          }}
                        >
                          Mark Consumed
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void handleResolveReservation(r.id, 'release')}
                        >
                          Release
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => void handleResolveReservation(r.id, 'cancel')}
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ---------- IMPORT / EXPORT TAB ---------- */}
      {tab === 'import' && (
        <div className="stack-lg">
          <div className="panel stack">
            <h2>Export Inventory Backup</h2>
            <p className="small muted">Download all physical spools (including purchase cost &amp; RFID) or grab a blank import template.</p>
            <div className="row">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => downloadCsv('cv3dp-spool-template.csv', SPOOL_IMPORT_HEADERS, templateRows)}
              >
                Download CSV Template
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void downloadXlsx('cv3dp-spool-template.xlsx', SPOOL_IMPORT_HEADERS, templateRows)}
              >
                Download Excel Template
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => downloadCsv('cv3dp-spools-backup.csv', SPOOL_IMPORT_HEADERS, exportRows())}
              >
                Export CSV ({spools.length})
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void downloadXlsx('cv3dp-spools-backup.xlsx', SPOOL_IMPORT_HEADERS, exportRows())}
              >
                Export Excel (.xlsx)
              </button>
            </div>
          </div>

          <div className="panel stack">
            <h2>Bulk Import Spools (CSV / Excel)</h2>
            <div className="field">
              <label htmlFor="spool-import-file">Upload .csv or .xlsx spreadsheet</label>
              <input
                id="spool-import-file"
                className="input"
                type="file"
                accept=".csv,.xlsx"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleFileImport(file);
                }}
              />
            </div>

            <div className="field">
              <label htmlFor="manual-bulk-textarea">Or paste quick bulk rows (CSV)</label>
              <textarea
                id="manual-bulk-textarea"
                className="textarea mono xsmall"
                placeholder="Bambu Lab,PLA_BASIC,Black,850,x2d_ams&#10;Polymaker,PETG_BASIC_HF,Teal,1000,storage_shelf"
                value={manualBulkText}
                onChange={(e) => setManualBulkText(e.target.value)}
              />
              <div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void handleManualBulkPreview()}
                >
                  Preview Pasted Rows
                </button>
              </div>
            </div>

            {importPreview && (
              <div className="stack">
                <div className="callout small row-between">
                  <span>
                    <strong>{importPreview.total}</strong> rows ·{' '}
                    <strong>{importPreview.validCount}</strong> valid ·{' '}
                    <strong>{importPreview.duplicateCount}</strong> duplicate ·{' '}
                    <strong>{importPreview.invalidCount}</strong> invalid
                  </span>
                  <select
                    className="select"
                    value={importStrategy}
                    onChange={(e) => setImportStrategy(e.target.value as 'skip' | 'update')}
                    style={{ width: 'auto' }}
                    aria-label="Duplicate handling strategy"
                  >
                    <option value="skip">Skip duplicates</option>
                    <option value="update">Update existing</option>
                  </select>
                </div>

                <div className="table-wrap">
                  <table className="data-table small">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Code</th>
                        <th>Filament</th>
                        <th>Remaining</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {importPreview.rows.slice(0, 50).map((r) => (
                        <tr key={r.rowIndex}>
                          <td className="mono">{r.rowIndex}</td>
                          <td className="mono">{String(r.normalized.spoolCode || 'Auto')}</td>
                          <td>
                            {String(r.normalized.manufacturer)} {String(r.normalized.materialCode)} —{' '}
                            {String(r.normalized.colourName)}
                          </td>
                          <td className="mono">{String(r.normalized.remainingG)} g</td>
                          <td>
                            {!r.valid ? (
                              <span className="badge badge-danger">{r.errors.join(', ')}</span>
                            ) : r.isDuplicate ? (
                              <span className="badge badge-warn">{r.duplicateReason || 'Duplicate'}</span>
                            ) : (
                              <span className="badge badge-ok">Ready</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {importProgress && <p className="small muted mono">{importProgress}</p>}

                <div className="row">
                  <button
                    id="commit-spool-import-btn"
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void handleCommitImport()}
                    disabled={importPreview.validCount === 0 || Boolean(importProgress)}
                  >
                    Commit {importPreview.validCount} Valid Row(s)
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => {
                      setImportPreview(null);
                      setImportRows([]);
                    }}
                  >
                    Clear Preview
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ---------- ADD SPOOL MODAL ---------- */}
      {addOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Add physical spool"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAddOpen(false);
          }}
        >
          <form className="modal-sheet stack" onSubmit={handleAddSpool}>
            <div className="row-between">
              <h2>Add Physical Spool</h2>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAddOpen(false)}>
                Close
              </button>
            </div>

            <div className="field">
              <label htmlFor="add-prod-search">Search Catalogue Product</label>
              <input
                id="add-prod-search"
                className="input"
                placeholder="Type e.g. PLA Black, Matte, PETG..."
                value={newProductSearch}
                onChange={(e) => setNewProductSearch(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="add-prod-select">Filament Product *</label>
              <select
                id="add-prod-select"
                className="select"
                required
                value={newProductId}
                onChange={(e) => {
                  const found = products.find((p) => String(p.id) === e.target.value);
                  if (found) {
                    applySelectedProductDefaults(found);
                  } else {
                    setNewProductId(e.target.value);
                  }
                }}
              >
                {filteredProductsForAdd.length === 0 ? (
                  <option value="" disabled>
                    No matching catalogue products
                  </option>
                ) : (
                  filteredProductsForAdd.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.manufacturer} · {p.materialCode.replace(/_/g, ' ')} · {p.colourName} ({p.nominalWeightG}g)
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="grid-3">
              <div className="field">
                <label htmlFor="add-orig-g">Original (g)</label>
                <input id="add-orig-g" className="input mono" type="number" min="1" value={newOrigG} onChange={(e) => setNewOrigG(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="add-rem-g">Remaining (g)</label>
                <input id="add-rem-g" className="input mono" type="number" min="0" value={newRemG} onChange={(e) => setNewRemG(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="add-tare-g">Empty Spool (g)</label>
                <input id="add-tare-g" className="input mono" type="number" min="0" value={newTareG} onChange={(e) => setNewTareG(e.target.value)} />
              </div>
            </div>

            <div className="grid-2">
              <div className="field">
                <label htmlFor="add-loc">Location</label>
                <select id="add-loc" className="select" value={newLocation} onChange={(e) => setNewLocation(e.target.value as SpoolLocation)}>
                  {SPOOL_LOCATIONS.map((loc) => (
                    <option key={loc} value={loc}>
                      {SPOOL_LOCATION_LABELS[loc]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="add-slot">AMS Slot (optional)</label>
                <input id="add-slot" className="input mono" type="number" min="1" max="16" value={newAmsSlot} onChange={(e) => setNewAmsSlot(e.target.value)} />
              </div>
            </div>

            <div className="grid-3">
              <div className="field">
                <label htmlFor="add-code">Spool Code (auto)</label>
                <input id="add-code" className="input mono" placeholder="SP-0001" value={newSpoolCode} onChange={(e) => setNewSpoolCode(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="add-cost">Purchase ($ CAD)</label>
                <input id="add-cost" className="input mono" type="number" step="0.01" min="0" value={newCostCad} onChange={(e) => setNewCostCad(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="add-retail">Retail Repl. ($)</label>
                <input id="add-retail" className="input mono" type="number" step="0.01" min="0" value={newRetailCad} onChange={(e) => setNewRetailCad(e.target.value)} />
              </div>
            </div>

            <div className="grid-2">
              <div className="field">
                <label htmlFor="add-printer">Assigned Printer</label>
                <select id="add-printer" className="select" value={newPrinterId} onChange={(e) => setNewPrinterId(e.target.value)}>
                  <option value="">Unassigned</option>
                  {printers.map((pr) => (
                    <option key={pr.id} value={pr.id}>
                      {pr.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="add-rfid">RFID UID (optional)</label>
                <input id="add-rfid" className="input mono" value={newRfid} onChange={(e) => setNewRfid(e.target.value)} />
              </div>
            </div>

            <div className="field">
              <label htmlFor="add-notes">Notes (optional)</label>
              <input id="add-notes" className="input" value={newNotes} onChange={(e) => setNewNotes(e.target.value)} />
            </div>

            <button id="save-new-spool-btn" type="submit" className="btn btn-primary" disabled={savingAdd || !newProductId}>
              {savingAdd ? 'Adding Spool...' : 'Add Spool to Inventory'}
            </button>
          </form>
        </div>
      )}

      {/* ---------- QUICK ADJUST MODAL ---------- */}
      {adjustSpool && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Adjust ${adjustSpool.spoolCode}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setAdjustSpool(null);
          }}
        >
          <form className="modal-sheet stack" onSubmit={handleSaveAdjust}>
            <div className="row-between">
              <div className="row" style={{ gap: '10px' }}>
                <ColourSwatch hex={adjustSpool.swatchHex} size={26} />
                <div>
                  <h3>
                    {adjustSpool.spoolCode} · {adjustSpool.colourName}
                  </h3>
                  <div className="xsmall muted mono">
                    Current: {adjustSpool.remainingG} g · Reserved: {adjustSpool.reservedG} g
                  </div>
                </div>
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAdjustSpool(null)}>
                Close
              </button>
            </div>

            <div className="tabs-bar">
              <button type="button" className={`tab-btn${adjustTab === 'percent' ? ' active' : ''}`} onClick={() => setAdjustTab('percent')}>
                % Quick
              </button>
              <button type="button" className={`tab-btn${adjustTab === 'grams' ? ' active' : ''}`} onClick={() => setAdjustTab('grams')}>
                Grams
              </button>
              <button type="button" className={`tab-btn${adjustTab === 'scale' ? ' active' : ''}`} onClick={() => setAdjustTab('scale')}>
                Scale
              </button>
              <button type="button" className={`tab-btn${adjustTab === 'deduct' ? ' active' : ''}`} onClick={() => setAdjustTab('deduct')}>
                Print / Waste
              </button>
            </div>

            {adjustTab === 'percent' && (
              <div className="stack-sm">
                <div className="quick-pct-grid">
                  {[100, 75, 50, 25, 0].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      className={`pct-btn${adjPct === pct ? ' active' : ''}`}
                      onClick={() => setAdjPct(pct)}
                    >
                      {pct === 0 ? 'Empty' : `${pct}%`}
                    </button>
                  ))}
                </div>
                <input
                  className="range-input"
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  value={adjPct}
                  onChange={(e) => setAdjPct(Number(e.target.value))}
                  aria-label="Remaining percentage slider"
                />
                <div className="row-between small mono">
                  <span>{adjPct}% of {adjustSpool.originalWeightG} g</span>
                  <strong>→ {previewPctRem} g remaining</strong>
                </div>
              </div>
            )}

            {adjustTab === 'grams' && (
              <div className="field">
                <label htmlFor="adj-grams-input">Estimated Remaining Grams</label>
                <input
                  id="adj-grams-input"
                  className="input mono"
                  type="number"
                  min="0"
                  step="0.1"
                  value={adjGrams}
                  onChange={(e) => setAdjGrams(e.target.value)}
                />
              </div>
            )}

            {adjustTab === 'scale' && (
              <div className="stack-sm">
                <div className="grid-2">
                  <div className="field">
                    <label htmlFor="adj-gross-input">Total Scale Weight (g)</label>
                    <input
                      id="adj-gross-input"
                      className="input mono"
                      type="number"
                      min="0"
                      step="0.1"
                      value={adjGrossG}
                      onChange={(e) => setAdjGrossG(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="adj-tare-input">Empty Spool Tare (g)</label>
                    <input
                      id="adj-tare-input"
                      className="input mono"
                      type="number"
                      min="0"
                      step="0.1"
                      value={adjTareG}
                      onChange={(e) => setAdjTareG(e.target.value)}
                    />
                  </div>
                </div>
                <div className="callout callout-ok small mono">
                  Calculated remaining filament: <strong>{previewScaleRem} g</strong> (highest reliability R5)
                </div>
              </div>
            )}

            {adjustTab === 'deduct' && (
              <div className="stack-sm">
                <div className="field">
                  <label htmlFor="adj-deduct-type">Deduction Type</label>
                  <select
                    id="adj-deduct-type"
                    className="select"
                    value={adjDeductMethod}
                    onChange={(e) =>
                      setAdjDeductMethod(
                        e.target.value as 'business_print' | 'personal_print' | 'failed_print',
                      )
                    }
                  >
                    <option value="business_print">Business Print Consumption</option>
                    <option value="personal_print">Personal Print (No Revenue)</option>
                    <option value="failed_print">Failed Print Waste</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="adj-deduct-g">Grams Used / Wasted</label>
                  <input
                    id="adj-deduct-g"
                    className="input mono"
                    type="number"
                    min="0.1"
                    step="0.1"
                    required
                    value={adjDeductG}
                    onChange={(e) => setAdjDeductG(e.target.value)}
                  />
                </div>
              </div>
            )}

            <div className="field">
              <label htmlFor="adj-reason">Reason / Note (optional)</label>
              <input
                id="adj-reason"
                className="input"
                placeholder="e.g. Checked on kitchen scale"
                value={adjReason}
                onChange={(e) => setAdjReason(e.target.value)}
              />
            </div>

            <button id="save-adjust-btn" type="submit" className="btn btn-primary" disabled={savingAdj}>
              {savingAdj ? 'Saving...' : 'Save Adjustment'}
            </button>
          </form>
        </div>
      )}

      {/* ---------- HISTORY MODAL ---------- */}
      {historySpool && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Adjustment history for ${historySpool.spoolCode}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setHistorySpool(null);
          }}
        >
          <div className="modal-sheet stack">
            <div className="row-between">
              <h3>{historySpool.spoolCode} Adjustment History</h3>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setHistorySpool(null)}>
                Close
              </button>
            </div>
            {historyLoading ? (
              <p className="small muted">Loading history...</p>
            ) : historyRows.length === 0 ? (
              <p className="small muted">No adjustments recorded yet.</p>
            ) : (
              <div className="stack-sm">
                {historyRows.map((a) => (
                  <div key={a.id} className="panel-subtle stack-sm" style={{ gap: '4px' }}>
                    <div className="row-between small">
                      <strong>{ADJUSTMENT_METHOD_LABELS[a.method as AdjustmentMethod] ?? a.method}</strong>
                      <span className="mono" style={{ fontWeight: 700 }}>
                        {a.deltaG >= 0 ? '+' : ''}
                        {a.deltaG} g
                      </span>
                    </div>
                    <div className="row-between xsmall muted">
                      <span>
                        {a.previousG} g → {a.newG} g
                        {a.isPersonalPrint && (
                          <span className="badge" style={{ marginLeft: '6px' }}>
                            Personal
                          </span>
                        )}
                      </span>
                      <span className="mono">{new Date(a.createdAt).toLocaleString('en-CA')}</span>
                    </div>
                    {a.reason && <div className="xsmall soft">{a.reason}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ---------- CONSUME RESERVATION MODAL ---------- */}
      {consumeRes && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Consume reservation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConsumeRes(null);
          }}
        >
          <div className="modal-sheet stack">
            <div className="row-between">
              <h3>Mark Consumed ({consumeRes.spoolCode})</h3>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConsumeRes(null)}>
                Close
              </button>
            </div>
            <p className="small muted">
              Releases the <strong>{consumeRes.reservedGrams} g</strong> hold and deducts the actual filament used as a business print.
            </p>
            <div className="field">
              <label htmlFor="consume-actual-g">Actual Filament Consumed (g)</label>
              <input
                id="consume-actual-g"
                className="input mono"
                type="number"
                min="0"
                step="0.5"
                value={consumeActualG}
                onChange={(e) => setConsumeActualG(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() =>
                void handleResolveReservation(consumeRes.id, 'consume', Number(consumeActualG) || 0)
              }
            >
              Confirm Consumption ({consumeActualG} g)
            </button>
            <p className="xsmall soft">
              Realized spool costs and profit margins are tracked automatically in Reports &amp; Tax.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
