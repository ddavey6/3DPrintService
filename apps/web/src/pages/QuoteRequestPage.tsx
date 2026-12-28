import { useEffect, useState, type FormEvent } from 'react';
import { AVAILABILITY_LABELS, formatCad, type QuoteCalculationResult } from '@cv3dp/core';
import { Link, useSearchParams } from 'react-router-dom';
import { api, type PublicCatalogueItem } from '../api/client.ts';
import { ColourSwatch } from '../components/ColourSwatch.tsx';
import { usePublicConfig } from '../context/ConfigContext.tsx';

interface MaterialRow {
  id: number;
  materialCode: string;
  colourName: string;
  productId?: number;
}

export function QuoteRequestPage() {
  const { config } = usePublicConfig();
  const [searchParams] = useSearchParams();
  const materials = config.pricing.rules.materials;
  const initialMat = searchParams.get('material') || materials[0]?.code || 'PLA_BASIC';
  const initialColour = searchParams.get('colour') || '';
  const initialProductId = Number(searchParams.get('productId') || '0') || undefined;
  const initialGrams = searchParams.get('grams') || '';
  const initialMins = Number(searchParams.get('minutes') || '0');
  const initialRush = searchParams.get('rush') === '1';

  const [catalogue, setCatalogue] = useState<PublicCatalogueItem[]>([]);
  const [nextId, setNextId] = useState(2);
  const [matRows, setMatRows] = useState<MaterialRow[]>([
    { id: 1, materialCode: initialMat, colourName: initialColour, productId: initialProductId },
  ]);
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [externalModelUrl, setExternalModelUrl] = useState('');
  const [modelDescription, setModelDescription] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [dimensionsScale, setDimensionsScale] = useState('');
  const [intendedUse, setIntendedUse] = useState('');
  const [qualityRequirement, setQualityRequirement] = useState<'standard' | 'strength' | 'detail' | 'unsure'>('standard');
  const [notes, setNotes] = useState('');
  const [isRush, setIsRush] = useState(initialRush);
  const [knownGrams, setKnownGrams] = useState(initialGrams);
  const [knownHours, setKnownHours] = useState(
    initialMins > 0 ? String(Math.floor(initialMins / 60)) : '',
  );
  const [knownMinutes, setKnownMinutes] = useState(
    initialMins > 0 ? String(initialMins % 60) : '',
  );
  const [ipRightsConfirmed, setIpRightsConfirmed] = useState(false);
  const [policyAccepted, setPolicyAccepted] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<{
    quoteNumber: string;
    trackingPath: string;
    trackingToken: string;
    estimate: QuoteCalculationResult | null;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    api
      .getPublicCatalogue()
      .then((res) => setCatalogue(res.items))
      .catch(() => {
        // Non-blocking: customer can still type any preferred colour manually.
      });
  }, []);

  const addMaterialRow = () => {
    const id = nextId;
    setNextId((n) => n + 1);
    setMatRows((prev) => [...prev, { id, materialCode: materials[0]?.code ?? 'PLA_BASIC', colourName: '' }]);
  };

  const updateRow = (id: number, patch: Partial<MaterialRow>) => {
    setMatRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const removeRow = (id: number) => {
    setMatRows((prev) => (prev.length > 1 ? prev.filter((r) => r.id !== id) : prev));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    const gramsVal = knownGrams.trim() ? Number(knownGrams) : undefined;
    const totalMins =
      knownHours.trim() || knownMinutes.trim()
        ? Math.max(0, Number(knownHours) || 0) * 60 + Math.max(0, Number(knownMinutes) || 0)
        : undefined;

    try {
      const res = await api.submitQuote({
        customerName,
        customerEmail,
        customerPhone,
        externalModelUrl,
        modelDescription,
        materials: matRows.map((r) => ({
          materialCode: r.materialCode,
          colourName: r.colourName,
          ...(r.productId ? { productId: r.productId } : {}),
        })),
        quantity: Math.max(1, Math.floor(Number(quantity) || 1)),
        dimensionsScale,
        intendedUse,
        qualityRequirement,
        notes,
        isRush,
        knownGrams: gramsVal && gramsVal > 0 ? gramsVal : undefined,
        knownPrintMinutes: totalMins && totalMins > 0 ? totalMins : undefined,
        ipRightsConfirmed,
        policyAccepted,
      });
      setSubmitted(res);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit quote request.');
    } finally {
      setSubmitting(false);
    }
  };

  if (submitted) {
    const fullTrackingUrl = `${window.location.origin}${submitted.trackingPath}`;
    return (
      <div className="panel panel-lg stack" style={{ maxWidth: '680px', margin: '0 auto' }}>
        <div className="badge badge-ok" style={{ alignSelf: 'flex-start' }}>
          Quote Request Received
        </div>
        <h1>Thanks! We&apos;ve got your request.</h1>
        <p className="muted">
          Save your private tracking link below to check status updates — no account needed.
        </p>

        <div className="panel-subtle stack-sm">
          <div className="row-between">
            <span className="small muted">Quote Reference</span>
            <span id="submitted-quote-number" className="mono" style={{ fontWeight: 700 }}>
              {submitted.quoteNumber}
            </span>
          </div>
          {submitted.estimate && (
            <div className="row-between">
              <span className="small muted">Preliminary Non-Binding Estimate</span>
              <span className="mono" style={{ fontWeight: 700 }}>
                {formatCad(submitted.estimate.grandTotalCents)} (est. deposit {formatCad(submitted.estimate.depositCents)})
              </span>
            </div>
          )}
        </div>

        <div className="field">
          <label htmlFor="tracking-link-output">Private Tracking Link</label>
          <div className="row" style={{ flexWrap: 'nowrap' }}>
            <input
              id="tracking-link-output"
              className="input mono small"
              readOnly
              value={fullTrackingUrl}
            />
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                void navigator.clipboard?.writeText(fullTrackingUrl);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>

        <div className="row">
          <Link to={submitted.trackingPath} className="btn btn-primary">
            Open Tracking Page
          </Link>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setSubmitted(null);
              setExternalModelUrl('');
              setModelDescription('');
              setNotes('');
            }}
          >
            Submit Another Request
          </button>
        </div>

        <p className="xsmall soft">
          Automated email &amp; push notifications are scheduled for Stage 4 — for now, bookmark your tracking link above.
        </p>
      </div>
    );
  }

  return (
    <div className="stack-lg" style={{ maxWidth: '820px', margin: '0 auto' }}>
      <div className="section-header" style={{ marginBottom: 0 }}>
        <h1>Request a Free Quote</h1>
        <p className="muted">
          Send us a link to a 3D model (MakerWorld, Printables, Thingiverse, etc.) or describe what you need. We will slice it in Bambu Studio and confirm the final CAD price.
        </p>
      </div>

      <div className="callout">
        <strong>Need a model?</strong> Find one below, copy the page URL, and paste it into the form. Direct <code>.stl</code>, <code>.3mf</code>, <code>.obj</code>, and <code>.step</code> file uploads (backed by private Google Drive storage) + interactive 3D preview launch in <strong>Stage 3</strong>.
        <div className="repo-links">
          <a href="https://makerworld.com" target="_blank" rel="noopener noreferrer" className="repo-link">
            MakerWorld
          </a>
          <a href="https://www.printables.com" target="_blank" rel="noopener noreferrer" className="repo-link">
            Printables
          </a>
          <a href="https://www.thingiverse.com" target="_blank" rel="noopener noreferrer" className="repo-link">
            Thingiverse
          </a>
        </div>
      </div>

      <form className="panel panel-lg stack" onSubmit={handleSubmit}>
        <h3>1. Your Model</h3>
        <div className="field">
          <label htmlFor="quote-url">Model Link (HTTPS URL)</label>
          <input
            id="quote-url"
            className="input"
            type="url"
            placeholder="https://makerworld.com/en/models/..."
            value={externalModelUrl}
            onChange={(e) => setExternalModelUrl(e.target.value)}
          />
          <span className="field-hint">
            For security, we never automatically download or execute files from pasted links.
          </span>
        </div>

        <div className="field">
          <label htmlFor="quote-desc">Model Description / CAD Idea (required if no link)</label>
          <textarea
            id="quote-desc"
            className="textarea"
            placeholder="Name of the part, which plate/profile you want, or describe a custom part you need designed."
            value={modelDescription}
            onChange={(e) => setModelDescription(e.target.value)}
          />
        </div>

        <hr className="divider" />
        <h3>2. Material, Colour &amp; Print Options</h3>
        {matRows.map((row) => {
          const matchingColours = catalogue.filter((c) => c.materialCode === row.materialCode);
          const selectedProduct = row.productId
            ? matchingColours.find((c) => c.id === row.productId)
            : undefined;
          return (
            <div key={row.id} className="stack-sm" style={{ paddingBottom: '12px', borderBottom: '1px solid var(--color-border)' }}>
              <div className="filament-row" style={{ borderTop: 'none', paddingTop: 0 }}>
                <div className="field">
                  <label htmlFor={`q-mat-${row.id}`}>Material</label>
                  <select
                    id={`q-mat-${row.id}`}
                    className="select"
                    value={row.materialCode}
                    onChange={(e) =>
                      updateRow(row.id, { materialCode: e.target.value, productId: undefined })
                    }
                  >
                    {materials.map((m) => (
                      <option key={m.code} value={m.code}>
                        {m.name} ({formatCad(m.ratePer100gCents)}/100g)
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor={`q-cat-${row.id}`}>Catalogue Colour (live stock)</label>
                  <select
                    id={`q-cat-${row.id}`}
                    className="select"
                    value={row.productId ? String(row.productId) : ''}
                    onChange={(e) => {
                      const pid = Number(e.target.value);
                      if (!pid) {
                        updateRow(row.id, { productId: undefined });
                        return;
                      }
                      const found = matchingColours.find((c) => c.id === pid);
                      if (found) {
                        updateRow(row.id, {
                          productId: found.id,
                          colourName: `${found.manufacturer} ${found.colourName}`,
                        });
                      }
                    }}
                  >
                    <option value="">Other / custom colour</option>
                    {matchingColours.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.colourName} — {AVAILABILITY_LABELS[c.availabilityStatus]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor={`q-col-${row.id}`}>Preferred Colour</label>
                  <input
                    id={`q-col-${row.id}`}
                    className="input"
                    type="text"
                    placeholder="e.g. Matte Black, or Any"
                    value={row.colourName}
                    onChange={(e) => updateRow(row.id, { colourName: e.target.value, productId: undefined })}
                  />
                </div>

                <div className="field">
                  <span className="field-label muted">&nbsp;</span>
                  {matRows.length > 1 ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => removeRow(row.id)}
                    >
                      Remove
                    </button>
                  ) : (
                    <span className="xsmall soft">&nbsp;</span>
                  )}
                </div>
              </div>

              {selectedProduct && (
                <div className="row xsmall" style={{ gap: '8px' }}>
                  <ColourSwatch hex={selectedProduct.swatchHex} hexes={selectedProduct.swatchHexes} size={18} />
                  <span
                    className={`badge ${
                      selectedProduct.availabilityStatus === 'in_stock'
                        ? 'badge-ok'
                        : selectedProduct.availabilityStatus === 'limited_stock'
                          ? 'badge-warn'
                          : ''
                    }`}
                  >
                    {AVAILABILITY_LABELS[selectedProduct.availabilityStatus]}
                  </span>
                  {selectedProduct.availabilityStatus === 'special_order' ? (
                    <span className="muted">
                      Special-order filament typically takes {selectedProduct.turnaroundMinDays}–{selectedProduct.turnaroundMaxDays} business days and requires a {config.pricing.rules.specialOrderDepositPercent}% deposit (or procurement cost).
                    </span>
                  ) : (
                    <span className="muted">
                      Est. {selectedProduct.turnaroundMinDays}–{selectedProduct.turnaroundMaxDays} business days turnaround.
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        })}
        <div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={addMaterialRow}>
            + Add Another Colour / Material
          </button>
        </div>

        <div className="grid-3">
          <div className="field">
            <label htmlFor="quote-qty">Quantity</label>
            <input
              id="quote-qty"
              className="input mono"
              type="number"
              min="1"
              max="500"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="quote-dims">Size / Scale (optional)</label>
            <input
              id="quote-dims"
              className="input"
              type="text"
              placeholder="e.g. 100% scale, or 120mm wide"
              value={dimensionsScale}
              onChange={(e) => setDimensionsScale(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="quote-quality">Strength / Quality</label>
            <select
              id="quote-quality"
              className="select"
              value={qualityRequirement}
              onChange={(e) =>
                setQualityRequirement(
                  e.target.value as 'standard' | 'strength' | 'detail' | 'unsure',
                )
              }
            >
              <option value="standard">Standard (balanced)</option>
              <option value="strength">Extra Strong (functional)</option>
              <option value="detail">Fine Detail (display)</option>
              <option value="unsure">Not sure — recommend</option>
            </select>
          </div>
        </div>

        <div className="grid-2">
          <div className="field">
            <label htmlFor="quote-use">Intended Use (optional)</label>
            <input
              id="quote-use"
              className="input"
              type="text"
              placeholder="e.g. Indoor shelf hook, outdoor garden mount"
              value={intendedUse}
              onChange={(e) => setIntendedUse(e.target.value)}
            />
          </div>
          <label className="checkbox-row" style={{ alignSelf: 'end' }}>
            <input
              id="quote-rush"
              type="checkbox"
              checked={isRush}
              onChange={(e) => setIsRush(e.target.checked)}
            />
            <span>
              Rush order (+{config.pricing.rules.rushSurchargePercent}% surcharge)
            </span>
          </label>
        </div>

        <div className="panel-subtle stack-sm">
          <div className="small" style={{ fontWeight: 600 }}>
            Optional: Known Slicer Values (for a preliminary estimate)
          </div>
          <div className="grid-3">
            <div className="field">
              <label htmlFor="quote-grams">Grams</label>
              <input
                id="quote-grams"
                className="input mono"
                type="number"
                min="0"
                step="1"
                placeholder="Leave blank if unsure"
                value={knownGrams}
                onChange={(e) => setKnownGrams(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="quote-hours">Print Hours</label>
              <input
                id="quote-hours"
                className="input mono"
                type="number"
                min="0"
                step="1"
                value={knownHours}
                onChange={(e) => setKnownHours(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="quote-minutes">Print Minutes</label>
              <input
                id="quote-minutes"
                className="input mono"
                type="number"
                min="0"
                max="59"
                step="1"
                value={knownMinutes}
                onChange={(e) => setKnownMinutes(e.target.value)}
              />
            </div>
          </div>
        </div>

        <div className="field">
          <label htmlFor="quote-notes">Additional Notes (optional)</label>
          <textarea
            id="quote-notes"
            className="textarea"
            placeholder="Deadlines, matching tolerances, colour alternatives, or special instructions."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        <hr className="divider" />
        <h3>3. Contact Details (Local Pickup Only)</h3>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="quote-name">Your Name *</label>
            <input
              id="quote-name"
              className="input"
              required
              autoComplete="name"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="quote-email">Email Address *</label>
            <input
              id="quote-email"
              className="input"
              type="email"
              required
              autoComplete="email"
              value={customerEmail}
              onChange={(e) => setCustomerEmail(e.target.value)}
            />
          </div>
        </div>
        <div className="field" style={{ maxWidth: '340px' }}>
          <label htmlFor="quote-phone">Phone / Text (optional)</label>
          <input
            id="quote-phone"
            className="input"
            type="tel"
            autoComplete="tel"
            value={customerPhone}
            onChange={(e) => setCustomerPhone(e.target.value)}
          />
        </div>

        <hr className="divider" />
        <div className="stack-sm">
          <label className="checkbox-row">
            <input
              id="quote-ip-rights"
              type="checkbox"
              checked={ipRightsConfirmed}
              onChange={(e) => setIpRightsConfirmed(e.target.checked)}
            />
            <span>
              I confirm I have the legal right/licence to print this model, and it is not a safety-critical automotive, medical, aircraft, or firearm component.
            </span>
          </label>

          <label className="checkbox-row">
            <input
              id="quote-policy-accept"
              type="checkbox"
              checked={policyAccepted}
              onChange={(e) => setPolicyAccepted(e.target.checked)}
            />
            <span>
              I have read and agree to the{' '}
              <Link to="/policies" target="_blank">
                Terms, Deposit, BC Cancellation/Refund, and Local Pickup Policies
              </Link>{' '}
              (Courtenay pickup only — no shipping).
            </span>
          </label>
        </div>

        {error && <div className="callout callout-danger">{error}</div>}

        <div>
          <button
            id="quote-submit-btn"
            type="submit"
            className="btn btn-primary"
            disabled={submitting}
          >
            {submitting ? 'Submitting Request...' : 'Submit Free Quote Request'}
          </button>
        </div>
      </form>
    </div>
  );
}
