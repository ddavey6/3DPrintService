import { FilamentComparison } from '../components/FilamentComparison.tsx';
import { Suspense, lazy, useCallback, useEffect, useState, type DragEvent, type FormEvent } from 'react';
import {
  AVAILABILITY_LABELS,
  MAX_FILES_PER_QUOTE,
  MAX_UPLOAD_BYTES,
  formatCad,
  formatDuration,
  validateUploadedModelFile,
  type ModelDimensions,
  type QuoteCalculationInput,
  type QuoteCalculationResult,
} from '@cv3dp/core';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { api, type PublicCatalogueItem } from '../api/client.ts';
import { ColourSwatch } from '../components/ColourSwatch.tsx';
import { IconExternal, IconUpload } from '../components/Icons.tsx';
import { TurnstileWidget } from '../components/TurnstileWidget.tsx';
import { usePublicConfig } from '../context/ConfigContext.tsx';

const ModelPreview3D = lazy(() => import('../components/ModelPreview3D.tsx'));

interface MaterialRow {
  id: number;
  materialCode: string;
  colourName: string;
  productId?: number;
}

type FileUploadState = 'pending' | 'uploading' | 'uploaded' | 'failed';

interface PendingUploadFile {
  id: number;
  file: File;
  fileKind: string;
  dimensions: ModelDimensions | null;
  uploadState: FileUploadState;
  uploadError?: string;
  uploadedFilename?: string;
}

interface EstimateTransferPayload {
  calcInput: QuoteCalculationInput;
  summary: QuoteCalculationResult;
  promoCode?: string;
  promoSummary?: string;
}

