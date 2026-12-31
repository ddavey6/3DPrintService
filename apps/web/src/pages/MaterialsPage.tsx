import { FilamentComparison } from '../components/FilamentComparison.tsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AVAILABILITY_LABELS, formatCad } from '@cv3dp/core';
import { Link } from 'react-router-dom';
import { api, type PublicCatalogueItem } from '../api/client.ts';
import { ColourSwatch } from '../components/ColourSwatch.tsx';
import { usePublicConfig } from '../context/ConfigContext.tsx';

function availabilityBadgeClass(status: PublicCatalogueItem['availabilityStatus']): string {
  switch (status) {
    case 'in_stock':
      return 'badge badge-ok';
    case 'limited_stock':
      return 'badge badge-warn';
    case 'special_order':
      return 'badge';
    default:
      return 'badge badge-danger';
  }
}

export function MaterialsPage() {
  const { config } = usePublicConfig();
  const { pricing } = config;
  const [items, setItems] = useState<PublicCatalogueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [materialFilter, setMaterialFilter] = useState('');
  const [availabilityFilter, setAvailabilityFilter] = useState<'in_stock' | 'limited_stock' | 'special_order' | 'all'>('all');
  const defaultFilterAppliedRef = useRef(false);
  const [search, setSearch] = useState('');
  const [showLimit, setShowLimit] = useState(36);

  const loadCatalogue = useCallback(() => {
    setLoading(true);
    api
      .getPublicCatalogue()
      .then((res) => {
        setItems(res.items);
        setError(null);
        if (!defaultFilterAppliedRef.current) {
          const strictInStock = res.items.filter((i) => i.availabilityStatus === 'in_stock').length;
          const limitedCount = res.items.filter((i) => i.availabilityStatus === 'limited_stock').length;
          if (strictInStock > 0) {
            setAvailabilityFilter('in_stock');
          } else if (limitedCount > 0) {
            setAvailabilityFilter('limited_stock');
          } else {
            setAvailabilityFilter('all');
          }
          defaultFilterAppliedRef.current = true;
        }
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load colour availability.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadCatalogue();
  }, [loadCatalogue]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (materialFilter && item.materialCode !== materialFilter) return false;
      if (availabilityFilter !== 'all' && item.availabilityStatus !== availabilityFilter) {
        return false;
      }
      if (q) {
        const hay = `${item.manufacturer} ${item.materialName} ${item.productName} ${item.colourName} ${item.colourCode}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, materialFilter, availabilityFilter, search]);

  const inStockCount = useMemo(
    () =>
      items.filter(
        (i) => i.availabilityStatus === 'in_stock' || i.availabilityStatus === 'limited_stock',
      ).length,
    [items],
  );

  const visibleItems = filtered.slice(0, showLimit);

  return (
    <div className="stack-lg">
      <div className="section-header-row" style={{ marginBottom: 0 }}>
        <div>
          <h1>Materials &amp; Live Colours</h1>
          <p className="muted">
            Priced in CAD per 100 g of total sliced filament, plus {formatCad(pricing.rules.machineHourRateCents)}/hr machine time ({formatCad(pricing.rules.minimumOrderCents)} minimum order).
          </p>
        </div>
        <div className="row filament-compare-actions">
          <FilamentComparison />
          <Link to="/estimate" className="btn btn-primary btn-sm">
            Open Calculator
          </Link>
        </div>
      </div>

      {/* Live Colour Availability Browser */}
      <section className="stack">
        <div className="row-between">
          <h2>Filament Colour Availability</h2>
          <span className="small muted mono">
            {inStockCount} in stock · {items.length} total colours
          </span>
        </div>

        <div className="row" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <input
            id="materials-search"
            className="input"
            type="search"
            placeholder="Search colour, code, brand, or finish..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setShowLimit(36);
            }}
            style={{ flex: 1, minWidth: '210px' }}
          />
          <div className="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`chip${availabilityFilter === 'in_stock' ? ' active' : ''}`}
              onClick={() => setAvailabilityFilter('in_stock')}
            >
              In Stock
            </button>
            <button
              type="button"
              className={`chip${availabilityFilter === 'limited_stock' ? ' active' : ''}`}
              onClick={() => setAvailabilityFilter('limited_stock')}
            >
              Limited Stock
            </button>
            <button
              type="button"
              className={`chip${availabilityFilter === 'special_order' ? ' active' : ''}`}
              onClick={() => setAvailabilityFilter('special_order')}
            >
              Special Order
            </button>
            <button
              type="button"
              className={`chip${availabilityFilter === 'all' ? ' active' : ''}`}
              onClick={() => setAvailabilityFilter('all')}
            >
              All Catalogue
            </button>
          </div>
        </div>

        <div className="chip-row" aria-label="Filter by material">
          <button
            type="button"
            className={`chip${materialFilter === '' ? ' active' : ''}`}
            onClick={() => {
              setMaterialFilter('');
              setShowLimit(36);
            }}
          >
            All Materials
          </button>
          {pricing.rules.materials.map((m) => (
            <button
              key={m.code}
              type="button"
              className={`chip${materialFilter === m.code ? ' active' : ''}`}
              onClick={() => {
                setMaterialFilter(m.code);
                setShowLimit(36);
              }}
            >
              {m.name}
            </button>
          ))}
        </div>

        {!loading && !error && inStockCount === 0 && items.length > 0 && (
          <div className="callout callout-info small">
            Showing full catalogue — all colours are currently available by special order ({pricing.rules.specialOrderMinDays}–{pricing.rules.specialOrderMaxDays} business days est.).
          </div>
        )}

        {loading && <p className="muted small">Loading live filament availability...</p>}
        {error && (
          <div className="callout callout-danger small row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
            <span>{error}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={loadCatalogue}>
              Retry
            </button>
          </div>
        )}

        {!loading && filtered.length === 0 && (
          <div className="panel small muted">
            No matching colours found. Try clearing filters or request a custom filament in your quote.
          </div>
        )}

        {!loading && visibleItems.length > 0 && (
          <>
            <div className="swatch-grid">
              {visibleItems.map((item) => {
                const quoteQs = new URLSearchParams({
                  material: item.materialCode,
                  colour: `${item.manufacturer} ${item.colourName}`.trim(),
                  productId: String(item.id),
                });
                return (
                  <article key={item.id} className="panel card-hover stack-sm">
                    <div className="row-between" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
                      <div className="row" style={{ gap: '12px', flexWrap: 'nowrap', minWidth: 0 }}>
                        <ColourSwatch
                          hex={item.swatchHex}
                          hexes={item.swatchHexes}
                          size={40}
                          translucent={item.materialCode === 'PETG_TRANSLUCENT'}
                          label={item.colourName}
                        />
                        <div style={{ minWidth: 0 }}>
                          <h3 style={{ fontSize: '1rem' }}>{item.colourName}</h3>
                          <div className="xsmall muted">
                            {item.manufacturer} · {item.productName || item.materialName}
                            {item.colourCode ? (
                              <span className="mono soft"> · #{item.colourCode}</span>
                            ) : null}
                          </div>
                        </div>
                      </div>
                      <span className={availabilityBadgeClass(item.availabilityStatus)}>
                        {AVAILABILITY_LABELS[item.availabilityStatus]}
                      </span>
                    </div>

                    <div className="row-between small" style={{ marginTop: '4px' }}>
                      <span className="mono" style={{ fontWeight: 700, color: 'var(--color-accent)' }}>
                        {formatCad(item.ratePer100gCents)}{' '}
                        <span className="xsmall muted" style={{ fontWeight: 500, fontFamily: 'var(--font-sans)' }}>/ 100g</span>
                      </span>
                      <span className="xsmall soft">
                        {item.turnaroundMinDays}–{item.turnaroundMaxDays} bus. days
                      </span>
                    </div>

                    <div className="row-between">
                      <span className="xsmall soft">
                        {item.printerCompatibility.includes('A1_MINI') ? 'X2D / A1 Mini' : 'X2D Enclosed'}
                        {item.amsCompatible ? ' · AMS' : ' · External'}
                      </span>
                      <Link to={`/quote?${quoteQs.toString()}`} className="btn btn-secondary btn-sm">
                        Quote This Colour
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>

            {filtered.length > visibleItems.length && (
              <div style={{ textAlign: 'center' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowLimit((n) => n + 36)}
                >
                  Show More ({filtered.length - visibleItems.length} remaining)
                </button>
              </div>
            )}
          </>
        )}
      </section>

      <section className="stack">
        <div className="row-between filament-compare-actions">
          <h2>Base Material Pricing Table</h2>
          <FilamentComparison />
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Material</th>
                <th>Price / 100g</th>
                <th>Printers</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {pricing.rules.materials.map((m) => (
                <tr key={m.code}>
                  <td>
                    <strong>{m.name}</strong>
                  </td>
                  <td className="mono">{formatCad(m.ratePer100gCents)}</td>
                  <td>
                    <div className="row" style={{ gap: '6px' }}>
                      <span className="badge badge-accent">
                        {m.requiresEnclosure ? 'X2D Enclosed' : 'X2D / A1 Mini'}
                      </span>
                      {!m.amsCompatible && <span className="badge">External Spool</span>}
                    </div>
                  </td>
                  <td className="small muted">{m.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid-2">
        <div className="panel stack-sm">
          <h3>Additional Service Rates</h3>
          <ul className="spec-list">
            <li>
              <span className="spec-label">3D modelling / CAD design</span>
              <span className="spec-value">Not offered (print from your file or link)</span>
            </li>
            <li>
              <span className="spec-label">Extensive finishing &amp; assembly</span>
              <span className="spec-value">{formatCad(pricing.rules.finishingHourlyCents)} / hr</span>
            </li>
            <li>
              <span className="spec-label">Rush surcharge</span>
              <span className="spec-value">+{pricing.rules.rushSurchargePercent}%</span>
            </li>
            <li>
              <span className="spec-label">Quotes &amp; local pickup</span>
              <span className="spec-value">Free</span>
            </li>
          </ul>
        </div>
        <div className="panel stack-sm">
          <h3>Turnaround Estimates</h3>
          <ul className="spec-list">
            <li>
              <span className="spec-label">In-stock filament</span>
              <span className="spec-value">
                {pricing.rules.inStockMinDays}–{pricing.rules.inStockMaxDays} business days
              </span>
            </li>
            <li>
              <span className="spec-label">Insufficient stock / restock</span>
              <span className="spec-value">
                {pricing.rules.insufficientStockMinDays}–{pricing.rules.insufficientStockMaxDays} business days
              </span>
            </li>
            <li>
              <span className="spec-label">Special-order filament</span>
              <span className="spec-value">
                {pricing.rules.specialOrderMinDays}–{pricing.rules.specialOrderMaxDays} business days
              </span>
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
