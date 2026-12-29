import { useEffect, useState } from 'react';
import { formatCad, type PricingRules } from '@cv3dp/core';
import { api, type AdminPricingResponse } from '../../api/client.ts';
import { usePublicConfig } from '../../context/ConfigContext.tsx';

function centsToDollars(cents: number): string {
  return (cents / 100).toFixed(2);
}

function dollarsToCents(val: string): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100);
}

export function AdminPricingPage() {
  const { refreshConfig } = usePublicConfig();
  const [data, setData] = useState<AdminPricingResponse | null>(null);
  const [rules, setRules] = useState<PricingRules | null>(null);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getPricing()
      .then((res) => {
        setData(res);
        setRules(res.active.rules);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load pricing.'));
  }, []);

  const handleSave = async () => {
    if (!rules) return;
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      await api.savePricing(rules, notes.trim() || 'Updated pricing rules');
      const updated = await api.getPricing();
      setData(updated);
      setRules(updated.active.rules);
      setNotes('');
      await refreshConfig();
      setMessage(`Saved as Pricing v${updated.active.versionNumber}. Existing quotes remain locked to their original version.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save pricing rules.');
    } finally {
      setSaving(false);
    }
  };

  if (!rules || !data) {
    return error ? <div className="callout callout-danger">{error}</div> : <p className="muted">Loading pricing rules...</p>;
  }

  return (
    <div className="stack-lg">
      <div className="row-between">
        <div>
          <h1>Pricing Rules</h1>
          <p className="small muted">
            Active version: <strong id="active-pricing-version" className="mono">v{data.active.versionNumber}</strong>. Every save creates a new immutable version so previous orders are never altered.
          </p>
        </div>
      </div>

      <nav className="section-jump-pills" aria-label="Pricing sections">
        <a href="#pricing-core" className="chip">Core Rates</a>
        <a href="#pricing-deposits" className="chip">Deposits &amp; Taxes</a>
        <a href="#pricing-materials" className="chip">Material Rates</a>
      </nav>

      {message && <div id="pricing-save-msg" className="callout callout-ok small">{message}</div>}
      {error && <div className="callout callout-danger small">{error}</div>}

      <div id="pricing-core" className="panel stack">
        <h2>Core Rates &amp; Surcharges (CAD)</h2>
        <div className="grid-3">
          <div className="field">
            <label htmlFor="rate-machine">Machine time ($ / hr)</label>
            <input
              id="rate-machine"
              className="input mono"
              type="number"
              step="0.25"
              min="0"
              value={centsToDollars(rules.machineHourRateCents)}
              onChange={(e) => setRules({ ...rules, machineHourRateCents: dollarsToCents(e.target.value) })}
            />
          </div>
          <div className="field">
            <label htmlFor="rate-min">Minimum order ($)</label>
            <input
              id="rate-min"
              className="input mono"
              type="number"
              step="1"
              min="0"
              value={centsToDollars(rules.minimumOrderCents)}
              onChange={(e) => setRules({ ...rules, minimumOrderCents: dollarsToCents(e.target.value) })}
            />
          </div>
          <div className="field">
            <label htmlFor="rate-rush">Rush surcharge (%)</label>
            <input
              id="rate-rush"
              className="input mono"
              type="number"
              step="5"
              min="0"
              value={rules.rushSurchargePercent}
              onChange={(e) => setRules({ ...rules, rushSurchargePercent: Number(e.target.value) || 0 })}
            />
          </div>
          <div className="field">
            <label htmlFor="rate-cad">CAD design ($ / hr)</label>
            <input
              id="rate-cad"
              className="input mono"
              type="number"
              step="1"
              min="0"
              value={centsToDollars(rules.cadDesignHourlyCents)}
              onChange={(e) => setRules({ ...rules, cadDesignHourlyCents: dollarsToCents(e.target.value) })}
            />
          </div>
          <div className="field">
            <label htmlFor="rate-fin">Finishing / assembly ($ / hr)</label>
            <input
              id="rate-fin"
              className="input mono"
              type="number"
              step="1"
              min="0"
              value={centsToDollars(rules.finishingHourlyCents)}
              onChange={(e) => setRules({ ...rules, finishingHourlyCents: dollarsToCents(e.target.value) })}
            />
          </div>
          <div className="field">
            <label htmlFor="rate-reserve">Inventory reserve buffer (%)</label>
            <input
              id="rate-reserve"
              className="input mono"
              type="number"
              step="1"
              min="0"
              value={rules.inventoryReservePercent}
              onChange={(e) => setRules({ ...rules, inventoryReservePercent: Number(e.target.value) || 0 })}
            />
          </div>
        </div>
      </div>

      <div id="pricing-deposits" className="panel stack">
        <h2>Deposit &amp; BC Tax Settings</h2>
        <div className="grid-4">
          <div className="field">
            <label htmlFor="dep-std-pct">Standard deposit (%)</label>
            <input
              id="dep-std-pct"
              className="input mono"
              type="number"
              min="0"
              max="100"
              value={rules.standardDepositPercent}
              onChange={(e) => setRules({ ...rules, standardDepositPercent: Number(e.target.value) || 0 })}
            />
          </div>
          <div className="field">
            <label htmlFor="dep-std-min">Standard min ($)</label>
            <input
              id="dep-std-min"
              className="input mono"
              type="number"
              step="1"
              min="0"
              value={centsToDollars(rules.standardDepositMinCents)}
              onChange={(e) => setRules({ ...rules, standardDepositMinCents: dollarsToCents(e.target.value) })}
            />
          </div>
          <div className="field">
            <label htmlFor="dep-so-pct">Special order (%)</label>
            <input
              id="dep-so-pct"
              className="input mono"
              type="number"
              min="0"
              max="100"
              value={rules.specialOrderDepositPercent}
              onChange={(e) => setRules({ ...rules, specialOrderDepositPercent: Number(e.target.value) || 0 })}
            />
          </div>
          <div className="field">
            <label htmlFor="dep-rush-pct">Rush (%)</label>
            <input
              id="dep-rush-pct"
              className="input mono"
              type="number"
              min="0"
              max="100"
              value={rules.rushDepositPercent}
              onChange={(e) => setRules({ ...rules, rushDepositPercent: Number(e.target.value) || 0 })}
            />
          </div>
        </div>

        <div className="grid-2">
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={rules.gstEnabled}
              onChange={(e) => setRules({ ...rules, gstEnabled: e.target.checked })}
            />
            <span>Charge Federal GST ({rules.gstRatePercent}%) — enable only once registered ($30k threshold)</span>
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={rules.pstEnabled}
              onChange={(e) => setRules({ ...rules, pstEnabled: e.target.checked })}
            />
            <span>Charge BC PST ({rules.pstRatePercent}%) — non-compounded; check $10k small-seller rules</span>
          </label>
        </div>
      </div>

      <div id="pricing-materials" className="panel stack">
        <h2>Material Selling Rates (per 100g)</h2>
        {rules.materials.map((m, idx) => (
          <div key={m.code} className="pricing-table-row">
            <div>
              <strong>{m.name}</strong>
              <div className="xsmall mono soft">{m.code}</div>
            </div>
            <div className="field">
              <label htmlFor={`mat-rate-${m.code}`}>Rate ($ / 100g)</label>
              <input
                id={`mat-rate-${m.code}`}
                className="input mono"
                type="number"
                step="0.5"
                min="0"
                value={centsToDollars(m.ratePer100gCents)}
                onChange={(e) => {
                  const nextMaterials = rules.materials.map((item, i) =>
                    i === idx ? { ...item, ratePer100gCents: dollarsToCents(e.target.value) } : item,
                  );
                  setRules({ ...rules, materials: nextMaterials });
                }}
              />
            </div>
            <div className="xsmall muted">
              Currently {formatCad(m.ratePer100gCents)}/100g
            </div>
            <label className="checkbox-row" style={{ minHeight: 'auto', padding: 0 }}>
              <input
                type="checkbox"
                checked={m.active}
                onChange={(e) => {
                  const nextMaterials = rules.materials.map((item, i) =>
                    i === idx ? { ...item, active: e.target.checked } : item,
                  );
                  setRules({ ...rules, materials: nextMaterials });
                }}
              />
              <span className="small">Active</span>
            </label>
          </div>
        ))}
      </div>

      <div className="panel stack">
        <div className="field">
          <label htmlFor="pricing-version-notes">Change Note</label>
          <input
            id="pricing-version-notes"
            className="input"
            placeholder="e.g. Adjusted PLA Basic rate for winter stock"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>
        <div>
          <button
            id="pricing-save-btn"
            type="button"
            className="btn btn-primary"
            onClick={handleSave}
            disabled={saving}
          >
            {saving ? 'Saving New Version...' : `Save as Pricing v${data.active.versionNumber + 1}`}
          </button>
        </div>
      </div>

      <div className="panel stack-sm">
        <h3>Version History</h3>
        {data.history.map((h) => (
          <div key={h.id} className="row-between small" style={{ padding: '6px 0', borderTop: '1px solid var(--color-border)' }}>
            <span>
              <strong className="mono">v{h.versionNumber}</strong> — {h.notes}
            </span>
            <span className="xsmall mono soft">{new Date(h.createdAt).toLocaleString('en-CA')}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