interface DraftQuoteRecord {
  quoteNumber: string;
  trackingPath: string;
  trackingToken: string;
  estimate: QuoteCalculationResult | null;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readInitialEstimateTransfer(
  locationState: unknown,
  fromEstimateQuery: boolean,
): EstimateTransferPayload | null {
  if (
    locationState &&
    typeof locationState === 'object' &&
    'estimateTransfer' in locationState
  ) {
    const candidate = (locationState as { estimateTransfer?: EstimateTransferPayload }).estimateTransfer;
    if (candidate?.calcInput?.plates?.length && candidate?.summary) {
      return candidate;
    }
  }
  if (!fromEstimateQuery) return null;
  try {
    const raw = sessionStorage.getItem('cv3dp_pending_estimate');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as EstimateTransferPayload;
    if (parsed?.calcInput?.plates?.length && parsed?.summary) {
      return parsed;
    }
  } catch {
    // Ignore malformed session storage
  }
  return null;
}

function extractMaterialRowsFromTransfer(transfer: EstimateTransferPayload): MaterialRow[] {
  const seen = new Set<string>();
  const rows: MaterialRow[] = [];
  let seq = 1;
  for (const plate of transfer.calcInput.plates) {
    for (const f of plate.filaments) {
      const key = `${f.materialCode}::${f.productId ?? ''}::${(f.colourName ?? '').trim().toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({
        id: seq++,
        materialCode: f.materialCode,
        colourName: f.colourName ?? '',
        ...(f.productId ? { productId: f.productId } : {}),
      });
    }
  }
  return rows;
}

export function QuoteRequestPage() {
  const { config, loading: configLoading, isLive, retrying, refreshConfig } = usePublicConfig();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const materials = config.pricing.rules.materials;

  const [initialTransfer] = useState<EstimateTransferPayload | null>(() =>
    readInitialEstimateTransfer(location.state, searchParams.get('from') === 'estimate'),
  );
  const [transferredEstimate, setTransferredEstimate] = useState<EstimateTransferPayload | null>(
    initialTransfer,
  );

  const initialMat = searchParams.get('material') || materials[0]?.code || 'PLA_BASIC';
  const initialColour = searchParams.get('colour') || '';
  const initialProductId = Number(searchParams.get('productId') || '0') || undefined;
  const initialGrams = initialTransfer
    ? String(initialTransfer.summary.totalFilamentGrams)
    : searchParams.get('grams') || '';
  const initialMins = initialTransfer
    ? Math.round(initialTransfer.summary.totalPrintMinutes)
    : Number(searchParams.get('minutes') || '0');
  const initialRush = initialTransfer
    ? Boolean(initialTransfer.calcInput.isRush)
    : searchParams.get('rush') === '1';
  const initialPromo = (
    initialTransfer?.promoCode ||
    searchParams.get('promo') ||
    ''
  )
    .trim()
    .toUpperCase();

  const initialMatRows = initialTransfer
    ? extractMaterialRowsFromTransfer(initialTransfer)
    : [{ id: 1, materialCode: initialMat, colourName: initialColour, productId: initialProductId }];

  const [catalogue, setCatalogue] = useState<PublicCatalogueItem[]>([]);
  const [catalogueError, setCatalogueError] = useState<string | null>(null);
  const [nextId, setNextId] = useState(initialMatRows.length + 1);
  const [matRows, setMatRows] = useState<MaterialRow[]>(
    initialMatRows.length > 0
      ? initialMatRows
      : [{ id: 1, materialCode: initialMat, colourName: initialColour, productId: initialProductId }],
  );

  // Stage 3 model file uploads & lazy 3D preview
  const [selectedFiles, setSelectedFiles] = useState<PendingUploadFile[]>([]);
  const [activeFileId, setActiveFileId] = useState<number | null>(null);
  const [nextFileId, setNextFileId] = useState(1);
  const [fileError, setFileError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [createdDraftQuote, setCreatedDraftQuote] = useState<DraftQuoteRecord | null>(null);

  // P0-3 Turnstile state
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetNonce, setTurnstileResetNonce] = useState(0);

  // Discount / Promo code state
  const [promoInput, setPromoInput] = useState(initialPromo);
  const [appliedPromo, setAppliedPromo] = useState<{ code: string; summary: string } | null>(() =>
    initialPromo
      ? { code: initialPromo, summary: initialTransfer?.promoSummary || 'Discount code applied' }
      : null,
  );
  const [promoChecking, setPromoChecking] = useState(false);
  const [promoError, setPromoError] = useState<string | null>(null);

  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [externalModelUrl, setExternalModelUrl] = useState('');
  const [modelDescription, setModelDescription] = useState('');
  const [quantity, setQuantity] = useState(String(initialTransfer?.calcInput.plates[0]?.copies ?? 1));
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
  const [optionalOpen, setOptionalOpen] = useState(() =>
    Boolean(initialTransfer || searchParams.get('grams') || searchParams.get('minutes')),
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
    uploadedFilenames: string[];
    uploadWarnings: string[];
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const maxFiles = config.features.maxFilesPerQuote ?? MAX_FILES_PER_QUOTE;
  const maxBytes = config.features.maxUploadBytes ?? MAX_UPLOAD_BYTES;
  const uploadsEnabled = config.features.directFileUploadsEnabled;
  const turnstileActive = Boolean(
    config.features.turnstileEnabled && config.features.turnstileSiteKey,
  );

  const loadCatalogue = useCallback(() => {
    api
      .getPublicCatalogue()
      .then((res) => {
        setCatalogue(res.items);
        setCatalogueError(null);
      })
      .catch(() => {
        setCatalogueError('Live colour stock could not be loaded. You can still type your preferred colour below.');
      });
  }, []);

  useEffect(() => {
    loadCatalogue();
  }, [loadCatalogue]);

  const clearImportedEstimate = () => {
    setTransferredEstimate(null);
    try {
      sessionStorage.removeItem('cv3dp_pending_estimate');
    } catch {
      // Ignore storage failures
    }
  };

  const addIncomingFiles = async (fileList: FileList | File[]) => {
    setFileError(null);
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    if (selectedFiles.length + incoming.length > maxFiles) {
      setFileError(`You can attach up to ${maxFiles} model files per quote request.`);
      return;
    }

    const accepted: PendingUploadFile[] = [];
    let seq = nextFileId;
    const errors: string[] = [];

    for (const file of incoming) {
      if (file.size > maxBytes) {
        errors.push(`${file.name}: exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit.`);
        continue;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const check = validateUploadedModelFile(file.name, bytes);
      if (!check.valid || !check.fileKind) {
        errors.push(`${file.name}: ${check.error ?? 'Invalid model file.'}`);
        continue;
      }
      accepted.push({
        id: seq++,
        file,
        fileKind: check.fileKind,
        dimensions: null,
        uploadState: 'pending',
      });
    }

    setNextFileId(seq);
    if (accepted.length > 0) {
      setSelectedFiles((prev) => [...prev, ...accepted]);
      setActiveFileId((prev) => prev ?? accepted[0]!.id);
    }
    if (errors.length > 0) {
      setFileError(errors.join(' '));
    }
  };

  const handleFileDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files?.length) {
      void addIncomingFiles(e.dataTransfer.files);
    }
  };

  const removeFile = (id: number) => {
    setSelectedFiles((prev) => {
      const next = prev.filter((f) => f.id !== id);
      if (activeFileId === id) {
        setActiveFileId(next[0]?.id ?? null);
      }
      return next;
    });
  };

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

  const uploadAndFinalize = async (
    draft: DraftQuoteRecord,
    currentFiles: PendingUploadFile[],
  ) => {
    const working = currentFiles.map((f) => ({ ...f }));
    let anyFailed = false;

    for (let i = 0; i < working.length; i++) {
      const item = working[i]!;
      if (item.uploadState === 'uploaded') continue;

      working[i] = { ...item, uploadState: 'uploading', uploadError: undefined };
      setSelectedFiles([...working]);
      setUploadStatus(`Uploading file ${i + 1} of ${working.length}: ${item.file.name}...`);

      try {
        const up = await api.uploadQuoteFile(draft.trackingToken, item.file, item.dimensions);
        working[i] = {
          ...item,
          uploadState: 'uploaded',
          uploadedFilename: up.file.originalFilename,
          uploadError: undefined,
        };
      } catch (upErr) {
        anyFailed = true;
        working[i] = {
          ...item,
          uploadState: 'failed',
          uploadError: upErr instanceof Error ? upErr.message : 'Upload failed',
        };
      }
      setSelectedFiles([...working]);
    }

    if (anyFailed) {
      setUploadStatus(null);
      setError('One or more model files failed to upload. Your draft quote is saved — retry failed uploads below (no duplicate quote will be created).');
      return;
    }

    setUploadStatus('Finalizing your quote request...');
    await api.finalizeQuoteSubmission(draft.trackingToken, {
      expectedFileCount: working.length,
    });

    clearImportedEstimate();
    setUploadStatus(null);
    setCreatedDraftQuote(null);
    setSubmitted({
      ...draft,
      uploadedFilenames: working.map((f) => f.uploadedFilename ?? f.file.name),
      uploadWarnings: [],
    });
    setSelectedFiles([]);
    setActiveFileId(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleApplyPromo = async () => {
    const cleaned = promoInput.trim().toUpperCase();
    if (!cleaned) {
      setPromoError('Enter a discount code.');
      return;
    }
    setPromoChecking(true);
    setPromoError(null);
    try {
      const res = await api.validatePromoCode(cleaned);
      if (res.valid) {
        setAppliedPromo({ code: res.code, summary: res.summary });
        setPromoInput(res.code);
      } else {
        setAppliedPromo(null);
        setPromoError('Invalid or expired discount code.');
      }
    } catch (err) {
      setAppliedPromo(null);
      setPromoError(err instanceof Error ? err.message : 'Invalid or expired discount code.');
    } finally {
      setPromoChecking(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setUploadStatus(null);

    if (turnstileActive && !turnstileToken && !createdDraftQuote) {
      setError('Please complete the spam protection check before submitting.');
      return;
    }

    setSubmitting(true);

    const gramsVal = knownGrams.trim() ? Number(knownGrams) : undefined;
    const totalMins =
      knownHours.trim() || knownMinutes.trim()
        ? Math.max(0, Number(knownHours) || 0) * 60 + Math.max(0, Number(knownMinutes) || 0)
        : undefined;

    try {
      let draft = createdDraftQuote;
      const hasFiles = selectedFiles.length > 0;

      if (!draft) {
        const res = await api.submitQuote({
          customerName,
          customerEmail,
          customerPhone,
          externalModelUrl,
          modelDescription,
          hasPendingFiles: hasFiles,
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
          ...(appliedPromo ? { promoCode: appliedPromo.code } : {}),
          knownGrams: matRows.length === 1 && gramsVal && gramsVal > 0 ? gramsVal : undefined,
          knownPrintMinutes: matRows.length === 1 && totalMins && totalMins > 0 ? totalMins : undefined,
          ...(transferredEstimate
            ? {
                estimateInput: {
                  ...transferredEstimate.calcInput,
                  promoCode: appliedPromo?.code ?? "",
                  isRush,
                },
              }
            : {}),
          ipRightsConfirmed,
          policyAccepted,
          turnstileToken,
        });

        draft = {
          quoteNumber: res.quoteNumber,
          trackingPath: res.trackingPath,
          trackingToken: res.trackingToken,
          estimate: res.estimate,
        };

        if (!hasFiles) {
          clearImportedEstimate();
          setSubmitted({
            ...draft,
            uploadedFilenames: [],
            uploadWarnings: [],
          });
          window.scrollTo({ top: 0, behavior: 'smooth' });
          return;
        }

        setCreatedDraftQuote(draft);
      }

      await uploadAndFinalize(draft, selectedFiles);
    } catch (err) {
      setUploadStatus(null);
      setError(err instanceof Error ? err.message : 'Unable to submit quote request.');
      if (turnstileActive && !createdDraftQuote) {
        setTurnstileResetNonce((n) => n + 1);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetryFailedUploads = async () => {
    if (!createdDraftQuote) return;
    setSubmitting(true);
    setError(null);
    try {
      await uploadAndFinalize(createdDraftQuote, selectedFiles);
    } catch (err) {
      setUploadStatus(null);
      setError(err instanceof Error ? err.message : 'Unable to finalize quote request.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleProceedWithoutFailed = async () => {
    if (!createdDraftQuote) return;
    setSubmitting(true);
    setError(null);
    setUploadStatus('Finalizing quote request without failed file(s)...');
    try {
      await api.finalizeQuoteSubmission(createdDraftQuote.trackingToken, {
        expectedFileCount: selectedFiles.length,
        proceedWithoutMissingFiles: true,
      });
      const uploadedFilenames = selectedFiles
        .filter((f) => f.uploadState === 'uploaded')
        .map((f) => f.uploadedFilename ?? f.file.name);
      const uploadWarnings = selectedFiles
        .filter((f) => f.uploadState !== 'uploaded')
        .map((f) => `${f.file.name}: ${f.uploadError ?? 'Skipped after upload error'}`);
      clearImportedEstimate();
      setUploadStatus(null);
      setSubmitted({
        ...createdDraftQuote,
        uploadedFilenames,
        uploadWarnings,
      });
      setCreatedDraftQuote(null);
      setSelectedFiles([]);
      setActiveFileId(null);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setUploadStatus(null);
      setError(err instanceof Error ? err.message : 'Unable to finalize quote request.');
    } finally {
      setSubmitting(false);
    }
  };

  const failedFiles = selectedFiles.filter((f) => f.uploadState === 'failed');
  const uploadedFilesCount = selectedFiles.filter((f) => f.uploadState === 'uploaded').length;
  const canProceedWithoutFailed =
    uploadedFilesCount > 0 || Boolean(externalModelUrl.trim()) || Boolean(modelDescription.trim());

  const activePreviewFile = selectedFiles.find((f) => f.id === activeFileId) ?? null;
  const activeSwatch = matRows[0]?.productId
    ? catalogue.find((c) => c.id === matRows[0]!.productId)?.swatchHex
    : undefined;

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
          {!submitted.estimate && <p className="small">Price pending review. We’ll check the model and material quantities before sending a quote.</p>}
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

        {submitted.uploadedFilenames.length > 0 && (
          <div className="panel-subtle stack-sm">
            <strong className="small">Uploaded Private Model Files ({submitted.uploadedFilenames.length})</strong>
            <ul style={{ margin: '0 0 0 18px' }}>
              {submitted.uploadedFilenames.map((name, idx) => (
                <li key={idx} className="mono xsmall">{name}</li>
              ))}
            </ul>
          </div>
        )}

        {submitted.uploadWarnings.length > 0 && (
          <div className="callout callout-warn small stack-sm">
            <strong>Some files could not be uploaded:</strong>
            {submitted.uploadWarnings.map((w, i) => (
              <div key={i}>{w}</div>
            ))}
          </div>
        )}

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
          We email status updates when notifications are enabled — please also bookmark your private tracking link above to check progress anytime.
        </p>
      </div>
    );
  }

  return (
    <div className="stack-lg" style={{ maxWidth: '820px', margin: '0 auto' }}>
      <div className="section-header" style={{ marginBottom: 0 }}>
        <h1>Request a Free Quote</h1>
        <p className="muted">
          Upload your ready-to-print 3D model file or paste a link from MakerWorld, Printables, or Thingiverse. We will review the print data, slice it if needed and confirm your price in Canadian dollars.
        </p>
      </div>

      {!configLoading && !isLive && (
        <div className="callout callout-warn row-between small" style={{ gap: '8px', flexWrap: 'wrap' }}>
          <span>Live studio connection unavailable — default rates are shown and direct uploads may be paused.</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              void refreshConfig();
              loadCatalogue();
            }}
            disabled={retrying}
          >
            {retrying ? 'Retrying...' : 'Retry Connection'}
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

      {transferredEstimate && (
        <div id="imported-estimate-card" className="panel-subtle stack-sm">
          <div className="row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
            <div>
              <strong className="small">Original estimate (before any changes to rush or discounts)</strong>
              <div className="xsmall muted">
                {transferredEstimate.calcInput.plates.length} plate(s) ·{' '}
                {transferredEstimate.summary.totalFilamentGrams} g ·{' '}
                {formatDuration(transferredEstimate.summary.totalPrintMinutes)} · Est.{' '}
                <span className="mono">{formatCad(transferredEstimate.summary.grandTotalCents)}</span>{' '}
                (deposit <span className="mono">{formatCad(transferredEstimate.summary.depositCents)}</span>)
              </div>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                clearImportedEstimate();
                setKnownGrams('');
                setKnownHours('');
                setKnownMinutes('');
                setQuantity('1');
              }}
            >
              Clear estimate &amp; edit manually
            </button>
          </div>
          <div className="xsmall muted">
            {transferredEstimate.calcInput.plates.map((p, idx) => (
              <div key={idx}>
                <strong>{p.name || `Plate ${idx + 1}`}</strong> (×{p.copies ?? 1}):{' '}
                {p.filaments
                  .map((f) => `${f.materialCode.replace(/_/g, ' ')}${f.colourName ? ` (${f.colourName})` : ''} ${f.totalGrams ?? 0}g`)
                  .join(', ')}
              </div>
            ))}
          </div>
        </div>
      )}



      <form className="stack-lg" onSubmit={handleSubmit}>
        <div className="panel panel-lg stack">
          <div className="section-step-head">
            <span className="step-badge step-badge-1">1</span>
            <h3>Your 3D Model</h3>
          </div>

          {uploadsEnabled && (
            <div className="stack-sm">
              <label
                htmlFor="quote-file-input"
                className={`dropzone${dragging ? ' dragging' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={handleFileDrop}
              >
                <span className="dropzone-icon">
                  <IconUpload size={22} />
                </span>
                <strong className="small">Upload 3D Model File(s) — Optional</strong>
                <span className="xsmall muted">
                  Drag &amp; drop or tap to choose <code>.stl</code>, <code>.3mf</code>, <code>.obj</code>, or <code>.step</code> (up to {maxFiles} files, {Math.round(maxBytes / (1024 * 1024))} MB each). Kept strictly private.
                </span>
                <input
                  id="quote-file-input"
                  type="file"
                  accept=".stl,.3mf,.obj,.step,.stp"
                  multiple
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      void addIncomingFiles(e.target.files);
                    }
                    e.target.value = '';
                  }}
                />
              </label>

              {fileError && <div className="callout callout-danger small">{fileError}</div>}

              {selectedFiles.length > 0 && (
                <div className="stack-sm">
                  {selectedFiles.map((item) => (
                    <div key={item.id} className="file-item" data-testid={`pending-file-${item.id}`}>
                      <div className="stack-sm" style={{ gap: '2px', minWidth: 0 }}>
                        <span className="mono small" style={{ fontWeight: 600, wordBreak: 'break-all' }}>
                          {item.file.name}
                        </span>
                        <span className="xsmall muted">
                          {formatFileSize(item.file.size)} · {item.fileKind}
                          {item.dimensions
                            ? ` · ${item.dimensions.xMm}×${item.dimensions.yMm}×${item.dimensions.zMm} mm`
                            : ''}
                        </span>
                        {item.uploadState === 'uploaded' && (
                          <span className="badge badge-ok" style={{ alignSelf: 'flex-start' }}>Uploaded</span>
                        )}
                        {item.uploadState === 'uploading' && (
                          <span className="badge badge-accent" style={{ alignSelf: 'flex-start' }}>Uploading...</span>
                        )}
                        {item.uploadState === 'failed' && (
                          <span className="xsmall" style={{ color: 'var(--color-danger-ink)' }}>
                            Upload failed: {item.uploadError || 'Please retry'}
                          </span>
                        )}
                      </div>
                      <div className="row" style={{ gap: '6px' }}>
                        {selectedFiles.length > 1 && (
                          <button
                            type="button"
                            className={`btn btn-sm ${activeFileId === item.id ? 'btn-primary' : 'btn-secondary'}`}
                            onClick={() => setActiveFileId(item.id)}
                          >
                            {activeFileId === item.id ? 'Previewing' : 'Preview 3D'}
                          </button>
                        )}
                        {item.uploadState !== 'uploaded' && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => removeFile(item.id)}
                            disabled={submitting}
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {activePreviewFile && (
                <Suspense fallback={<div className="panel-subtle small muted">Loading 3D model preview...</div>}>
                  <ModelPreview3D
                    file={activePreviewFile.file}
                    filename={activePreviewFile.file.name}
                    swatchHex={activeSwatch}
                    onDimensionsMeasured={(dims) => {
                      setSelectedFiles((prev) =>
                        prev.map((f) => (f.id === activePreviewFile.id ? { ...f, dimensions: dims } : f)),
                      );
                    }}
                    onApplyScaleText={(text) => setDimensionsScale(text)}
                  />
                </Suspense>
              )}
            </div>
          )}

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
              No file or link yet? Leave model notes below. We’ll need the model before confirming your price.
            </span>
          </div>

      <details className="panel-subtle">
        <summary>Need a 3D file? Browse model libraries</summary> We print from existing 3D files and don't offer custom 3D modelling or CAD design — but there are thousands of free ready-to-print models on the libraries below. Download an <code>.stl</code>, <code>.3mf</code>, <code>.obj</code>, or <code>.step</code> file to preview and upload here, or simply paste the model link.
        <div className="repo-links">
          <a href="https://makerworld.com" target="_blank" rel="noopener noreferrer" className="repo-link">
            MakerWorld
            <IconExternal size={12} />
          </a>
          <a href="https://www.printables.com" target="_blank" rel="noopener noreferrer" className="repo-link">
            Printables
            <IconExternal size={12} />
          </a>
          <a href="https://www.thingiverse.com" target="_blank" rel="noopener noreferrer" className="repo-link">
            Thingiverse
            <IconExternal size={12} />
          </a>
        </div>
      </details>
          <div className="field">
            <label htmlFor="quote-desc">Model notes (optional)</label>
            <textarea
              id="quote-desc"
              className="textarea"
              placeholder="E.g., name of the model, which plate/profile you want from a link, or specific parts to include."
              value={modelDescription}
              onChange={(e) => setModelDescription(e.target.value)}
            />
          </div>
        </div>

        <div className="panel panel-lg stack">
          <div className="row-between filament-compare-actions">
            <div className="section-step-head">
              <span className="step-badge step-badge-2">2</span>
              <h3>Material, Colour &amp; Print Options</h3>
            </div>
            <FilamentComparison />
          </div>
          {transferredEstimate ? (
            <p className="small">Copies, materials and weights are set by the imported plates above.
              To change them, <Link to="/estimate">recalculate</Link> or clear the estimate.
            </p>
          ) : (
          <div className="stack">
          {matRows.map((row) => {
            const matchingColours = catalogue.filter((c) => c.materialCode === row.materialCode);
            const selectedProduct = row.productId
              ? matchingColours.find((c) => c.id === row.productId)
              : undefined;
            return (
              <div key={row.id} className="stack-sm" style={{ paddingBottom: '12px', borderBottom: '1px solid var(--color-border)' }}>
                <div className="filament-row quote-material" style={{ borderTop: 'none', paddingTop: 0 }}>
                  <div className="field">
                    <label htmlFor={`q-mat-${row.id}`}>Material</label>
                    <select
                      id={`q-mat-${row.id}`}
                      className="select"
                      value={row.materialCode}
                      onChange={(e) =>
                        updateRow(row.id, { materialCode: e.target.value, colourName: '', productId: undefined })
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
                    <label htmlFor={`q-col-${row.id}`}>Find a colour or enter a preference</label>
                    <input
                      id={`q-col-${row.id}`}
                      className="input"
                      type="text"
                      placeholder="Name, colour code or custom request"
                      value={row.colourName}
                      onChange={(e) => updateRow(row.id, { colourName: e.target.value, productId: undefined })}
                    />
                  </div>

                  <div className="field">

                    {matRows.length > 1 ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => removeRow(row.id)}
                      >
                        Remove
                      </button>
                    ) : (
                      null
                    )}
                  </div>
                </div>

                {selectedProduct && (
                  <div className="row xsmall" style={{ gap: '8px' }}>
                    <ColourSwatch hex={selectedProduct.swatchHex} hexes={selectedProduct.swatchHexes} size={22} />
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

                {(() => {
                  const query = row.productId || row.colourName === 'Not sure — please recommend'
                    ? '' : row.colourName.trim().toLowerCase();
                  const matches = matchingColours.filter(c => query
                    ? [c.manufacturer, c.productName, c.colourName, c.colourCode].join(' ').toLowerCase().includes(query)
                    : c.availabilityStatus !== 'special_order');
                  const swatches = matches.slice(0, 12);
                  return (
                    <div className="stack-sm" style={{ gap: '6px' }}>
                      <span className="xsmall muted" style={{ fontWeight: 600 }}>
                         {query
                          ? matches.length > 0 ? `Choose a match (${swatches.length} of ${matches.length}) or keep your entry` : 'Custom colour · availability confirmed during review'
                          : 'Available colours · search to include special orders'}
                      </span>
                      <div className="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
                        {swatches.map((sw) => {
                          const isSelected = row.productId === sw.id;
                          return (
                            <button
                              key={sw.id}
                              type="button"
                              className={`chip${isSelected ? ' active' : ''}`}
                              style={{ gap: '6px', padding: '4px 10px' }}
                              onClick={() =>
                                updateRow(row.id, {
                                  productId: sw.id,
                                  colourName: `${sw.manufacturer} ${sw.colourName}`,
                                })
                              }
                            >
                              <ColourSwatch hex={sw.swatchHex} hexes={sw.swatchHexes} size={14} />
                              <span>{sw.colourName}{sw.colourCode ? ' · ' + sw.colourCode : ''} · {AVAILABILITY_LABELS[sw.availabilityStatus]}</span>
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          className={`chip${!row.productId && row.colourName === 'Not sure — please recommend' ? ' active' : ''}`}
                          onClick={() =>
                            updateRow(row.id, {
                              productId: undefined,
                              colourName: 'Not sure — please recommend',
                            })
                          }
                        >
                          Not sure — recommend
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </div>
            );
          })}
          <div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={addMaterialRow}>
              + Add Another Colour / Material
            </button>
          </div>

          </div>
          )}
          <div className="grid-2">
            {!transferredEstimate && <div className="field">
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
            </div>}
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

          {!transferredEstimate && matRows.length > 1 && (
            <p className="callout callout-info">Price pending review. For an instant estimate, enter the grams for each colour in the <Link to="/estimate">calculator</Link>.</p>
          )}
          <label className="checkbox-row">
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

          <details
            id="quote-optional-details"
            className="panel-subtle stack-sm"
            open={optionalOpen}
            onToggle={(e) => setOptionalOpen(e.currentTarget.open)}
          >
            <summary className="small" style={{ fontWeight: 600, cursor: 'pointer' }}>
              Optional project details &amp; known slicer stats
            </summary>
            <div className="stack" style={{ marginTop: '12px' }}>
              <div className="grid-2">
                <div className="field">
                  <label htmlFor="quote-dims">Size / Scale (optional)</label>
                  <input
                    id="quote-dims"
                    className="input"
                    type="text"
                    placeholder="e.g. 100% or 120mm"
                    value={dimensionsScale}
                    onChange={(e) => setDimensionsScale(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="quote-use">Intended Use (optional)</label>
                  <input
                    id="quote-use"
                    className="input"
                    type="text"
                    placeholder="e.g. Indoor shelf hook, outdoor mount"
                    value={intendedUse}
                    onChange={(e) => setIntendedUse(e.target.value)}
                  />
                </div>
              </div>

              {!transferredEstimate && matRows.length === 1 && <div className="stack-sm">
                <div className="xsmall muted" style={{ fontWeight: 600 }}>
                  Slicer values per copy, including supports and waste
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
                      placeholder="Optional (g)"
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
                      placeholder="0"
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
                      placeholder="0"
                      value={knownMinutes}
                      onChange={(e) => setKnownMinutes(e.target.value)}
                    />
                  </div>
                </div>
              </div>}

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
            </div>
          </details>
        </div>

        <div className="panel panel-lg stack">
          <div className="section-step-head">
            <span className="step-badge step-badge-3">3</span>
            <h3>Contact Details &amp; Confirmation</h3>
          </div>
          <p className="xsmall muted">
            Local pickup in Courtenay, BC only (no shipping). Your exact pickup address is shared once your print passes quality inspection.
          </p>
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

          <div className="panel-subtle stack-sm" style={{ maxWidth: '460px' }}>
            <label htmlFor="quote-promo-code" className="small" style={{ fontWeight: 700 }}>
              Apply Discount Code (optional)
            </label>
            {appliedPromo ? (
              <div className="row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
                <span className="small">
                  <span className="badge badge-ok mono">{appliedPromo.code}</span>{' '}
                  <span className="muted">{appliedPromo.summary}</span>
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setAppliedPromo(null);
                    setPromoInput('');
                    setPromoError(null);
                  }}
                >
                  Remove
                </button>
              </div>
            ) : (
              <div className="row" style={{ gap: '8px' }}>
                <input
                  id="quote-promo-code"
                  className="input mono"
                  type="text"
                  placeholder="Enter discount code"
                  value={promoInput}
                  onChange={(e) => {
                    setPromoInput(e.target.value.toUpperCase());
                    if (promoError) setPromoError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleApplyPromo();
                    }
                  }}
                />
                <button
                  id="quote-promo-apply-btn"
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void handleApplyPromo()}
                  disabled={promoChecking}
                >
                  {promoChecking ? 'Checking...' : 'Apply'}
                </button>
              </div>
            )}
            {promoError && <p className="xsmall" style={{ color: 'var(--danger)', margin: 0 }}>{promoError}</p>}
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

            <p className="xsmall muted" style={{ margin: '4px 0 0', lineHeight: 1.45 }}>
              {config.business.businessName} operates solely as a local 3D printing service for customer-supplied files and links. Customers are responsible for ensuring any submitted model or third-party link complies with applicable licence, copyright, and trademark terms, and we reserve the right to decline any request at our discretion.
            </p>
          </div>

          <TurnstileWidget
            enabled={config.features.turnstileEnabled}
            siteKey={config.features.turnstileSiteKey}
            onTokenChange={setTurnstileToken}
            resetNonce={turnstileResetNonce}
          />

          {uploadStatus && <div className="callout callout-info small">{uploadStatus}</div>}
          {error && <div className="callout callout-danger small">{error}</div>}

          {createdDraftQuote && failedFiles.length > 0 && (
            <div id="upload-failure-recovery" className="callout callout-warn stack-sm">
              <div className="small">
                <strong>
                  Draft quote <span className="mono">{createdDraftQuote.quoteNumber}</span> saved — {failedFiles.length} file(s) did not finish uploading:
                </strong>
              </div>
              <ul className="xsmall" style={{ margin: '0 0 0 18px' }}>
                {failedFiles.map((f) => (
                  <li key={f.id}>
                    <span className="mono">{f.file.name}</span>: {f.uploadError || 'Upload failed'}
                  </li>
                ))}
              </ul>
              <div className="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
                <button
                  id="retry-failed-uploads-btn"
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void handleRetryFailedUploads()}
                  disabled={submitting}
                >
                  {submitting ? 'Retrying...' : 'Retry Failed Uploads'}
                </button>
                {canProceedWithoutFailed && (
                  <button
                    id="proceed-without-failed-btn"
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void handleProceedWithoutFailed()}
                    disabled={submitting}
                  >
                    Submit Without Failed File(s)
                  </button>
                )}
              </div>
            </div>
          )}

          <div>
            <button
              id="quote-submit-btn"
              type="submit"
              className="btn btn-primary"
              disabled={submitting}
            >
              {uploadStatus ||
                (submitting
                  ? 'Submitting Request...'
                  : createdDraftQuote && failedFiles.length > 0
                    ? 'Retry Upload & Finish Request'
                    : 'Submit Free Quote Request')}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
