import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  ALLOWED_ORDER_TRANSITIONS,
  ORDER_STATUS_LABELS,
  formatCad,
  formatDuration,
  type OrderStatus,
} from '@cv3dp/core';
import { Link, useSearchParams } from 'react-router-dom';
import {
  api,
  type AdminCatalogueProduct,
  type AdminPrinterInfo,
  type AdminQuoteDetail,
  type AdminQuoteListItem,
  type QuoteFileSummary,
} from '../../api/client.ts';
import { QuoteWorkbench } from '../../components/QuoteWorkbench.tsx';

const ModelPreview3D = lazy(() => import('../../components/ModelPreview3D.tsx'));

const FILTER_CHIPS: Array<{ value: string; label: string }> = [
  { value: '', label: 'All' },
  { value: 'quote_requested', label: 'New' },
  { value: 'awaiting_review', label: 'Review' },
  { value: 'awaiting_slicing', label: 'Slicing' },
  { value: 'quote_prepared', label: 'Prepared' },
  { value: 'awaiting_customer_acceptance', label: 'Sent' },
  { value: 'awaiting_deposit', label: 'Deposit Due' },
  { value: 'cancelled', label: 'Cancelled' },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function AdminQuotesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [quotes, setQuotes] = useState<AdminQuoteListItem[]>([]);
  const [catalogueProducts, setCatalogueProducts] = useState<AdminCatalogueProduct[]>([]);
  const [printers, setPrinters] = useState<AdminPrinterInfo[]>([]);
  const [statusFilter, setStatusFilter] = useState(() => FILTER_CHIPS.find(c => c.value === searchParams.get('status'))?.value ?? '');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const selectedIdParam = Number(searchParams.get('selected') || '0');
  const [mobilePane, setMobilePane] = useState<'list' | 'detail'>(() =>
    selectedIdParam > 0 ? 'detail' : 'list',
  );
  const [detail, setDetail] = useState<AdminQuoteDetail | null>(null);
  const [draftStatus, setDraftStatus] = useState<OrderStatus>('quote_requested');
  const [draftNotes, setDraftNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  // 3D Preview modal state for attached customer files
  const [previewState, setPreviewState] = useState<{
    filename: string;
    bytes: Uint8Array | null;
    loading: boolean;
    error: string | null;
  } | null>(null);

  const loadQuotes = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listQuotes({ status: statusFilter, q: search });
      setQuotes(res.quotes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load quotes.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    void loadQuotes();
  }, [loadQuotes]);

  useEffect(() => {
    Promise.all([api.listAdminCatalogue(), api.getPrinters()])
      .then(([cat, pr]) => {
        setCatalogueProducts(cat.products);
        setPrinters(pr.printers);
      })
      .catch(() => {
        // Non-blocking fallback
      });
  }, []);

  const loadedQuoteIdRef = useRef<number | null>(null);

  const loadDetail = useCallback(async (id: number) => {
    setSaveMessage(null);
    loadedQuoteIdRef.current = id;
    try {
      const res = await api.getQuoteDetail(id);
      setDetail(res);
      setDraftStatus(res.quote.status);
      setDraftNotes(res.quote.adminNotes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load quote detail.');
    }
  }, []);

  useEffect(() => {
    if (selectedIdParam > 0) {
      setMobilePane('detail');
      if (loadedQuoteIdRef.current !== selectedIdParam) {
        void loadDetail(selectedIdParam);
      }
      return;
    }
    if (loadedQuoteIdRef.current === null && quotes.length > 0) {
      void loadDetail(quotes[0]!.id);
    }
  }, [selectedIdParam, quotes, loadDetail]);

  const handleSave = async () => {
    if (!detail) return;
    setSaving(true);
    setSaveMessage(null);
    setError(null);
    try {
      await api.updateQuote(detail.quote.id, {
        status: draftStatus !== detail.quote.status ? draftStatus : undefined,
        adminNotes: draftNotes,
      });
      await Promise.all([loadQuotes(), loadDetail(detail.quote.id)]);
      setSaveMessage('Quote updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save quote changes.');
    } finally {
      setSaving(false);
    }
  };

  const handleOpenFilePreview = async (file: QuoteFileSummary) => {
    if (!detail) return;
    setPreviewState({ filename: file.originalFilename, bytes: null, loading: true, error: null });
    try {
      const bytes = await api.downloadQuoteFileBytes(detail.quote.id, file.id);
      setPreviewState({ filename: file.originalFilename, bytes, loading: false, error: null });
    } catch (err) {
      setPreviewState({
        filename: file.originalFilename,
        bytes: null,
        loading: false,
        error: err instanceof Error ? err.message : 'Unable to load 3D file.',
      });
    }
  };

  const handleDeleteFile = async (file: QuoteFileSummary) => {
    if (!detail) return;
    if (!window.confirm(`Delete "${file.originalFilename}" from private storage?`)) return;
    try {
      await api.deleteQuoteFile(detail.quote.id, file.id);
      await loadDetail(detail.quote.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete file.');
    }
  };

  const allowedNextStatuses: OrderStatus[] = detail
    ? [detail.quote.status, ...ALLOWED_ORDER_TRANSITIONS[detail.quote.status]]
    : [];

  return (
    <div className="stack">
      <div>
        <h1>Quotes &amp; Workbench</h1>
        <p className="small muted">
          Inspect private uploads in 3D, import sliced <code>.gcode.3mf</code> or screenshots, check live stock, and approve CAD quotes.
        </p>
      </div>

      <div className="row">
        <input
          id="admin-quote-search"
          className="input"
          type="search"
          placeholder="Search quote #, customer, or email..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ flex: 1, minWidth: '200px' }}
        />
      </div>

      <div className="chip-row">
        {FILTER_CHIPS.map((c) => (
          <button
            key={c.value}
            type="button"
            className={`chip${statusFilter === c.value ? ' active' : ''}`}
            onClick={() => setStatusFilter(c.value)}
          >
            {c.label}
          </button>
        ))}
      </div>

      {error && <div className="callout callout-danger small">{error}</div>}

      <div className={`admin-quotes-grid ${mobilePane === 'detail' ? 'mobile-pane-detail' : 'mobile-pane-list'}`}>
        <div className="stack-sm admin-list-pane">
          {loading ? (
            <p className="small muted">Loading quotes...</p>
          ) : quotes.length === 0 ? (
            <div className="panel small muted">No matching quote requests.</div>
          ) : (
            quotes.map((q) => (
              <button
                key={q.id}
                type="button"
                className={`quote-card${detail?.quote.id === q.id ? ' selected' : ''}`}
                onClick={() => {
                  setMobilePane('detail');
                  if (detail?.quote.id === q.id || loadedQuoteIdRef.current === q.id) return;
                  setSearchParams({ selected: String(q.id) });
                  void loadDetail(q.id);
                }}
              >
                <div className="row-between">
                  <span className="mono small" style={{ fontWeight: 700 }}>
                    {q.quoteNumber}
                  </span>
                  <div className="row" style={{ gap: '6px' }}>
                    {q.isRush && <span className="badge badge-rush">Rush</span>}
                    <span className="badge badge-accent">{q.statusLabel}</span>
                  </div>
                </div>
                <div className="row-between small">
                  <span>{q.customerName}</span>
                  <span className="mono">
                    {q.estimatedTotalCents !== null ? formatCad(q.estimatedTotalCents) : 'Pending slice'}
                  </span>
                </div>
                <div className="xsmall soft">
                  {q.modelRepository || 'Uploaded / description'} · Qty {q.quantity} · v{q.pricingVersionNumber}
                </div>
              </button>
            ))
          )}
        </div>

        <div className="admin-detail-pane">
          <button
            type="button"
            className="btn btn-secondary btn-sm mobile-back-btn"
            onClick={() => setMobilePane('list')}
          >
            ← Back to Quotes
          </button>
          {!detail ? (
            <div className="panel small muted">Select a quote to inspect details.</div>
          ) : (
            <div className="panel stack">
              <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
                <div>
                  <div className="xsmall mono soft">PRICING SNAPSHOT v{detail.quote.pricingVersionNumber}</div>
                  <h2 className="mono">{detail.quote.quoteNumber}</h2>
                </div>
                <div className="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
                  <span className="badge badge-accent">{detail.quote.statusLabel}</span>
                  {(detail.quote.acceptedAt ||
                    [
                      'awaiting_deposit',
                      'deposit_received',
                      'awaiting_filament_purchase',
                      'filament_ordered',
                      'awaiting_filament_delivery',
                      'ready_to_print',
                      'printing',
                      'print_failed',
                      'reprinting',
                      'quality_inspection',
                      'ready_for_pickup',
                      'pickup_scheduled',
                      'completed',
                      'uncollected',
                      'refunded',
                    ].includes(detail.quote.status)) && (
                    <Link
                      to={`/admin/orders?selected=${detail.quote.id}`}
                      className="btn btn-primary btn-sm"
                    >
                      Manage Order &amp; Payments →
                    </Link>
                  )}
                </div>
              </div>

              <ul className="spec-list">
                <li>
                  <span className="spec-label">Customer</span>
                  <span className="spec-value" style={{ fontFamily: 'var(--font-sans)' }}>
                    {detail.quote.customerName}
                  </span>
                </li>
                <li>
                  <span className="spec-label">Email</span>
                  <a href={`mailto:${detail.quote.customerEmail}`}>{detail.quote.customerEmail}</a>
                </li>
                {detail.quote.customerPhone && (
                  <li>
                    <span className="spec-label">Phone</span>
                    <span className="spec-value">{detail.quote.customerPhone}</span>
                  </li>
                )}
                {detail.quote.externalModelUrl && (
                  <li>
                    <span className="spec-label">Model Link</span>
                    <a
                      href={detail.quote.externalModelUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open on {detail.quote.modelRepository || 'External Site'}
                    </a>
                  </li>
                )}
                <li>
                  <span className="spec-label">Materials</span>
                  <span className="spec-value" style={{ fontFamily: 'var(--font-sans)' }}>
                    {detail.quote.materials
                      .map((m) => `${m.materialCode}${m.colourName ? ` (${m.colourName})` : ''}`)
                      .join(', ')}
                  </span>
                </li>
                <li>
                  <span className="spec-label">Quantity / Quality</span>
                  <span className="spec-value" style={{ fontFamily: 'var(--font-sans)' }}>
                    {detail.quote.quantity} · {detail.quote.qualityRequirement}
                  </span>
                </li>
                {detail.quote.dimensionsScale && (
                  <li>
                    <span className="spec-label">Size / Scale</span>
                    <span className="spec-value" style={{ fontFamily: 'var(--font-sans)' }}>
                      {detail.quote.dimensionsScale}
                    </span>
                  </li>
                )}
              </ul>

              {detail.quote.modelDescription && (
                <div className="panel-subtle small">
                  <strong>Description:</strong> {detail.quote.modelDescription}
                </div>
              )}
              {detail.quote.notes && (
                <div className="panel-subtle small">
                  <strong>Customer notes:</strong> {detail.quote.notes}
                </div>
              )}

              {/* Attached Customer Files */}
              <div className="stack-sm">
                <div className="small" style={{ fontWeight: 700 }}>
                  Attached Private Model Files ({detail.files.length})
                </div>
                {detail.files.length === 0 ? (
                  <p className="xsmall muted">No files uploaded with this request.</p>
                ) : (
                  detail.files.map((f) => (
                    <div key={f.id} className="file-item" data-testid={`admin-file-${f.id}`}>
                      <div className="stack-sm" style={{ gap: '2px', minWidth: 0 }}>
                        <span className="mono small" style={{ fontWeight: 600, wordBreak: 'break-all' }}>
                          {f.originalFilename}
                        </span>
                        <span className="xsmall muted">
                          {formatBytes(f.sizeBytes)} · {f.fileKind}
                          {f.dimensions ? ` · ${f.dimensions.xMm}×${f.dimensions.yMm}×${f.dimensions.zMm} mm` : ''}
                          {' · '}Expires {new Date(f.expiresAt).toLocaleDateString('en-CA')}
                        </span>
                      </div>
                      <div className="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
                        {f.fileExt !== '.step' && f.fileExt !== '.stp' && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => void handleOpenFilePreview(f)}
                          >
                            Preview 3D
                          </button>
                        )}
                        <a
                          href={`/api/admin/quotes/${detail.quote.id}/files/${f.id}/download`}
                          className="btn btn-secondary btn-sm"
                        >
                          Download
                        </a>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => void handleDeleteFile(f)}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Quote Workbench (Stage 3) */}
              <QuoteWorkbench
                key={detail.quote.id}
                detail={detail}
                catalogueProducts={catalogueProducts}
                printers={printers}
                onUpdated={async () => {
                  await Promise.all([loadQuotes(), loadDetail(detail.quote.id)]);
                }}
              />

              {detail.quote.estimate && !detail.quote.approvedQuote && (
                <div className="panel-subtle stack-sm">
                  <div className="row-between small">
                    <strong>Preliminary Estimate (v{detail.quote.pricingVersionNumber})</strong>
                    <span id="admin-detail-est-total" className="mono" style={{ fontWeight: 700 }}>
                      {formatCad(detail.quote.estimate.grandTotalCents)}
                    </span>
                  </div>
                  <div className="xsmall muted">
                    {detail.quote.estimate.totalFilamentGrams} g ·{' '}
                    {formatDuration(detail.quote.estimate.totalPrintMinutes)} · Est. deposit{' '}
                    {formatCad(detail.quote.estimate.depositCents)}
                  </div>
                </div>
              )}

              <hr className="divider" />

              <div className="field">
                <label htmlFor="admin-quote-status">Status (enforces valid state transitions)</label>
                <select
                  id="admin-quote-status"
                  className="select"
                  value={draftStatus}
                  onChange={(e) => setDraftStatus(e.target.value as OrderStatus)}
                >
                  {allowedNextStatuses.map((s) => (
                    <option key={s} value={s}>
                      {ORDER_STATUS_LABELS[s]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="admin-quote-notes">Private Admin Notes (never shown to customer)</label>
                <textarea
                  id="admin-quote-notes"
                  className="textarea"
                  value={draftNotes}
                  onChange={(e) => setDraftNotes(e.target.value)}
                  placeholder="Slicer notes, printer assignment, follow-up details..."
                />
              </div>

              {saveMessage && <div className="callout callout-ok small">{saveMessage}</div>}

              <button
                id="admin-quote-save-btn"
                type="button"
                className="btn btn-secondary"
                onClick={handleSave}
                disabled={saving}
              >
                {saving ? 'Saving...' : 'Save Status / Notes'}
              </button>

              {detail.slicerImports.length > 0 && (
                <div className="stack-sm">
                  <div className="xsmall muted" style={{ fontWeight: 700, textTransform: 'uppercase' }}>
                    Slicer / OCR Import History
                  </div>
                  {detail.slicerImports.map((si) => (
                    <div key={si.id} className="xsmall muted row-between" style={{ gap: '8px' }}>
                      <span>
                        <span className="badge" style={{ marginRight: '6px' }}>{si.sourceType}</span>
                        {si.filename || 'Manual'}
                        {si.confidence !== null ? ` (${Math.round(si.confidence)}%)` : ''}
                      </span>
                      <span className="mono">{new Date(si.createdAt).toLocaleString('en-CA')}</span>
                    </div>
                  ))}
                </div>
              )}

              {detail.events.length > 0 && (
                <div className="stack-sm">
                  <div className="xsmall muted" style={{ fontWeight: 700, textTransform: 'uppercase' }}>
                    History
                  </div>
                  {detail.events.map((ev) => (
                    <div key={ev.id} className="xsmall muted row-between" style={{ gap: '8px' }}>
                      <span>
                        {ev.fromStatus ? `${ev.fromStatus} → ` : ''}
                        <strong>{ev.toStatus}</strong>
                      </span>
                      <span className="mono">{new Date(ev.createdAt).toLocaleString('en-CA')}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 3D Preview Modal for Admin File Inspection */}
      {previewState && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`3D Preview: ${previewState.filename}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setPreviewState(null);
          }}
        >
          <div className="modal-sheet stack" style={{ maxWidth: '720px' }}>
            <div className="row-between">
              <h3 className="mono" style={{ wordBreak: 'break-all' }}>{previewState.filename}</h3>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setPreviewState(null)}
              >
                Close
              </button>
            </div>
            {previewState.loading ? (
              <p className="small muted">Downloading model from private storage...</p>
            ) : previewState.error ? (
              <div className="callout callout-danger small">{previewState.error}</div>
            ) : (
              <Suspense fallback={<p className="small muted">Loading 3D viewer...</p>}>
                <ModelPreview3D filename={previewState.filename} bytes={previewState.bytes} />
              </Suspense>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
