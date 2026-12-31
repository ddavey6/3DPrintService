import { useEffect, useMemo, useState } from 'react';
import {
  calculateQuote,
  formatCad,
  type PricingRules,
  type PromoDiscountType,
} from '@cv3dp/core';
import { api, type AdminPricingResponse, type AdminPromoCodeItem } from '../../api/client.ts';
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

  // Promo & Discount Codes state
  const [promoCodes, setPromoCodes] = useState<AdminPromoCodeItem[]>([]);
  const [promoLoading, setPromoLoading] = useState(true);
  const [promoSaving, setPromoSaving] = useState(false);
  const [promoMsg, setPromoMsg] = useState<string | null>(null);
  const [promoErr, setPromoErr] = useState<string | null>(null);
  const [newCode, setNewCode] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newType, setNewType] = useState<PromoDiscountType>('friends_cost');
  const [newPct, setNewPct] = useState('15');
  const [newFixedDollars, setNewFixedDollars] = useState('5.00');
  const [newFriendsMatPct, setNewFriendsMatPct] = useState('25');
  const [newFriendsMachineDollars, setNewFriendsMachineDollars] = useState('0.00');
  const [newFriendsWaiveMin, setNewFriendsWaiveMin] = useState(true);
  const [newMaxUses, setNewMaxUses] = useState('');
  const [newExpiresAt, setNewExpiresAt] = useState('');

  const loadPromoCodes = () => {
    setPromoLoading(true);
    api
      .listPromoCodes()
      .then((res) => setPromoCodes(res.items))
      .catch((err) => setPromoErr(err instanceof Error ? err.message : 'Unable to load promo codes.'))
      .finally(() => setPromoLoading(false));
  };

  useEffect(() => {
    api
      .getPricing()
      .then((res) => {
        setData(res);
        setRules(res.active.rules);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load pricing.'));
    loadPromoCodes();
  }, []);

  const friendsPreview = useMemo(() => {
    if (!rules) return null;
    const pla = rules.materials.find((m) => m.code === 'PLA_BASIC') ?? rules.materials[0];
    if (!pla) return null;
    const matPct = Math.min(100, Math.max(0, Number(newFriendsMatPct) || 0));
    const machCents = dollarsToCents(newFriendsMachineDollars);
    const standard = calculateQuote(
      {
        plates: [{ copies: 1, printTimeMinutes: 240, filaments: [{ materialCode: pla.code, totalGrams: 100 }] }],
        stockStatus: 'in_stock',
      },
      rules,
    );
    const friends = calculateQuote(
      {
        plates: [{ copies: 1, printTimeMinutes: 240, filaments: [{ materialCode: pla.code, totalGrams: 100 }] }],
        promoRule: {
          code: 'PREVIEW',
          discountType: 'friends_cost',
          friendsMaterialPercent: matPct,
          friendsMachineHourCents: machCents,
          friendsWaiveMinimum: newFriendsWaiveMin,
        },
        stockStatus: 'in_stock',
      },
      rules,
    );
    const plaFriendsRate = Math.round(pla.ratePer100gCents * (matPct / 100));
    return {
      plaName: pla.name,
      plaStandardRate: pla.ratePer100gCents,
      plaFriendsRate,
      standardTotal: standard.grandTotalCents,
      friendsTotal: friends.grandTotalCents,
    };
  }, [rules, newFriendsMatPct, newFriendsMachineDollars, newFriendsWaiveMin]);

  const handleCreatePromo = async () => {
    const cleanedCode = newCode.trim().toUpperCase();
    if (!cleanedCode) {
      setPromoErr('Enter a code name (for example, FRIENDS or LOCAL10).');
      return;
    }
    setPromoSaving(true);
    setPromoMsg(null);
    setPromoErr(null);
    try {
      const res = await api.createPromoCode({
        code: cleanedCode,
        description: newDesc.trim(),
        discountType: newType,
        discountPercent: newType === 'percent' ? Number(newPct) || 0 : 0,
        discountFixedCents: newType === 'fixed_cents' ? dollarsToCents(newFixedDollars) : 0,
        friendsMaterialPercent: newType === 'friends_cost' ? Number(newFriendsMatPct) || 0 : 25,
        friendsMachineHourCents: newType === 'friends_cost' ? dollarsToCents(newFriendsMachineDollars) : 0,
        friendsWaiveMinimum: newType === 'friends_cost' ? newFriendsWaiveMin : true,
        isActive: true,
        maxUses: newMaxUses.trim() ? Math.max(1, Math.floor(Number(newMaxUses))) : null,
        expiresAt: newExpiresAt.trim() ? `${newExpiresAt.trim()}T23:59:59.000Z` : null,
      });
      setPromoCodes((prev) => [res.item, ...prev]);
      setNewCode('');
      setNewDesc('');
      setNewMaxUses('');
      setNewExpiresAt('');
      setPromoMsg(`Created discount code "${res.item.code}". Customers can apply it immediately.`);
    } catch (err) {
      setPromoErr(err instanceof Error ? err.message : 'Unable to create discount code.');
    } finally {
      setPromoSaving(false);
    }
  };

  const handleTogglePromo = async (item: AdminPromoCodeItem) => {
    setPromoMsg(null);
    setPromoErr(null);
    try {
      const res = await api.updatePromoCode(item.id, { isActive: !item.isActive });
      setPromoCodes((prev) => prev.map((p) => (p.id === item.id ? res.item : p)));
      setPromoMsg(`${res.item.code} is now ${res.item.isActive ? 'Active' : 'Paused'}.`);
    } catch (err) {
      setPromoErr(err instanceof Error ? err.message : 'Unable to update promo code.');
    }
  };

  const handleDeletePromo = async (item: AdminPromoCodeItem) => {
    if (!window.confirm(`Delete discount code "${item.code}"? Past quotes that already used it keep their locked price.`)) {
      return;
    }
    setPromoMsg(null);
    setPromoErr(null);
    try {
      await api.deletePromoCode(item.id);
      setPromoCodes((prev) => prev.filter((p) => p.id !== item.id));
      setPromoMsg(`Deleted discount code "${item.code}".`);
    } catch (err) {
      setPromoErr(err instanceof Error ? err.message : 'Unable to delete promo code.');
    }
  };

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

  const dirty = Boolean(data && (JSON.stringify(rules) !== JSON.stringify(data.active.rules) || notes.trim()));
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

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

      <nav onClick={event => {
        const target = (event.target as HTMLElement).closest('a');
        if (target?.hash) document.getElementById(target.hash.slice(1))?.setAttribute('open', '');
      }} className="section-jump-pills" aria-label="Pricing sections">
        <a href="#pricing-promos" className="chip">Promo Codes</a>
        <a href="#pricing-core" className="chip">Core Rates</a>
        <a href="#pricing-deposits" className="chip">Deposits &amp; Taxes</a>
        <a href="#pricing-materials" className="chip">Material Rates</a>
      </nav>

      {dirty && <div role="status" className="callout callout-warn small">Unsaved changes · <a href="#pricing-save-btn">Go to Save</a></div>}
      {!dirty && message && <div id="pricing-save-msg" className="callout callout-ok small">{message}</div>}
      {error && <div className="callout callout-danger small">{error}</div>}

      <div id="pricing-promos" className="panel stack">
        <div>
          <h2>Promo &amp; Discount Codes</h2>
          <p className="small muted">
            Create percentage discounts, fixed dollar-off codes, or a <strong>Friends &amp; Family</strong> code based on your selling rates. Check the private margin before approval because actual spool costs vary.
          </p>
        </div>

        {promoMsg && <div className="callout callout-ok small">{promoMsg}</div>}
        {promoErr && <div className="callout callout-danger small">{promoErr}</div>}

        <details className="panel-subtle">
          <summary>Create a discount code</summary>
          <div className="grid-3">
            <div className="field">
              <label htmlFor="promo-new-code">Code *</label>
              <input
                id="promo-new-code"
                className="input mono"
                placeholder="e.g. FRIENDS or LOCAL15"
                value={newCode}
                onChange={(e) => setNewCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))}
              />
            </div>
            <div className="field">
              <label htmlFor="promo-new-type">Discount Type</label>
              <select
                id="promo-new-type"
                className="select"
                value={newType}
                onChange={(e) => setNewType(e.target.value as PromoDiscountType)}
              >
                <option value="friends_cost">Friends &amp; Family</option>
                <option value="percent">Percentage Off (%)</option>
                <option value="fixed_cents">Fixed Dollar Off ($ CAD)</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="promo-new-desc">Customer Label (optional)</label>
              <input
                id="promo-new-desc"
                className="input"
                placeholder="e.g. Friends & Family rate"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
              />
            </div>
          </div>

          {newType === 'percent' && (
            <div className="grid-3">
              <div className="field">
                <label htmlFor="promo-new-pct">Discount (%)</label>
                <input
                  id="promo-new-pct"
                  className="input mono"
                  type="number"
                  min="1"
                  max="100"
                  step="1"
                  value={newPct}
                  onChange={(e) => setNewPct(e.target.value)}
                />
              </div>
            </div>
          )}

          {newType === 'fixed_cents' && (
            <div className="grid-3">
              <div className="field">
                <label htmlFor="promo-new-fixed">Discount ($ CAD)</label>
                <input
                  id="promo-new-fixed"
                  className="input mono"
                  type="number"
                  min="0.50"
                  step="0.50"
                  value={newFixedDollars}
                  onChange={(e) => setNewFixedDollars(e.target.value)}
                />
              </div>
            </div>
          )}

          {newType === 'friends_cost' && (
            <div className="stack-sm">
              <div className="grid-3">
                <div className="field">
                  <label htmlFor="promo-friends-mat-pct">Material rate (% of standard)</label>
                  <input
                    id="promo-friends-mat-pct"
                    className="input mono"
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    value={newFriendsMatPct}
                    onChange={(e) => setNewFriendsMatPct(e.target.value)}
                  />
                  <span className="xsmall muted">
                    25% turns $12/100g PLA into $3.00/100g.
                  </span>
                </div>
                <div className="field">
                  <label htmlFor="promo-friends-mach">Machine time ($ / hr)</label>
                  <input
                    id="promo-friends-mach"
                    className="input mono"
                    type="number"
                    min="0"
                    step="0.25"
                    value={newFriendsMachineDollars}
                    onChange={(e) => setNewFriendsMachineDollars(e.target.value)}
                  />
                  <span className="xsmall muted">$0.00/hr waives printer time for friends.</span>
                </div>
                <label className="checkbox-row" style={{ alignSelf: 'center', minHeight: '42px', padding: 0 }}>
                  <input
                    id="promo-friends-waive-min"
                    type="checkbox"
                    checked={newFriendsWaiveMin}
                    onChange={(e) => setNewFriendsWaiveMin(e.target.checked)}
                  />
                  <span className="small">Waive {formatCad(rules.minimumOrderCents)} minimum order</span>
                </label>
              </div>
              {friendsPreview && (
                <div className="callout callout-info xsmall">
                  <strong>Live Preview:</strong> {friendsPreview.plaName} rate becomes{' '}
                  <strong className="mono">{formatCad(friendsPreview.plaFriendsRate)}/100g</strong> (normally{' '}
                  {formatCad(friendsPreview.plaStandardRate)}/100g). Example 100g + 4h print:{' '}
                  <strong className="mono">{formatCad(friendsPreview.friendsTotal)}</strong> instead of{' '}
                  <span className="mono">{formatCad(friendsPreview.standardTotal)}</span>.
                </div>
              )}
            </div>
          )}

          <div className="grid-3">
            <div className="field">
              <label htmlFor="promo-new-max-uses">Max Uses (blank = unlimited)</label>
              <input
                id="promo-new-max-uses"
                className="input mono"
                type="number"
                min="1"
                step="1"
                placeholder="Unlimited"
                value={newMaxUses}
                onChange={(e) => setNewMaxUses(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="promo-new-expires">Expiry Date (optional)</label>
              <input
                id="promo-new-expires"
                className="input"
                type="date"
                value={newExpiresAt}
                onChange={(e) => setNewExpiresAt(e.target.value)}
              />
            </div>
            <div style={{ alignSelf: 'end' }}>
              <button
                id="promo-create-btn"
                type="button"
                className="btn btn-primary"
                onClick={() => void handleCreatePromo()}
                disabled={promoSaving}
              >
                {promoSaving ? 'Creating...' : 'Create Discount Code'}
              </button>
            </div>
          </div>
        </details>

        {promoLoading ? (
          <p className="xsmall muted">Loading discount codes...</p>
        ) : promoCodes.length === 0 ? (
          <p className="xsmall muted">No discount codes created yet. Create one above (for example, FRIENDS at 25% material / $0 machine time).</p>
        ) : (
          <div className="stack-sm">
            {promoCodes.map((p) => {
              const summaryText =
                p.discountType === 'percent'
                  ? `${p.discountPercent}% off`
                  : p.discountType === 'fixed_cents'
                    ? `${formatCad(p.discountFixedCents)} off`
                    : `Friends & Family (${p.friendsMaterialPercent}% material, ${formatCad(p.friendsMachineHourCents)}/hr${p.friendsWaiveMinimum ? ', min waived' : ''})`;
              return (
                <div key={p.id} className="panel-subtle row-between" style={{ flexWrap: 'wrap', gap: '10px' }}>
                  <div>
                    <div className="row" style={{ gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                      <strong className="mono">{p.code}</strong>
                      <span className={`badge ${p.isActive ? 'badge-ok' : 'badge-neutral'}`}>
                        {p.isActive ? 'Active' : 'Paused'}
                      </span>
                      <span className="small">{summaryText}</span>
                    </div>
                    <div className="xsmall muted">
                      {p.description ? `${p.description} · ` : ''}
                      Used {p.timesUsed}{p.maxUses ? ` / ${p.maxUses}` : ''} times
                      {p.expiresAt ? ` · Expires ${p.expiresAt.slice(0, 10)}` : ''}
                    </div>
                  </div>
                  <div className="row" style={{ gap: '6px' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void handleTogglePromo(p)}
                    >
                      {p.isActive ? 'Pause' : 'Activate'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => void handleDeletePromo(p)}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <details id="pricing-core" className="panel fold-section"><summary>Core Rates &amp; Surcharges (CAD)</summary><div className="stack">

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
        </div></div></details>

      <details id="pricing-deposits" className="panel fold-section"><summary>Deposit &amp; BC Tax Settings</summary><div className="stack">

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
        </div></div></details>

      <details id="pricing-materials" className="panel fold-section"><summary>Material Selling Rates (per 100g)</summary><div className="stack">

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
        ))}</div></details>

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
