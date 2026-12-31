import { FilamentComparison } from '../components/FilamentComparison.tsx';
import { useEffect, useMemo, useState } from 'react';
import {
  AVAILABILITY_LABELS,
  calculateQuote,
  formatCad,
  formatDuration,
  type QuoteCalculationInput,
  type QuoteCalculationResult,
} from '@cv3dp/core';
import { Link } from 'react-router-dom';
import { api, type PublicCatalogueItem } from '../api/client.ts';
import { usePublicConfig } from '../context/ConfigContext.tsx';

interface EditableFilament {
  id: number;
  materialCode: string;
  colourName: string;
  productId?: number;
  grams: string;
}

interface EditablePlate {
  id: number;
  name: string;
  copies: string;
  quantitiesAlreadyMultiplied: boolean;
  hours: string;
  minutes: string;
  filaments: EditableFilament[];
}

export function EstimatePage() {
  const { config, loading: configLoading, isLive, retrying, refreshConfig } = usePublicConfig();
  const { pricing } = config;
  const defaultMaterial = pricing.rules.materials[0]?.code ?? 'PLA_BASIC';

  const [nextId, setNextId] = useState(10);
  const [plates, setPlates] = useState<EditablePlate[]>([
    {
      id: 1,
      name: 'Plate 1',
      copies: '1',
      quantitiesAlreadyMultiplied: false,
      hours: '4',
      minutes: '0',
      filaments: [{ id: 2, materialCode: defaultMaterial, colourName: '', grams: '100' }],
    },
  ]);
  const [finishingHours, setFinishingHours] = useState('0');
  const [isRush, setIsRush] = useState(false);
  const [stockStatus, setStockStatus] = useState<'in_stock' | 'insufficient_stock' | 'special_order'>('in_stock');
  const [catalogue, setCatalogue] = useState<PublicCatalogueItem[]>([]);
  const [catalogueError, setCatalogueError] = useState<string | null>(null);
  const [serverVerified, setServerVerified] = useState<QuoteCalculationResult | null>(null);
  const [detectedStockStatus, setDetectedStockStatus] = useState<
    'in_stock' | 'insufficient_stock' | 'special_order' | null
  >(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [advancedMode, setAdvancedMode] = useState(false);
  const [verifyRetrySeq, setVerifyRetrySeq] = useState(0);
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState<{ code: string; summary: string } | null>(null);
  const [promoStatusError, setPromoStatusError] = useState<string | null>(null);
  const [promoChecking, setPromoChecking] = useState(false);

  const loadCatalogue = () => {
    api
      .getPublicCatalogue()
      .then((res) => {
        setCatalogue(res.items);
        setCatalogueError(null);
      })
      .catch(() => {
        setCatalogueError('Live colour stock could not be loaded. Rates still calculate normally.');
      });
  };

  useEffect(() => {
    loadCatalogue();
  }, []);

  // Auto-open Advanced mode if user adds extra plates, extra filaments, or add-on hours
  useEffect(() => {
    if (
      plates.length > 1 ||
      plates.some((p) => p.filaments.length > 1) ||
      Number(finishingHours) > 0
    ) {
      setAdvancedMode(true);
    }
  }, [plates, finishingHours]);

  const calcInput: QuoteCalculationInput = useMemo(
    () => ({
      plates: plates.map((p) => ({
        name: p.name,
        copies: Math.max(1, Math.floor(Number(p.copies) || 1)),
        quantitiesAlreadyMultiplied: p.quantitiesAlreadyMultiplied,
        printTimeMinutes:
          Math.max(0, Number(p.hours) || 0) * 60 + Math.max(0, Number(p.minutes) || 0),
        filaments: p.filaments.map((f) => ({
          materialCode: f.materialCode,
          colourName: f.colourName.trim() || undefined,
          ...(f.productId ? { productId: f.productId } : {}),
          totalGrams: Math.max(0, Number(f.grams) || 0),
        })),
      })),
      cadDesignHours: 0,
      finishingHours: Math.max(0, Number(finishingHours) || 0),
      isRush,
      specialOrders: [],
      discountPercent: 0,
      discountFixedCents: 0,
      stockStatus,
      classification: 'instant_estimate',
    }),
    [plates, finishingHours, isRush, stockStatus],
  );

  const estimate = useMemo(
    () => calculateQuote(calcInput, pricing.rules),
    [calcInput, pricing.rules],
  );

  const appliedPromoCode = appliedPromo?.code ?? '';
  const calcSignature = JSON.stringify({ ...calcInput, promoCode: appliedPromoCode });

  const handleApplyPromo = async () => {
    const cleaned = promoInput.trim().toUpperCase();
    if (!cleaned) {
      setPromoStatusError('Enter a discount code.');
      return;
    }
    setPromoChecking(true);
    setPromoStatusError(null);
    try {
      const res = await api.validatePromoCode(cleaned);
      if (res.valid) {
        clearServerVerification();
        setAppliedPromo({ code: res.code, summary: res.summary });
        setPromoInput(res.code);
      } else {
        setAppliedPromo(null);
        setPromoStatusError('Invalid or expired discount code.');
      }
    } catch (err) {
      setAppliedPromo(null);
      setPromoStatusError(err instanceof Error ? err.message : 'Invalid or expired discount code.');
    } finally {
      setPromoChecking(false);
    }
  };

  const handleRemovePromo = () => {
    clearServerVerification();
    setAppliedPromo(null);
    setPromoInput('');
    setPromoStatusError(null);
  };

  // Debounced automatic server verification (400 ms) whenever live API is reachable
  useEffect(() => {
    if (configLoading || !isLive) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setVerifying(true);
      setVerifyError(null);
      api
        .calculateEstimate(appliedPromoCode ? { ...calcInput, promoCode: appliedPromoCode } : calcInput)
        .then((res) => {
          if (cancelled) return;
          setServerVerified(res.estimate);
          setDetectedStockStatus(res.overallStockStatus ?? null);
          if (res.promoError) {
            setPromoStatusError(res.promoError);
          }
        })
        .catch((err) => {
          if (cancelled) return;
          setServerVerified(null);
          setVerifyError(err instanceof Error ? err.message : 'Unable to verify estimate.');
        })
        .finally(() => {
          if (!cancelled) setVerifying(false);
        });
    }, 400);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calcSignature, configLoading, isLive, verifyRetrySeq]);

  const shownEstimate = serverVerified ?? estimate;

  const clearServerVerification = () => {
    if (serverVerified) setServerVerified(null);
    if (detectedStockStatus) setDetectedStockStatus(null);
    if (verifyError) setVerifyError(null);
  };

  const updatePlate = (plateId: number, patch: Partial<EditablePlate>) => {
    clearServerVerification();
    setPlates((prev) => prev.map((p) => (p.id === plateId ? { ...p, ...patch } : p)));
  };

  const addPlate = () => {
    clearServerVerification();
    setAdvancedMode(true);
    const id1 = nextId;
    const id2 = nextId + 1;
    setNextId((n) => n + 2);
    setPlates((prev) => [
      ...prev,
      {
        id: id1,
        name: `Plate ${prev.length + 1}`,
        copies: '1',
        quantitiesAlreadyMultiplied: false,
        hours: '0',
        minutes: '0',
        filaments: [{ id: id2, materialCode: defaultMaterial, colourName: '', grams: '0' }],
      },
    ]);
  };

  const removePlate = (plateId: number) => {
    clearServerVerification();
    setPlates((prev) => (prev.length > 1 ? prev.filter((p) => p.id !== plateId) : prev));
  };

  const addFilament = (plateId: number) => {
    clearServerVerification();
    const id = nextId;
    setNextId((n) => n + 1);
    setPlates((prev) =>
      prev.map((p) =>
        p.id === plateId
          ? {
              ...p,
              filaments: [
                ...p.filaments,
                { id, materialCode: defaultMaterial, colourName: '', grams: '0' },
              ],
            }
          : p,
      ),
    );
  };

  const updateFilament = (plateId: number, filId: number, patch: Partial<EditableFilament>) => {
    clearServerVerification();
    setPlates((prev) =>
      prev.map((p) =>
        p.id === plateId
          ? {
              ...p,
              filaments: p.filaments.map((f) => (f.id === filId ? { ...f, ...patch } : f)),
            }
          : p,
      ),
    );
  };

  const removeFilament = (plateId: number, filId: number) => {
    clearServerVerification();
    setPlates((prev) =>
      prev.map((p) =>
        p.id === plateId && p.filaments.length > 1
          ? { ...p, filaments: p.filaments.filter((f) => f.id !== filId) }
          : p,
      ),
    );
  };

  const firstPlate = plates[0];
  const firstFil = firstPlate?.filaments[0];
  const prefillParams = new URLSearchParams();
  prefillParams.set('from', 'estimate');
  if (firstFil) {
    prefillParams.set('material', firstFil.materialCode);
    if (firstFil.colourName) prefillParams.set('colour', firstFil.colourName);
    if (firstFil.productId) prefillParams.set('productId', String(firstFil.productId));
  }
  if (shownEstimate.totalFilamentGrams > 0) {
    prefillParams.set('grams', String(shownEstimate.totalFilamentGrams));
  }
  if (shownEstimate.totalPrintMinutes > 0) {
    prefillParams.set('minutes', String(shownEstimate.totalPrintMinutes));
  }
  if (isRush) prefillParams.set('rush', '1');
  if (appliedPromo) prefillParams.set('promo', appliedPromo.code);

  const estimateTransfer = {
    calcInput: detectedStockStatus
      ? { ...calcInput, stockStatus: detectedStockStatus }
      : calcInput,
    summary: shownEstimate,
    ...(appliedPromo ? { promoCode: appliedPromo.code, promoSummary: appliedPromo.summary } : {}),
  };

  return (
    <div className="stack-lg">
      <div className="section-header" style={{ marginBottom: 0 }}>
        <h1>Instant Estimate Calculator</h1>
        <p className="muted">
          Know your sliced grams and printing time from Bambu Studio or MakerWorld? Enter them below for an estimate in Canadian dollars.
        </p>
      </div>

      {!configLoading && !isLive && (
        <div className="callout callout-warn row-between small" style={{ gap: '8px', flexWrap: 'wrap' }}>
          <span>Using built-in default rates because live studio pricing could not be reached.</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              void refreshConfig();
              loadCatalogue();
            }}
            disabled={retrying}
          >
            {retrying ? 'Retrying...' : 'Retry Live Pricing'}
          </button>
        </div>
      )}

      {catalogueError && (
        <div className="callout callout-info row-between xsmall" style={{ gap: '8px', flexWrap: 'wrap' }}>
          <span>{catalogueError}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadCatalogue}>
            Retry Colours
          </button>
        </div>
      )}

      <div className="callout callout-warn">
        <strong>Instant Estimate — Not a Binding Quote.</strong> Final pricing is confirmed only after we review and slice your model in Bambu Studio (including supports, purge, and prime tower filament).
      </div>

      <div className="row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
        <p className="xsmall muted">
          Example values pre-filled (100 g PLA, 4 hrs) — adjust grams &amp; time to match your model.
        </p>
        <button
          id="est-advanced-toggle"
          type="button"
          className={`chip${advancedMode ? ' active' : ''}`}
          aria-expanded={advancedMode}
          onClick={() => setAdvancedMode((prev) => !prev)}
        >
          {advancedMode ? 'Hide Advanced Options' : 'Show Advanced (Multiple plates & finishing)'}
        </button>
      </div>

      <a href="#estimate-summary" className="mobile-estimate" aria-live="polite">
        <strong>{formatCad(shownEstimate.grandTotalCents)} est.</strong>
        <span>{formatCad(shownEstimate.depositCents)} deposit</span>
        <span>{shownEstimate.turnaroundMinDays}–{shownEstimate.turnaroundMaxDays} days ↓</span>
      </a>
      <div className="estimate-layout">
        <div className="stack">
          {plates.map((plate, pIdx) => (
            <div key={plate.id} className="plate-box stack">
              <div className="row-between">
                <div className="section-step-head">
                  <span className="step-badge step-badge-1">{pIdx + 1}</span>
                  <h3>{plate.name || `Plate ${pIdx + 1}`}</h3>
                </div>
                {plates.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => removePlate(plate.id)}
                  >
                    Remove Plate
                  </button>
                )}
              </div>

              <div className={advancedMode ? 'grid-3' : 'grid-2'}>
                {advancedMode && (
                  <div className="field">
                    <label htmlFor={`plate-copies-${plate.id}`}>Copies</label>
                    <input
                      id={`plate-copies-${plate.id}`}
                      className="input mono"
                      type="number"
                      min="1"
                      max="500"
                      value={plate.copies}
                      onChange={(e) => updatePlate(plate.id, { copies: e.target.value })}
                    />
                  </div>
                )}
                <div className="field">
                  <label htmlFor={`plate-hours-${plate.id}`}>Print Hours</label>
                  <input
                    id={`plate-hours-${plate.id}`}
                    className="input mono"
                    type="number"
                    min="0"
                    step="1"
                    value={plate.hours}
                    onChange={(e) => updatePlate(plate.id, { hours: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`plate-mins-${plate.id}`}>Print Minutes</label>
                  <input
                    id={`plate-mins-${plate.id}`}
                    className="input mono"
                    type="number"
                    min="0"
                    max="59"
                    step="1"
                    value={plate.minutes}
                    onChange={(e) => updatePlate(plate.id, { minutes: e.target.value })}
                  />
                </div>
              </div>

              {advancedMode && (
                <label className="checkbox-row xsmall muted" style={{ minHeight: 'auto', padding: 0 }}>
                  <input
                    type="checkbox"
                    checked={plate.quantitiesAlreadyMultiplied}
                    onChange={(e) =>
                      updatePlate(plate.id, { quantitiesAlreadyMultiplied: e.target.checked })
                    }
                  />
                  <span>Entered grams and time already include all copies on this plate (do not multiply again)</span>
                </label>
              )}

              <div className="row-between filament-compare-actions">
                <h4>Filament</h4>
                <FilamentComparison />
              </div>
              {plate.filaments.map((fil) => (
                <div key={fil.id} className="filament-row">
                  <div className="field">
                    <label htmlFor={`fil-mat-${fil.id}`}>Material</label>
                    <select
                      id={`fil-mat-${fil.id}`}
                      className="select"
                      value={fil.materialCode}
                      onChange={(e) => {
                        setStockStatus('in_stock');
                        updateFilament(plate.id, fil.id, {
                          materialCode: e.target.value,
                          colourName: '',
                          productId: undefined,
                        });
                      }}
                    >
                      {pricing.rules.materials.map((m) => (
                        <option key={m.code} value={m.code}>
                          {m.name} ({formatCad(m.ratePer100gCents)}/100g)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="field">
                    <label htmlFor={`fil-col-${fil.id}`}>Colour (optional)</label>
                    <input
                      id={`fil-col-${fil.id}`}
                      className="input"
                      type="text"
                      list={`fil-list-${fil.id}`}
                      placeholder="e.g. Matte Black"
                      value={fil.colourName}
                      onChange={(e) => {
                        const val = e.target.value;
                        const match = catalogue.find(
                          (c) =>
                            c.materialCode === fil.materialCode &&
                            `${c.colourName}`.toLowerCase() === val.trim().toLowerCase(),
                        );
                        updateFilament(plate.id, fil.id, {
                          colourName: val,
                          productId: match ? match.id : undefined,
                        });
                        if (match) {
                          setStockStatus(
                            match.availabilityStatus === 'special_order'
                              ? 'special_order'
                              : match.availabilityStatus === 'limited_stock'
                                ? 'insufficient_stock'
                                : 'in_stock',
                          );
                        }
                      }}
                    />
                    <datalist id={`fil-list-${fil.id}`}>
                      {catalogue
                        .filter((c) => c.materialCode === fil.materialCode)
                        .slice(0, 60)
                        .map((c) => (
                          <option
                            key={c.id}
                            value={c.colourName}
                            label={`${c.manufacturer} · ${AVAILABILITY_LABELS[c.availabilityStatus]}`}
                          />
                        ))}
                    </datalist>
                  </div>

                  <div className="field">
                    <label htmlFor={`fil-g-${fil.id}`}>Total grams</label>
                    <input
                      id={`fil-g-${fil.id}`}
                      className="input mono"
                      type="number"
                      min="0"
                      step="1"
                      value={fil.grams}
                      onChange={(e) =>
                        updateFilament(plate.id, fil.id, { grams: e.target.value })
                      }
                    />
                  </div>

                  {plate.filaments.length > 1 && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => removeFilament(plate.id, fil.id)}
                      aria-label="Remove filament"
                    >
                      Remove
                    </button>
                  )}
                </div>
              ))}

              <div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => addFilament(plate.id)}
                >
                  + Add Another Material / Colour
                </button>
              </div>
            </div>
          ))}

          {advancedMode && (
            <div className="row">
              <button type="button" className="btn btn-secondary btn-sm" onClick={addPlate}>
                + Add Another Build Plate
              </button>
            </div>
          )}

          <div className="panel stack">
            <h3>{advancedMode ? 'Options & Additional Services' : 'Turnaround Option'}</h3>
            {advancedMode && (
              <div className="grid-2 align-end">
                <div className="field">
                  <label htmlFor="est-fin-hours">
                    Finishing / Assembly (hrs) · {formatCad(pricing.rules.finishingHourlyCents)}/hr
                  </label>
                  <input
                    id="est-fin-hours"
                    className="input mono"
                    type="number"
                    min="0"
                    step="0.25"
                    value={finishingHours}
                    onChange={(e) => {
                      clearServerVerification();
                      setFinishingHours(e.target.value);
                    }}
                  />
                </div>
                <div className="field">
                  <label htmlFor="est-stock">Expected Availability</label>
                  <select
                    id="est-stock"
                    className="select"
                    value={stockStatus}
                    onChange={(e) => {
                      clearServerVerification();
                      setStockStatus(
                        e.target.value as 'in_stock' | 'insufficient_stock' | 'special_order',
                      );
                    }}
                  >
                    <option value="in_stock">In stock (standard)</option>
                    <option value="insufficient_stock">Limited / restock needed</option>
                    <option value="special_order">Special-order colour</option>
                  </select>
                </div>
              </div>
            )}

            <label className="checkbox-row">
              <input
                id="est-rush-toggle"
                type="checkbox"
                checked={isRush}
                onChange={(e) => {
                  clearServerVerification();
                  setIsRush(e.target.checked);
                }}
              />
              <span>
                <strong>Rush order</strong> (+{pricing.rules.rushSurchargePercent}% surcharge, {pricing.rules.rushDepositPercent}% deposit)
              </span>
            </label>
          </div>
        </div>

        <aside id="estimate-summary" className="panel panel-lg sticky-summary stack-sm" aria-live="polite">
          <div className="row-between">
            <h3>Estimate Summary</h3>
            <span className="badge badge-warn">Non-binding</span>
          </div>
          <p className="xsmall soft">
            Pricing v{pricing.versionNumber} · {shownEstimate.totalFilamentGrams} g ·{' '}
            {formatDuration(shownEstimate.totalPrintMinutes)}
          </p>

          <div className="summary-lines">
            <div className="summary-line">
              <span className="muted">Material charge</span>
              <span className="mono">{formatCad(shownEstimate.materialTotalCents)}</span>
            </div>
            <div className="summary-line">
              <span className="muted">Machine time</span>
              <span className="mono">{formatCad(shownEstimate.machineTotalCents)}</span>
            </div>
            {shownEstimate.minimumOrderAdjustmentCents > 0 && (
              <div className="summary-line">
                <span className="muted">Minimum order adjustment</span>
                <span className="mono">{formatCad(shownEstimate.minimumOrderAdjustmentCents)}</span>
              </div>
            )}
            {shownEstimate.cadDesignCents > 0 && (
              <div className="summary-line">
                <span className="muted">CAD design</span>
                <span className="mono">{formatCad(shownEstimate.cadDesignCents)}</span>
              </div>
            )}
            {shownEstimate.finishingCents > 0 && (
              <div className="summary-line">
                <span className="muted">Finishing &amp; assembly</span>
                <span className="mono">{formatCad(shownEstimate.finishingCents)}</span>
              </div>
            )}
            {shownEstimate.rushSurchargeCents > 0 && (
              <div className="summary-line">
                <span className="muted">Rush surcharge</span>
                <span className="mono">{formatCad(shownEstimate.rushSurchargeCents)}</span>
              </div>
            )}
            {shownEstimate.discountCents > 0 && (
              <div id="est-discount-line" className="summary-line">
                <span className="muted">
                  Discount{shownEstimate.promoCode ? ` (${shownEstimate.promoCode})` : ''}
                </span>
                <span className="mono">-{formatCad(shownEstimate.discountCents)}</span>
              </div>
            )}
            {shownEstimate.gstCents > 0 && (
              <div className="summary-line">
                <span className="muted">GST ({pricing.rules.gstRatePercent}%)</span>
                <span className="mono">{formatCad(shownEstimate.gstCents)}</span>
              </div>
            )}
            {shownEstimate.pstCents > 0 && (
              <div className="summary-line">
                <span className="muted">BC PST ({pricing.rules.pstRatePercent}%)</span>
                <span className="mono">{formatCad(shownEstimate.pstCents)}</span>
              </div>
            )}

            <div className="summary-line summary-line-total">
              <span>Estimated Total</span>
              <span id="est-total-value" className="mono">
                {formatCad(shownEstimate.grandTotalCents)}
              </span>
            </div>

            {(detectedStockStatus ?? stockStatus) !== 'in_stock' && (
              <p className="xsmall muted">If we need to order filament, the reviewed quote will show any extra filament and handling charges before you accept.</p>
            )}
            <div className="summary-line summary-line-deposit">
              <span>Estimated Deposit</span>
              <span id="est-deposit-value" className="mono">
                {formatCad(shownEstimate.depositCents)}
              </span>
            </div>
            <div className="summary-line small">
              <span className="muted">Est. balance at pickup</span>
              <span className="mono">{formatCad(shownEstimate.balanceAtPickupCents)}</span>
            </div>
          </div>

          <div className="panel-subtle stack-sm" style={{ marginTop: '4px' }}>
            <label htmlFor="est-promo-code" className="xsmall" style={{ fontWeight: 700 }}>
              Have a discount code?
            </label>
            {appliedPromo ? (
              <div className="row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
                <span className="xsmall">
                  <span className="badge badge-ok mono">{appliedPromo.code}</span>{' '}
                  <span className="muted">{appliedPromo.summary}</span>
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={handleRemovePromo}
                >
                  Remove
                </button>
              </div>
            ) : (
              <div className="row" style={{ gap: '8px' }}>
                <input
                  id="est-promo-code"
                  className="input mono"
                  type="text"
                  placeholder="Enter code"
                  value={promoInput}
                  onChange={(e) => {
                    setPromoInput(e.target.value.toUpperCase());
                    if (promoStatusError) setPromoStatusError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleApplyPromo();
                    }
                  }}
                />
                <button
                  id="est-promo-apply-btn"
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void handleApplyPromo()}
                  disabled={promoChecking}
                >
                  {promoChecking ? 'Checking...' : 'Apply'}
                </button>
              </div>
            )}
            {promoStatusError && <p className="xsmall" style={{ color: 'var(--danger)', margin: 0 }}>{promoStatusError}</p>}
          </div>

          <p className="xsmall muted">
            <strong>Deposit rule:</strong> {shownEstimate.depositReason}
          </p>
          <p className="xsmall muted">
            <strong>Est. turnaround:</strong> {shownEstimate.turnaroundMinDays}–{shownEstimate.turnaroundMaxDays} business days (local Courtenay pickup, free).
          </p>

          {!pricing.rules.gstEnabled && !pricing.rules.pstEnabled && (
            <p className="xsmall soft">Applicable taxes (if any) are confirmed on your reviewed quote.</p>
          )}

          {verifying && (
            <div className="callout callout-info xsmall" data-testid="server-verified-status">
              Verifying against live Pricing v{pricing.versionNumber}...
            </div>
          )}
          {!verifying && serverVerified && (
            <div className="callout callout-ok xsmall" data-testid="server-verified-status">
              Server-verified against Pricing v{pricing.versionNumber}.
              {detectedStockStatus && detectedStockStatus !== 'in_stock'
                ? ` Live stock check: ${detectedStockStatus.replace(/_/g, ' ')}.`
                : ''}
            </div>
          )}
          {!verifying && verifyError && (
            <div className="callout callout-danger xsmall row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
              <span>{verifyError}</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setVerifyRetrySeq((n) => n + 1)}
              >
                Retry
              </button>
            </div>
          )}
          {!verifying && !serverVerified && !verifyError && !configLoading && !isLive && (
            <div className="xsmall soft" data-testid="server-verified-status">
              Calculated locally using built-in rates (offline).
            </div>
          )}

          <div className="stack-sm" style={{ marginTop: '12px' }}>
            <Link
              to={`/quote?${prefillParams.toString()}`}
              state={{ estimateTransfer }}
              onClick={() => {
                try {
                  sessionStorage.setItem('cv3dp_pending_estimate', JSON.stringify(estimateTransfer));
                } catch {
                  // Ignore storage quota / privacy mode failures
                }
              }}
              className="btn btn-primary"
              style={{ width: '100%' }}
            >
              Continue to Quote Request
            </Link>
          </div>

          <p className="xsmall soft" style={{ marginTop: '8px' }}>
            Don&apos;t know grams or print time? <Link to="/quote">Skip the calculator and submit a model link</Link> for a free review.
          </p>
        </aside>
      </div>
    </div>
  );
}
