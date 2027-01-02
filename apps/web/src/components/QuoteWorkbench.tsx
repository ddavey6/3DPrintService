import { useEffect, useState, type ClipboardEvent, type DragEvent } from 'react';
import {
  formatCad,
  formatDuration,
  mapParsedFilamentsToCustomerRequest,
  parseSlicerFile,
  type EstimatedJobProfitabilityResult,
  type QuoteCalculationInput,
  type QuoteCalculationResult,
  type SpecialOrderItem,
  type SpecialOrderMode,
} from '@cv3dp/core';
import {
  api,
  type AdminCatalogueProduct,
  type AdminPrinterInfo,
  type AdminPromoCodeItem,
  type AdminQuoteDetail,
  type InventoryCheckLine,
  type PrinterCompatibilityResult,
} from '../api/client.ts';
import { formatCustomerFilamentBreakdownText } from '../utils/filamentBreakdownText.ts';
import { runScreenshotOcr } from '../utils/screenshot-ocr.ts';

interface EditableFilamentRow {
  key: number;
  materialCode: string;
  colourName: string;
  productId: string;
  totalGrams: string;
  modelGrams: string;
  supportGrams: string;
  flushedGrams: string;
  primeTowerGrams: string;
  brimGrams: string;
  showBreakdown: boolean;
}

interface EditablePlateRow {
  key: number;
  name: string;
  copies: string;
  quantitiesAlreadyMultiplied: boolean;
  hours: string;
  minutes: string;
  filaments: EditableFilamentRow[];
}

function stockKey(line: InventoryCheckLine) {
  return line.matchedProductId ? 'pid:' + line.matchedProductId
    : line.materialCode + ':' + (line.colourName ?? '').trim().toLowerCase();
}

interface EditableSpecialOrderRow {
  stockKey?: string;
  key: number;
  label: string;
  mode: SpecialOrderMode;
  spoolWeightGrams: string;
  spoolRetailCostDollars: string;
  consumedGrams: string;
  spoolsRequired: string;
  supplierShippingDollars: string;
  supplierTaxDollars: string;
  customSurchargeDollars: string;
}

interface QuoteWorkbenchProps {
  detail: AdminQuoteDetail;
  catalogueProducts: AdminCatalogueProduct[];
  printers: AdminPrinterInfo[];
  onUpdated: () => Promise<void>;
}

function buildInitialState(detail: AdminQuoteDetail): {
  plates: EditablePlateRow[];
  finishingHours: string;
  isRush: boolean;
  discountPercent: string;
  discountFixedDollars: string;
  manualAdjustmentDollars: string;
  manualAdjustmentReason: string;
  specialOrders: EditableSpecialOrderRow[];
  assignedPrinterId: string;
} {
  const existing = detail.quote.reviewedInput;
  if (existing?.input?.plates?.length) {
    let flatIdx = 0;
    const pidList = existing.filamentProductIds ?? [];
    let keySeq = 1;
    const plates: EditablePlateRow[] = existing.input.plates.map((p, idx) => {
      const totalMin = Math.round(p.printTimeMinutes || 0);
      return {
        key: keySeq++,
        name: p.name || `Plate ${idx + 1}`,
        copies: String(p.copies ?? 1),
        quantitiesAlreadyMultiplied: Boolean(p.quantitiesAlreadyMultiplied),
        hours: String(Math.floor(totalMin / 60)),
        minutes: String(totalMin % 60),
        filaments: p.filaments.map((f) => {
          const pid = pidList[flatIdx];
          flatIdx += 1;
          return {
            key: keySeq++,
            materialCode: f.materialCode,
            colourName: f.colourName ?? '',
            productId: pid ? String(pid) : '',
            totalGrams: f.totalGrams !== undefined ? String(f.totalGrams) : '',
            modelGrams: f.breakdown?.modelGrams ? String(f.breakdown.modelGrams) : '',
            supportGrams: f.breakdown?.supportGrams ? String(f.breakdown.supportGrams) : '',
            flushedGrams: f.breakdown?.flushedGrams ? String(f.breakdown.flushedGrams) : '',
            primeTowerGrams: f.breakdown?.primeTowerGrams ? String(f.breakdown.primeTowerGrams) : '',
            brimGrams: f.breakdown?.brimGrams ? String(f.breakdown.brimGrams) : '',
            showBreakdown: false,
          };
        }),
      };
    });

    const specialOrders: EditableSpecialOrderRow[] = (existing.input.specialOrders ?? []).map(
      (so, idx) => ({
        key: 500 + idx,
        stockKey: so.stockKey,
        label: so.label ?? 'Special-Order Filament',
        mode: so.mode,
        spoolWeightGrams: String(so.spoolWeightGrams ?? 1000),
        spoolRetailCostDollars: ((so.spoolRetailCostCents ?? 0) / 100).toFixed(2),
        consumedGrams: String(so.consumedGrams ?? 0),
        spoolsRequired: String(so.spoolsRequired ?? 1),
        supplierShippingDollars: ((so.supplierShippingCents ?? 0) / 100).toFixed(2),
        supplierTaxDollars: ((so.supplierTaxCents ?? 0) / 100).toFixed(2),
        customSurchargeDollars:
          so.customSurchargeCents !== undefined ? (so.customSurchargeCents / 100).toFixed(2) : '',
      }),
    );

    return {
      plates,
      finishingHours: existing.input.finishingHours ? String(existing.input.finishingHours) : '0',
      isRush: Boolean(existing.input.isRush),
      discountPercent: existing.input.discountPercent ? String(existing.input.discountPercent) : '0',
      discountFixedDollars: existing.input.discountFixedCents
        ? (existing.input.discountFixedCents / 100).toFixed(2)
        : '0',
      manualAdjustmentDollars: existing.input.manualAdjustmentCents
        ? (existing.input.manualAdjustmentCents / 100).toFixed(2)
        : '0',
      manualAdjustmentReason: existing.input.manualAdjustmentReason ?? '',
      specialOrders,
      assignedPrinterId: detail.quote.assignedPrinterId
        ? String(detail.quote.assignedPrinterId)
        : '',
    };
  }

  const totalMin = detail.quote.knownPrintMinutes ?? 0;
  const primaryMats =
    detail.quote.materials.length > 0
      ? detail.quote.materials
      : [{ materialCode: 'PLA_BASIC', colourName: '' }];

  return {
    plates: [
      {
        key: 1,
        name: 'Plate 1',
        copies: String(detail.quote.quantity || 1),
        quantitiesAlreadyMultiplied: false,
        hours: totalMin > 0 ? String(Math.floor(totalMin / 60)) : '',
        minutes: totalMin > 0 ? String(totalMin % 60) : '',
        filaments: primaryMats.map((m, idx) => ({
          key: 10 + idx,
          materialCode: m.materialCode,
          colourName: m.colourName ?? '',
          productId: m.productId ? String(m.productId) : '',
          totalGrams: idx === 0 && detail.quote.knownGrams ? String(detail.quote.knownGrams) : '',
          modelGrams: '',
          supportGrams: '',
          flushedGrams: '',
          primeTowerGrams: '',
          brimGrams: '',
          showBreakdown: false,
        })),
      },
    ],
    finishingHours: '0',
    isRush: detail.quote.isRush,
    discountPercent: '0',
    discountFixedDollars: '0',
    manualAdjustmentDollars: '0',
    manualAdjustmentReason: '',
    specialOrders: [],
    assignedPrinterId: detail.quote.assignedPrinterId ? String(detail.quote.assignedPrinterId) : '',
  };
}

function dollarsToCents(val: string): number {
  const n = Number(val.trim());
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * 100);
}

function signedDollarsToCents(val: string): number {
  const n = Number(val.trim());
  if (!Number.isFinite(n) || n === 0) return 0;
  return Math.round(n * 100);
}

export function QuoteWorkbench({
  detail,
  catalogueProducts,
  printers,
  onUpdated,
}: QuoteWorkbenchProps) {
  const materials = detail.quote.pricingSnapshot.materials;
  const [nextKey, setNextKey] = useState(1000);
  const [plates, setPlates] = useState<EditablePlateRow[]>(() => buildInitialState(detail).plates);
  const [finishingHours, setFinishingHours] = useState(() => buildInitialState(detail).finishingHours);
  const [isRush, setIsRush] = useState(() => buildInitialState(detail).isRush);
  const [discountPercent, setDiscountPercent] = useState(() => buildInitialState(detail).discountPercent);
  const [discountFixedDollars, setDiscountFixedDollars] = useState(
    () => buildInitialState(detail).discountFixedDollars,
  );
  const [manualAdjustmentDollars, setManualAdjustmentDollars] = useState(
    () => buildInitialState(detail).manualAdjustmentDollars,
  );
  const [manualAdjustmentReason, setManualAdjustmentReason] = useState(
    () => buildInitialState(detail).manualAdjustmentReason,
  );
  const [specialOrders, setSpecialOrders] = useState<EditableSpecialOrderRow[]>(
    () => buildInitialState(detail).specialOrders,
  );
  const [assignedPrinterId, setAssignedPrinterId] = useState(
    () => buildInitialState(detail).assignedPrinterId,
  );
  const [selectedPromoCode, setSelectedPromoCode] = useState(detail.quote.promoCode ?? '');
  const [availablePromos, setAvailablePromos] = useState<AdminPromoCodeItem[]>([]);

  useEffect(() => {
    api
      .listPromoCodes()
      .then((res) => setAvailablePromos(res.items))
      .catch(() => {
        // Non-blocking: admin can still use saved promo or custom % / $ discounts
      });
  }, []);

  // Import state
  const [slicerNotice, setSlicerNotice] = useState<{
    tone: 'ok' | 'warn' | 'danger';
    message: string;
    warnings?: string[];
  } | null>(null);
  const [pendingImportMeta, setPendingImportMeta] = useState<{
    sourceType: 'sliced_3mf' | 'unsliced_3mf' | 'gcode' | 'screenshot_ocr' | 'manual';
    filename?: string;
    confidence?: number | null;
    extractedSummary?: Record<string, unknown>;
    warnings?: string[];
  } | null>(null);

  // OCR state
  const [invertMode, setInvertMode] = useState<'auto' | 'invert' | 'keep'>('auto');
  const [ocrProgress, setOcrProgress] = useState<{ label: string; value: number } | null>(null);
  const [ocrPreviewUrl, setOcrPreviewUrl] = useState<string | null>(null);
  const [ocrConfidence, setOcrConfidence] = useState<number | null>(null);
  const [ocrRawText, setOcrRawText] = useState<string | null>(null);
  const [ocrWarnings, setOcrWarnings] = useState<string[]>([]);

  // Calculation & approval state
  const [calcResult, setCalcResult] = useState<QuoteCalculationResult | null>(
    detail.quote.approvedQuote ?? detail.quote.estimate,
  );
  const [estimatedProfitability, setEstimatedProfitability] =
    useState<EstimatedJobProfitabilityResult | null>(detail.estimatedProfitability ?? null);
  const [importReview, setImportReview] = useState<{
    sourceLabel: string;
    mappings: Array<{
      plateName: string;
      parsedSummary: string;
      customerSummary: string;
      mappedLabel: string;
      matchReason: string;
    }>;
  } | null>(null);
  const [importConfirmed, setImportConfirmed] = useState(false);
  const [inventoryChecks, setInventoryChecks] = useState<InventoryCheckLine[]>([]);
  const [printerCompat, setPrinterCompat] = useState<PrinterCompatibilityResult[]>([]);
  const [recalculating, setRecalculating] = useState(false);
  const [approving, setApproving] = useState(false);
  const [expiryDays, setExpiryDays] = useState('14');
  const [publicNote, setPublicNote] = useState(detail.quote.approvedQuote?.publicNote ?? '');
  const [showFilamentBreakdown, setShowFilamentBreakdown] = useState(
    Boolean(detail.quote.approvedQuote?.showFilamentBreakdown),
  );
  const [togglingBreakdown, setTogglingBreakdown] = useState(false);
  const [copiedBreakdown, setCopiedBreakdown] = useState(false);
  const [allowOverride, setAllowOverride] = useState(false);
  const [wbError, setWbError] = useState<string | null>(null);
  const [wbMessage, setWbMessage] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  // AdminQuotesPage remounts the workbench when switching quotes.
  const signature = JSON.stringify([plates, specialOrders, finishingHours, isRush,
    discountPercent, discountFixedDollars, manualAdjustmentDollars, manualAdjustmentReason,
    assignedPrinterId, selectedPromoCode]);
  const [pricedSignature, setPricedSignature] = useState(signature);
  const [verifiedSignature, setVerifiedSignature] = useState<string | null>(null);
  useEffect(() => { setVerifiedSignature(null); }, [signature]);
  const editable = ['quote_requested', 'awaiting_review', 'awaiting_slicing', 'quote_prepared',
    'quote_sent', 'awaiting_customer_acceptance'].includes(detail.quote.status);
  const preview = ['quote_sent', 'awaiting_customer_acceptance'].includes(detail.quote.status);

  const allocKey = () => {
    const k = nextKey;
    setNextKey((n) => n + 1);
    return k;
  };

  const confirmReplacement = (grams: number, minutes: number, count: number) => {
    const previous = buildCalculationPayload().input.plates;
    const oldWeight = previous.reduce((n, p) => n + p.filaments.reduce((sum, f) => sum + (f.totalGrams ?? 0), 0), 0);
    const oldTime = previous.reduce((n, p) => n + p.printTimeMinutes, 0);
    if (!oldWeight && !oldTime) return true;
    if (Math.abs(grams - oldWeight) < 0.005 && oldTime === minutes && previous.length === count) return true;
    return window.confirm(`Replace the current slicing data?\nCurrent: ${oldWeight.toFixed(2)} g, ${oldTime} min (${previous.length} rows)\nNew: ${grams.toFixed(2)} g, ${minutes} min (${count} rows)\nThese values replace the current plates. They will not be added together.`);
  };

  const handleSlicerFile = async (files: File[]) => {
    const file = files[0]!;

    setWbError(null);
    setSlicerNotice(null);
    try {
      if (files.length > 50 || (files.length > 1 && files.some(f => !/\.gcode$/i.test(f.name)))) {
        throw new Error('Select one sliced project or up to 50 separate G-code files.');
      }
      const parts = [];
      for (const f of files) parts.push(parseSlicerFile(f.name, new Uint8Array(await f.arrayBuffer())));
      const parsed = parts[0]!;
      const sourceName = files.length > 1 ? `${files.length} G-code files` : file.name;
      if (files.length > 1) {
        if (parts.some(part => !part.hasSlicingStats)) throw new Error('One or more plates could not be read. No plates were replaced.');
        parsed.plates = parts.map((part, i) => ({ ...part.plates[0]!, name: `Plate ${i + 1}` }));
        parsed.plateDetails = parts.map(part => part.plateDetails[0]!);
        parsed.warnings = parts.flatMap((part,i) => part.warnings.map(w => `Plate ${i+1}: ${w}`));
        parsed.message = `Imported ${files.length} plates. Check the combined totals below.`;
      }

      if (parsed.hasSlicingStats && parsed.plates.length > 0) {
        const grams = parsed.plates.flatMap(p => p.filaments).reduce((n, f) => n + (f.totalGrams ?? 0), 0);
        const minutes = parsed.plates.reduce((n,p) => n + p.printTimeMinutes, 0);
        if (!confirmReplacement(grams, minutes, parsed.plates.length)) return;
        setCalcResult(null);
        setOcrWarnings([]);
        setOcrRawText(null);
        setOcrPreviewUrl(null);
        let seq = nextKey;
        const swatches = catalogueProducts.map((cp) => ({
          id: cp.id,
          manufacturer: cp.manufacturer,
          materialCode: cp.materialCode,
          colourName: cp.colourName,
          swatchHex: cp.swatchHex,
          swatchHexes: cp.swatchHexes,
        }));
        const reviewMappings: Array<{
          plateName: string;
          parsedSummary: string;
          customerSummary: string;
          mappedLabel: string;
          matchReason: string;
        }> = [];
        const mappedPlates: EditablePlateRow[] = parsed.plates.map((p, idx) => {
          const mins = Math.round(p.printTimeMinutes);
          const plateName = p.name || `Plate ${idx + 1}`;
          const detailFils = parsed.plateDetails[idx]?.filaments ?? [];
          const matches = mapParsedFilamentsToCustomerRequest(
            p.filaments.map((f, fIdx) => ({
              materialCode: f.materialCode,
              colourHex: detailFils[fIdx]?.colourHex,
              colourName: f.colourName,
            })),
            detail.quote.materials,
            swatches,
          );
          return {
            key: seq++,
            name: plateName,
            copies: '1',
            quantitiesAlreadyMultiplied: true,
            hours: String(Math.floor(mins / 60)),
            minutes: String(mins % 60),
            filaments: p.filaments.map((f, fIdx) => {
              const matched = matches[fIdx]!;
              const custReq =
                matched.customerIndex !== null
                  ? detail.quote.materials[matched.customerIndex]
                  : null;
              reviewMappings.push({
                plateName,
                parsedSummary: `${f.materialCode.replace(/_/g, ' ')}${f.colourName ? ` (${f.colourName})` : ''} · ${f.totalGrams ?? 0} g`,
                customerSummary: custReq
                  ? `${custReq.materialCode.replace(/_/g, ' ')}${custReq.colourName ? ` (${custReq.colourName})` : ''}`
                  : 'No matching customer row',
                mappedLabel: matched.productId
                  ? `Linked product #${matched.productId}`
                  : matched.colourName || matched.materialCode,
                matchReason: matched.matchReason,
              });
              return {
                key: seq++,
                materialCode: matched.materialCode,
                colourName: matched.colourName,
                productId: matched.productId ? String(matched.productId) : '',
                totalGrams: f.totalGrams !== undefined ? String(f.totalGrams) : '',
                modelGrams: '',
                supportGrams: '',
                flushedGrams: '',
                primeTowerGrams: '',
                brimGrams: '',
                showBreakdown: false,
              };
            }),
          };
        });
        setNextKey(seq);
        setPlates(mappedPlates);
        setImportReview({
          sourceLabel: sourceName,
          mappings: reviewMappings,
        });
        setImportConfirmed(false);
        setPendingImportMeta({
          sourceType: parsed.fileFormat === 'gcode' ? 'gcode' : 'sliced_3mf',
          filename: sourceName.slice(0, 200),
          extractedSummary: {
            plateCount: parsed.plates.length, totalGrams: grams, totalPrintMinutes: minutes,
            printerModel: parsed.metadata.printerModel,
            printSettingsId: parsed.metadata.printSettingsId,
          },
          warnings: parsed.warnings.slice(0, 30),
        });
        setSlicerNotice({
          tone: parsed.warnings.length > 0 ? 'warn' : 'ok',
          message: parsed.message,
          warnings: parsed.warnings.slice(0, 30),
        });
      } else {
        setPendingImportMeta({
          sourceType: parsed.fileFormat === 'bambu_unsliced_3mf' ? 'unsliced_3mf' : 'manual',
          filename: sourceName.slice(0, 200),
          extractedSummary: {
            printerModel: parsed.metadata.printerModel,
            printSettingsId: parsed.metadata.printSettingsId,
            faceCount: parsed.metadata.faceCount,
          },
          warnings: parsed.warnings.slice(0, 30),
        });
        setSlicerNotice({
          tone: 'warn',
          message: parsed.message,
          warnings: parsed.warnings.slice(0, 30),
        });
      }
    } catch (err) {
      setSlicerNotice({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'Unable to parse slicer file.',
      });
    }
  };

  const handleOcrBlob = async (blob: Blob, labelName = 'screenshot.png') => {
    setWbError(null);
    setOcrWarnings([]);
    setOcrProgress({ label: 'Starting OCR...', value: 0.05 });
    try {
      const { parsed, preprocessed } = await runScreenshotOcr(blob, {
        invertMode: invertMode === 'auto' ? 'auto' : invertMode === 'invert',
        onProgress: (label, value) => setOcrProgress({ label, value }),
      });
      setOcrPreviewUrl(preprocessed.previewDataUrl);
      setOcrConfidence(parsed.confidence);
      setOcrRawText(parsed.rawText);
      setOcrWarnings(parsed.warnings);

      if (!parsed.plates.length || !parsed.totalGrams || !parsed.totalPrintMinutes ||
          (detail.quote.materials.length > 1 && !parsed.detectedMaterials.length) ||
          (parsed.plates.length > 1 && detail.quote.materials.length > 1)) {
        setWbError('Cannot verify the screenshot totals or material split. Current plates unchanged. Enter values manually or import all sliced files.');
        return;
      }
      if (!confirmReplacement(parsed.totalGrams, parsed.totalPrintMinutes, parsed.plates.length)) return;
      setCalcResult(null);
      setSlicerNotice({ tone: 'warn', message: `Screenshot: ${parsed.totalGrams.toFixed(2)} g · ${formatDuration(parsed.totalPrintMinutes)}. Verify all rows before recalculating.` });
      if (parsed.plates.length > 0) {
        let seq = nextKey;
        const swatches = catalogueProducts.map((cp) => ({
          id: cp.id,
          manufacturer: cp.manufacturer,
          materialCode: cp.materialCode,
          colourName: cp.colourName,
          swatchHex: cp.swatchHex,
          swatchHexes: cp.swatchHexes,
        }));
        const reviewMappings: Array<{
          plateName: string;
          parsedSummary: string;
          customerSummary: string;
          mappedLabel: string;
          matchReason: string;
        }> = [];
        const mapped: EditablePlateRow[] = parsed.plates.map((p, idx) => {
          const mins = Math.round(p.printTimeMinutes);
          const plateName = p.name || `Plate ${idx + 1}`;
          const matches = mapParsedFilamentsToCustomerRequest(
            p.filaments.map((f) => ({
              materialCode: f.materialCode,
              colourName: f.colourName,
            })),
            detail.quote.materials,
            swatches,
            { isGenericFallback: true },
          );
          return {
            key: seq++,
            name: plateName,
            copies: '1',
            quantitiesAlreadyMultiplied: true,
            hours: mins > 0 ? String(Math.floor(mins / 60)) : '',
            minutes: mins > 0 ? String(mins % 60) : '',
            filaments: p.filaments.map((f, fIdx) => {
              const matched = matches[fIdx]!;
              const custReq =
                matched.customerIndex !== null
                  ? detail.quote.materials[matched.customerIndex]
                  : null;
              reviewMappings.push({
                plateName,
                parsedSummary: `OCR ${f.materialCode.replace(/_/g, ' ')} · ${f.totalGrams ?? 0} g`,
                customerSummary: custReq
                  ? `${custReq.materialCode.replace(/_/g, ' ')}${custReq.colourName ? ` (${custReq.colourName})` : ''}`
                  : 'No matching customer row',
                mappedLabel: matched.productId
                  ? `Linked product #${matched.productId}`
                  : matched.colourName || matched.materialCode,
                matchReason: matched.matchReason,
              });
              return {
                key: seq++,
                materialCode: matched.materialCode,
                colourName: matched.colourName,
                productId: matched.productId ? String(matched.productId) : '',
                totalGrams: f.totalGrams !== undefined ? String(f.totalGrams) : '',
                modelGrams: f.breakdown?.modelGrams ? String(f.breakdown?.modelGrams) : '',
                supportGrams: f.breakdown?.supportGrams ? String(f.breakdown?.supportGrams) : '',
                flushedGrams: f.breakdown?.flushedGrams ? String(f.breakdown?.flushedGrams) : '',
                primeTowerGrams: f.breakdown?.primeTowerGrams ? String(f.breakdown?.primeTowerGrams) : '',
                brimGrams: f.breakdown?.brimGrams ? String(f.breakdown?.brimGrams) : '',
                showBreakdown: false,
              };
            }),
          };
        });
        setNextKey(seq);
        setPlates(mapped);
        setImportReview({
          sourceLabel: `OCR: ${labelName}`,
          mappings: reviewMappings,
        });
        setImportConfirmed(false);
      }

      setPendingImportMeta({
        sourceType: 'screenshot_ocr',
        filename: labelName,
        confidence: parsed.confidence,
        extractedSummary: {
          totalGrams: parsed.totalGrams,
          totalPrintMinutes: parsed.totalPrintMinutes,
          detectedDarkMode: preprocessed.detectedDarkMode,
          inverted: preprocessed.inverted,
        },
        warnings: parsed.warnings.slice(0, 30),
      });
    } catch (err) {
      setWbError(err instanceof Error ? err.message : 'Screenshot OCR failed.');
    } finally {
      setOcrProgress(null);
    }
  };

  const handleOcrPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const imgItem = items.find((it) => it.type.startsWith('image/'));
    if (imgItem) {
      const file = imgItem.getAsFile();
      if (file) {
        e.preventDefault();
        void handleOcrBlob(file, file.name || 'pasted-screenshot.png');
      }
    }
  };

  const handleOcrDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith('image/')) {
      void handleOcrBlob(file, file.name);
    }
  };

  const buildCalculationPayload = (): {
    input: QuoteCalculationInput;
    filamentProductIds: Array<number | null>;
  } => {
    const filamentProductIds: Array<number | null> = [];
    const mappedPlates = plates.map((p) => ({
      name: p.name.trim() || 'Plate',
      copies: Math.max(1, Math.floor(Number(p.copies) || 1)),
      quantitiesAlreadyMultiplied: p.quantitiesAlreadyMultiplied,
      printTimeMinutes:
        Math.max(0, Number(p.hours) || 0) * 60 + Math.max(0, Number(p.minutes) || 0),
      filaments: p.filaments.map((f) => {
        const pidNum = f.productId ? Number(f.productId) : null;
        filamentProductIds.push(pidNum);
        const total = f.totalGrams.trim() ? Number(f.totalGrams) : undefined;
        const hasBreakdown =
          f.modelGrams || f.supportGrams || f.flushedGrams || f.primeTowerGrams || f.brimGrams;
        return {
          materialCode: f.materialCode,
          colourName: f.colourName.trim() || undefined,
          ...(pidNum ? { productId: pidNum } : {}),
          ...(total !== undefined && Number.isFinite(total) ? { totalGrams: total } : {}),
          ...(hasBreakdown
            ? {
                breakdown: {
                  modelGrams: Number(f.modelGrams) || 0,
                  supportGrams: Number(f.supportGrams) || 0,
                  supportInterfaceGrams: 0,
                  flushedGrams: Number(f.flushedGrams) || 0,
                  primeTowerGrams: Number(f.primeTowerGrams) || 0,
                  brimGrams: Number(f.brimGrams) || 0,
                  otherGrams: 0,
                },
              }
            : {}),
        };
      }),
    }));

    const mappedSpecialOrders: SpecialOrderItem[] = specialOrders.map((so) => ({
      stockKey: so.stockKey,
      label: so.label.trim() || 'Special-Order Filament',
      mode: so.mode,
      spoolWeightGrams: Math.max(1, Number(so.spoolWeightGrams) || 1000),
      spoolRetailCostCents: dollarsToCents(so.spoolRetailCostDollars),
      consumedGrams: Math.max(0, Number(so.consumedGrams) || 0),
      spoolsRequired: Math.max(1, Math.floor(Number(so.spoolsRequired) || 1)),
      supplierShippingCents: dollarsToCents(so.supplierShippingDollars),
      supplierTaxCents: dollarsToCents(so.supplierTaxDollars),
      ...(so.customSurchargeDollars.trim()
        ? { customSurchargeCents: dollarsToCents(so.customSurchargeDollars) }
        : {}),
    }));

    return {
      input: {
        plates: mappedPlates,
        cadDesignHours: 0,
        finishingHours: Math.max(0, Number(finishingHours) || 0),
        isRush,
        specialOrders: mappedSpecialOrders,
        discountPercent: Math.min(100, Math.max(0, Number(discountPercent) || 0)),
        discountFixedCents: dollarsToCents(discountFixedDollars),
        manualAdjustmentCents: signedDollarsToCents(manualAdjustmentDollars),
        manualAdjustmentReason: manualAdjustmentReason.trim(),
        stockStatus: mappedSpecialOrders.length > 0 ? 'special_order' : 'in_stock',
        classification: 'reviewed_quote',
      },
      filamentProductIds,
    };
  };

  const handleRecalculate = async () => {
    setRecalculating(true);
    setWbError(null);
    setWbMessage(null);
    try {
      const { input, filamentProductIds } = buildCalculationPayload();
      const res = await api.recalculateQuote(detail.quote.id, {
        input,
        assignedPrinterId: assignedPrinterId ? Number(assignedPrinterId) : null,
        saveAsPrepared: true,
        filamentProductIds,
        promoCode: selectedPromoCode,
        ...(pendingImportMeta ? { slicerImport: pendingImportMeta } : {}),
      });
      setCalcResult(res.result);
      setPricedSignature(signature);
      setInventoryChecks(res.inventoryChecks);
      setPrinterCompat(res.printerCompatibility);
      if (res.estimatedProfitability !== undefined) {
        setEstimatedProfitability(res.estimatedProfitability);
      }
      setPendingImportMeta(null);
      setWbMessage(preview ? "Preview only. The previous offer remains available until you approve this revision." : `Recalculated using locked pricing v${res.pricingVersionNumber} (${res.statusLabel}).`);
      await onUpdated();
    } catch (err) {
      setWbError(err instanceof Error ? err.message : 'Unable to recalculate quote.');
    } finally {
      setRecalculating(false);
    }
  };

  const handleApprove = async () => {
    if (importReview && !importConfirmed) {
      setWbError('Please review the imported slicer/OCR filament mapping and check the confirmation box before approving.');
      return;
    }
    setApproving(true);
    setWbError(null);
    setWbMessage(null);
    try {
      const { input, filamentProductIds } = buildCalculationPayload();
      const res = await api.approveQuote(detail.quote.id, {
        input,
        assignedPrinterId: assignedPrinterId ? Number(assignedPrinterId) : null,
        filamentProductIds,
        promoCode: selectedPromoCode,
        expiryDays: Math.min(60, Math.max(1, Math.floor(Number(expiryDays) || 14))),
        publicNote: publicNote.trim(),
        showFilamentBreakdown,
        allowProcurementExceedsTotal: allowOverride,
        bambuStudioReviewed: verifiedSignature === signature,
      });
      setCalcResult(res.approvedQuote);
      setShowFilamentBreakdown(Boolean(res.approvedQuote.showFilamentBreakdown));
      setPricedSignature(signature);
      if (res.inventoryChecks) {
        setInventoryChecks(res.inventoryChecks);
      }
      if (res.estimatedProfitability !== undefined) {
        setEstimatedProfitability(res.estimatedProfitability);
      }
      setImportReview(null);
      setImportConfirmed(false);
      setVerifiedSignature(null);
      setWbMessage(`Quote approved & ready for customer acceptance (expires ${new Date(res.quoteExpiresAt).toLocaleDateString('en-CA')}).`);
      await onUpdated();
    } catch (err) {
      setWbError(err instanceof Error ? err.message : 'Unable to approve quote.');
    } finally {
      setApproving(false);
    }
  };

  const handleToggleBreakdownVisibility = async (nextVisible: boolean) => {
    setTogglingBreakdown(true);
    setWbError(null);
    try {
      const res = await api.setQuoteBreakdownVisibility(detail.quote.id, nextVisible);
      setShowFilamentBreakdown(res.showFilamentBreakdown);
      setCalcResult(res.approvedQuote);
      setWbMessage(
        res.showFilamentBreakdown
          ? 'Detailed filament breakdown is now visible on the customer tracking link.'
          : 'Detailed filament breakdown is now hidden from the customer link (total filament & price only).',
      );
      await onUpdated();
    } catch (err) {
      setWbError(err instanceof Error ? err.message : 'Unable to update filament breakdown visibility.');
    } finally {
      setTogglingBreakdown(false);
    }
  };

  const addSpecialOrderFromShortfall = (check: InventoryCheckLine) => {
    const key = allocKey();
    const group = stockKey(check);
    if (specialOrders.some(row => row.stockKey === group)) return;
    const grams = inventoryChecks.filter(line => stockKey(line) === group)
      .reduce((sum, line) => sum + line.estimatedGrams, 0);
    const needed = Math.max(0, Number((grams - check.availableGrams).toFixed(2)));
    const retailStr =
      check.retailPriceCadCents !== null ? (check.retailPriceCadCents / 100).toFixed(2) : '';
    setSpecialOrders((prev) => [
      ...prev,
      {
        key,
        stockKey: group,
        label: check.matchedProductName || `${check.materialCode} ${check.colourName ?? ''}`.trim(),
        mode: 'unused_spool_formula',
        spoolWeightGrams: String(check.nominalWeightG || 1000),
        spoolRetailCostDollars: retailStr,
        consumedGrams: String(needed),
        spoolsRequired: String(Math.max(1, Math.ceil(needed / (check.nominalWeightG || 1000)))),
        supplierShippingDollars: '0.00',
        supplierTaxDollars: '0.00',
        customSurchargeDollars: '',
      },
    ]);
  };

  const updatePlate = (plateKey: number, patch: Partial<EditablePlateRow>) => {
    setPlates((prev) => prev.map((p) => (p.key === plateKey ? { ...p, ...patch } : p)));
  };

  const updateFilament = (
    plateKey: number,
    filKey: number,
    patch: Partial<EditableFilamentRow>,
  ) => {
    setPlates((prev) =>
      prev.map((p) =>
        p.key === plateKey
          ? {
              ...p,
              filaments: p.filaments.map((f) => (f.key === filKey ? { ...f, ...patch } : f)),
            }
          : p,
      ),
    );
  };

  const trackingUrl = detail.quote.customerTrackingPath
    ? `${window.location.origin}${detail.quote.customerTrackingPath}`
    : null;
  const current = buildCalculationPayload().input.plates;
  const factor = (p: typeof current[number]) => p.quantitiesAlreadyMultiplied ? 1 : p.copies ?? 1;
  const weight = (p: typeof current[number]) => p.filaments.reduce((n, f) =>
    n + (f.totalGrams ?? Object.values(f.breakdown ?? {}).reduce((sum, g) => sum + (g ?? 0), 0)), 0);
  const currentGrams = current.reduce((n, p) => n + weight(p) * factor(p), 0);
  const currentMinutes = current.reduce((n, p) => n + p.printTimeMinutes * factor(p), 0);
  const incomplete = current.some(p => p.printTimeMinutes <= 0 || !p.filaments.length ||
    p.filaments.some(f => !materials.some(m => m.code === f.materialCode) ||
      (f.totalGrams ?? Object.values(f.breakdown ?? {}).reduce((sum, g) => sum + (g ?? 0), 0)) <= 0));
  const dirtyPrice = !calcResult || signature !== pricedSignature ||
    Math.abs(calcResult.totalFilamentGrams - currentGrams) > 0.01 || calcResult.totalPrintMinutes !== currentMinutes;
  const invalidSpool = specialOrders.some(row => !(dollarsToCents(row.spoolRetailCostDollars) > 0) ||
    !(Number(row.spoolWeightGrams) > 0) || !(Number(row.spoolsRequired) >= 1) ||
    !Number.isInteger(Number(row.spoolsRequired)) || !row.consumedGrams.trim() ||
    !(Number(row.consumedGrams) >= 0 && Number(row.consumedGrams) <= Number(row.spoolWeightGrams) * Number(row.spoolsRequired)));
  const blocked = invalidSpool || !editable || incomplete || !!ocrProgress || approving || recalculating;
  const hasProcurementWarn = calcResult?.warnings.some((w) => w.code === 'PROCUREMENT_EXCEEDS_TOTAL');

  return (
    <div className="workbench-section stack">
      <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
        <div>
          <h3>Slicing &amp; Quote Workbench</h3>
          <p className="xsmall muted">
            Use one source for the whole job. Select all plate G-code files together or one sliced project. A screenshot is an alternative that reads visible numbers. Each import replaces the previous one.
          </p>
        </div>
        <span className="badge mono">Locked v{detail.quote.pricingVersionNumber}</span>
      </div>

      {/* 1. Sliced 3MF / G-code drop */}
      <div className="workbench-plate stack-sm">
        <div className="small" style={{ fontWeight: 700 }}>
          1. Import a sliced project or select all plate G-code files
        </div>
        <div className="row" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <input
            id="wb-slicer-file"
            type="file"
            accept=".3mf,.gcode" multiple
            className="input"
            style={{ flex: 1, minWidth: '200px', padding: '8px' }}
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              if (files.length) void handleSlicerFile(files);
              e.target.value = '';
            }}
          />
        </div>
        {slicerNotice && (
          <div
            id="wb-slicer-notice"
            className={`callout small ${
              slicerNotice.tone === 'ok'
                ? 'callout-ok'
                : slicerNotice.tone === 'danger'
                  ? 'callout-danger'
                  : 'callout-warn'
            }`}
          >
            <div>{slicerNotice.message}</div>
            {slicerNotice.warnings && slicerNotice.warnings.length > 0 && (
              <ul style={{ margin: '6px 0 0 18px' }}>
                {slicerNotice.warnings.map((w, i) => (
                  <li key={i} className="xsmall">{w}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* 2. Screenshot OCR Paste / Upload */}
      <div className="workbench-plate stack-sm">
        <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <div className="small" style={{ fontWeight: 700 }}>
            2. Paste or Upload Bambu Studio Screenshot (Free Local OCR)
          </div>
          <select
            aria-label="Dark-mode inversion setting"
            className="select"
            style={{ width: 'auto', minHeight: '34px', padding: '4px 10px', fontSize: '0.82rem' }}
            value={invertMode}
            onChange={(e) => setInvertMode(e.target.value as 'auto' | 'invert' | 'keep')}
          >
            <option value="auto">Auto-invert dark mode</option>
            <option value="invert">Force invert</option>
            <option value="keep">Keep original</option>
          </select>
        </div>

        <div
          className="ocr-paste-zone stack-sm"
          tabIndex={0}
          onPaste={handleOcrPaste}
          onDragOver={(e) => e.preventDefault()}
          onDrop={handleOcrDrop}
        >
          <p className="small muted">
            Click here &amp; press <strong>Ctrl+V / Cmd+V</strong>, drag an image, or upload from iPhone.
          </p>
          <div>
            <label htmlFor="wb-ocr-file" className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
              Choose Screenshot
            </label>
            <input
              id="wb-ocr-file"
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleOcrBlob(f, f.name);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        {ocrProgress && (
          <div className="stack-sm">
            <div className="xsmall muted">{ocrProgress.label}</div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${Math.round(ocrProgress.value * 100)}%` }} />
            </div>
          </div>
        )}

        {(ocrPreviewUrl || ocrWarnings.length > 0) && (
          <div className="stack-sm">
            {ocrConfidence !== null && (
              <span className={`badge ${ocrConfidence >= 75 ? 'badge-ok' : 'badge-warn'}`} style={{ alignSelf: 'flex-start' }}>
                OCR Confidence: {Math.round(ocrConfidence)}%
              </span>
            )}
            {ocrPreviewUrl && <img src={ocrPreviewUrl} alt="Preprocessed screenshot for OCR" className="ocr-preview-img" />}
            {ocrWarnings.map((w, i) => (
              <div key={i} className="callout callout-warn xsmall">{w}</div>
            ))}
            {ocrRawText && (
              <details className="xsmall">
                <summary style={{ cursor: 'pointer' }}>Inspect raw OCR text</summary>
                <pre className="panel-subtle mono" style={{ whiteSpace: 'pre-wrap', marginTop: '6px' }}>{ocrRawText}</pre>
              </details>
            )}
          </div>
        )}
      </div>

      {importReview && (
        <div id="wb-import-confirm-card" className="callout callout-warn stack-sm">
          <div className="row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
            <strong className="small">Confirm Imported Slicer / OCR Mapping</strong>
            <span className="badge mono">{importReview.sourceLabel}</span>
          </div>
          <div className="table-wrap">
            <table className="table xsmall">
              <thead>
                <tr>
                  <th>Plate</th>
                  <th>Imported File / OCR</th>
                  <th>Customer Requested</th>
                  <th>Matched To</th>
                </tr>
              </thead>
              <tbody>
                {importReview.mappings.map((m, idx) => (
                  <tr key={idx}>
                    <td>{m.plateName}</td>
                    <td>{m.parsedSummary}</td>
                    <td>{m.customerSummary}</td>
                    <td>
                      {m.mappedLabel}{' '}
                      <span className="soft">({m.matchReason.replace(/_/g, ' ')})</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <label className="checkbox-row" style={{ minHeight: 'auto', padding: 0 }}>
            <input
              id="wb-confirm-import"
              type="checkbox"
              checked={importConfirmed}
              onChange={(e) => setImportConfirmed(e.target.checked)}
            />
            <span className="small">
              I have verified the imported grams, print time, and material/colour links match the customer&apos;s request.
            </span>
          </label>
        </div>
      )}

      <div className="callout callout-info" id="wb-current-totals">
        <strong>Current entries · {plates.length} {plates.length === 1 ? 'row' : 'rows'} · {currentGrams.toFixed(2)} g · {formatDuration(currentMinutes)}</strong>
        <p className="small">Check against the Bambu Studio total for all plates. If only combined totals are available for one material, enter them once in one row and name it “All plates combined”.</p>
        {incomplete && <strong>Enter a print time for each plate and a material and weight for every filament.</strong>}
      </div>
      {/* 3. Editable Plates & Filaments */}
      <div className="stack-sm">
        <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <div className="small" style={{ fontWeight: 700 }}>3. Review &amp; Edit Plates / Filaments</div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              const pk = allocKey();
              const fk = pk + 1;
              setNextKey((n) => n + 2);
              setPlates((prev) => [
                ...prev,
                {
                  key: pk,
                  name: `Plate ${prev.length + 1}`,
                  copies: '1',
                  quantitiesAlreadyMultiplied: true,
                  hours: '',
                  minutes: '',
                  filaments: [
                    {
                      key: fk,
                      materialCode: materials[0]?.code ?? 'PLA_BASIC',
                      colourName: '',
                      productId: '',
                      totalGrams: '',
                      modelGrams: '',
                      supportGrams: '',
                      flushedGrams: '',
                      primeTowerGrams: '',
                      brimGrams: '',
                      showBreakdown: false,
                    },
                  ],
                },
              ]);
            }}
          >
            + Add Plate
          </button>
        </div>

        {plates.map((plate, pIdx) => (
          <div key={plate.key} className="workbench-plate stack-sm">
            <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
              <input
                aria-label="Plate name"
                className="input"
                style={{ maxWidth: '180px' }}
                value={plate.name}
                onChange={(e) => updatePlate(plate.key, { name: e.target.value })}
              />
              {plates.length > 1 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setPlates((prev) => prev.filter((p) => p.key !== plate.key))}
                >
                  Remove Plate
                </button>
              )}
            </div>

            <div className="grid-3">
              <div className="field">
                <label htmlFor={`wb-h-${plate.key}`}>Print Hours</label>
                <input
                  id={`wb-h-${plate.key}`}
                  className="input mono"
                  type="number"
                  min="0"
                  step="1"
                  value={plate.hours}
                  onChange={(e) => updatePlate(plate.key, { hours: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor={`wb-m-${plate.key}`}>Minutes</label>
                <input
                  id={`wb-m-${plate.key}`}
                  className="input mono"
                  type="number"
                  min="0"
                  max="59"
                  step="1"
                  value={plate.minutes}
                  onChange={(e) => updatePlate(plate.key, { minutes: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor={`wb-c-${plate.key}`}>Copies</label>
                <input
                  id={`wb-c-${plate.key}`}
                  className="input mono"
                  type="number"
                  min="1"
                  step="1"
                  value={plate.copies}
                  onChange={(e) => updatePlate(plate.key, { copies: e.target.value })}
                />
              </div>
            </div>

            <label className="checkbox-row" style={{ minHeight: 'auto', padding: 0 }}>
              <input
                type="checkbox"
                checked={plate.quantitiesAlreadyMultiplied}
                onChange={(e) =>
                  updatePlate(plate.key, { quantitiesAlreadyMultiplied: e.target.checked })
                }
              />
              <span className="xsmall muted">
                Slicer grams &amp; time already include all copies on this plate (prevents double-counting)
              </span>
            </label>

            {plate.filaments.map((fil, fIdx) => (
              <div key={fil.key} className="panel-subtle stack-sm">
                <div className="grid-2">
                  <div className="field">
                    <label htmlFor={`wb-mat-${fil.key}`}>Material (Plate {pIdx + 1} · #{fIdx + 1})</label>
                    <select
                      id={`wb-mat-${fil.key}`}
                      className="select"
                      value={fil.materialCode}
                      onChange={(e) =>
                        updateFilament(plate.key, fil.key, { materialCode: e.target.value, productId: '', colourName: '' })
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
                    <label htmlFor={`wb-g-${fil.key}`}>Total Grams (incl. purge/support)</label>
                    <input
                      id={`wb-g-${fil.key}`}
                      className="input mono"
                      type="number"
                      min="0"
                      step="0.1"
                      value={fil.totalGrams}
                      onChange={(e) => updateFilament(plate.key, fil.key, { totalGrams: e.target.value })}
                    />
                  </div>
                </div>
                <div className="grid-2">
                  <div className="field">
                    <label htmlFor={`wb-col-${fil.key}`}>Colour Label</label>
                    <input
                      id={`wb-col-${fil.key}`}
                      className="input"
                      placeholder="e.g. Black"
                      value={fil.colourName}
                      onChange={(e) => updateFilament(plate.key, fil.key, { colourName: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor={`wb-pid-${fil.key}`}>Link Catalogue Product (stock check)</label>
                    <select
                      id={`wb-pid-${fil.key}`}
                      className="select"
                      value={fil.productId}
                      onChange={(e) => {
                        const pid = e.target.value;
                        const found = catalogueProducts.find((cp) => String(cp.id) === pid);
                        updateFilament(plate.key, fil.key, {
                          productId: pid,
                          ...(found ? { colourName: `${found.manufacturer} ${found.colourName}` } : {}),
                        });
                      }}
                    >
                      <option value="">Auto-match by material / colour</option>
                      {catalogueProducts
                        .filter((cp) => cp.materialCode === fil.materialCode)
                        .slice(0, 80)
                        .map((cp) => (
                          <option key={cp.id} value={cp.id}>
                            {cp.manufacturer} {cp.colourName} ({cp.availableGrams}g avail)
                          </option>
                        ))}
                    </select>
                  </div>
                </div>

                <div className="row-between" style={{ flexWrap: 'wrap', gap: '6px' }}>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() =>
                      updateFilament(plate.key, fil.key, { showBreakdown: !fil.showBreakdown })
                    }
                  >
                    {fil.showBreakdown ? 'Hide Breakdown' : 'Optional Breakdown (Model/Support/Flush)'}
                  </button>
                  {plate.filaments.length > 1 && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() =>
                        updatePlate(plate.key, {
                          filaments: plate.filaments.filter((x) => x.key !== fil.key),
                        })
                      }
                    >
                      Remove Filament
                    </button>
                  )}
                </div>

                {fil.showBreakdown && (
                  <div className="grid-3">
                    <div className="field">
                      <label>Model (g)</label>
                      <input className="input mono" type="number" step="0.1" value={fil.modelGrams} onChange={(e) => updateFilament(plate.key, fil.key, { modelGrams: e.target.value })} />
                    </div>
                    <div className="field">
                      <label>Support (g)</label>
                      <input className="input mono" type="number" step="0.1" value={fil.supportGrams} onChange={(e) => updateFilament(plate.key, fil.key, { supportGrams: e.target.value })} />
                    </div>
                    <div className="field">
                      <label>Flushed (g)</label>
                      <input className="input mono" type="number" step="0.1" value={fil.flushedGrams} onChange={(e) => updateFilament(plate.key, fil.key, { flushedGrams: e.target.value })} />
                    </div>
                    <div className="field">
                      <label>Prime Tower (g)</label>
                      <input className="input mono" type="number" step="0.1" value={fil.primeTowerGrams} onChange={(e) => updateFilament(plate.key, fil.key, { primeTowerGrams: e.target.value })} />
                    </div>
                    <div className="field">
                      <label>Brim (g)</label>
                      <input className="input mono" type="number" step="0.1" value={fil.brimGrams} onChange={(e) => updateFilament(plate.key, fil.key, { brimGrams: e.target.value })} />
                    </div>
                  </div>
                )}
              </div>
            ))}

            <div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  updatePlate(plate.key, {
                    filaments: [
                      ...plate.filaments,
                      {
                        key: allocKey(),
                        materialCode: materials[0]?.code ?? 'PLA_BASIC',
                        colourName: '',
                        productId: '',
                        totalGrams: '',
                        modelGrams: '',
                        supportGrams: '',
                        flushedGrams: '',
                        primeTowerGrams: '',
                        brimGrams: '',
                        showBreakdown: false,
                      },
                    ],
                  })
                }
              >
                + Add Filament to Plate
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Add-ons & Printer Assignment */}
      <div className="workbench-plate stack-sm">
        <div className="grid-3">
          <div className="field">
            <label htmlFor="wb-fin">Finishing (hrs)</label>
            <input id="wb-fin" className="input mono" type="number" min="0" step="0.25" value={finishingHours} onChange={(e) => setFinishingHours(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="wb-printer">Assigned Printer</label>
            <select id="wb-printer" className="select" value={assignedPrinterId} onChange={(e) => setAssignedPrinterId(e.target.value)}>
              <option value="">Unassigned</option>
              {printers.map((pr) => (
                <option key={pr.id} value={pr.id}>{pr.name}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="grid-3">
          <div className="field">
            <label htmlFor="wb-promo-code">Promo / Discount Code</label>
            <select
              id="wb-promo-code"
              className="select"
              value={selectedPromoCode}
              onChange={(e) => setSelectedPromoCode(e.target.value)}
            >
              <option value="">None</option>
              {selectedPromoCode &&
                !availablePromos.some((p) => p.code === selectedPromoCode) && (
                  <option value={selectedPromoCode}>{selectedPromoCode} (applied)</option>
                )}
              {availablePromos.map((p) => (
                <option key={p.id} value={p.code}>
                  {p.code} —{' '}
                  {p.discountType === 'percent'
                    ? `${p.discountPercent}% off`
                    : p.discountType === 'fixed_cents'
                      ? `${formatCad(p.discountFixedCents)} off`
                      : `Friends Near-Cost (${p.friendsMaterialPercent}% mat)`}
                  {!p.isActive ? ' [Paused]' : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="wb-disc-pct">Custom Discount (%)</label>
            <input id="wb-disc-pct" className="input mono" type="number" min="0" max="100" step="1" value={discountPercent} onChange={(e) => setDiscountPercent(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="wb-disc-cad">Custom Discount ($ CAD)</label>
            <input id="wb-disc-cad" className="input mono" type="number" min="0" step="0.01" value={discountFixedDollars} onChange={(e) => setDiscountFixedDollars(e.target.value)} />
          </div>
        </div>
        <label className="checkbox-row" style={{ minHeight: 'auto', padding: 0 }}>
          <input id="wb-rush" type="checkbox" checked={isRush} onChange={(e) => setIsRush(e.target.checked)} />
          <span className="small">Rush order (+{detail.quote.pricingSnapshot.rushSurchargePercent}% surcharge)</span>
        </label>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="wb-manual-adj-cad">Manual Price Adjustment (+ / - $ CAD)</label>
            <input
              id="wb-manual-adj-cad"
              className="input mono"
              type="number"
              step="0.50"
              placeholder="e.g. 10.00 or -5.00"
              value={manualAdjustmentDollars}
              onChange={(e) => setManualAdjustmentDollars(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="wb-manual-adj-reason">Reason for Adjustment (shown to customer)</label>
            <input
              id="wb-manual-adj-reason"
              className="input"
              placeholder="e.g. Extra support cleanup, custom setup, courtesy discount"
              value={manualAdjustmentReason}
              onChange={(e) => setManualAdjustmentReason(e.target.value)}
            />
          </div>
        </div>
      </div>

      {/* Special-Order Filament Procurement */}
      <div className="workbench-plate stack-sm">
        <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <div className="small" style={{ fontWeight: 700 }}>Special-Order Filament Procurement</div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() =>
              setSpecialOrders((prev) => [
                ...prev,
                {
                  key: allocKey(),
                  label: 'Special-Order Spool',
                  mode: 'unused_spool_formula',
                  spoolWeightGrams: '1000',
                  spoolRetailCostDollars: '',
                  consumedGrams: '100',
                  spoolsRequired: '1',
                  supplierShippingDollars: '0.00',
                  supplierTaxDollars: '0.00',
                  customSurchargeDollars: '',
                },
              ])
            }
          >
            + Add Special-Order Row
          </button>
        </div>

        {invalidSpool && <div className="callout callout-warn">Confirm a positive CAD spool price and weight, a whole spool count and the grams used from these spools before pricing.</div>}
        {specialOrders.length === 0 ? (
          <p className="xsmall muted">None added. Click &ldquo;Recalculate &amp; Check Stock&rdquo; to detect shortfalls automatically.</p>
        ) : (
          specialOrders.map((so) => (
            <div key={so.key} className="panel-subtle stack-sm">
              <div className="row-between" style={{ gap: '8px' }}>
                <input
                  className="input"
                  value={so.label}
                  onChange={(e) =>
                    setSpecialOrders((prev) =>
                      prev.map((x) => (x.key === so.key ? { ...x, label: e.target.value } : x)),
                    )
                  }
                />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setSpecialOrders((prev) => prev.filter((x) => x.key !== so.key))}
                >
                  Remove
                </button>
              </div>
              <div className="grid-3">
                <div className="field">
                  <label>Policy Mode</label>
                  <select
                    className="select"
                    value={so.mode}
                    onChange={(e) =>
                      setSpecialOrders((prev) =>
                        prev.map((x) =>
                          x.key === so.key ? { ...x, mode: e.target.value as SpecialOrderMode } : x,
                        ),
                      )
                    }
                  >
                    <option value="unused_spool_formula">Unused Spool Formula</option>
                    <option value="reduced_custom">Reduced Custom</option>
                    <option value="flat_fee">Flat Fee</option>
                    <option value="waived">Waived (will stock)</option>
                  </select>
                </div>
                <div className="field">
                  <label>Price per spool (CAD)</label>
                  <input className="input mono" type="number" step="0.01" placeholder="Confirm price" aria-label="Price per spool (CAD)" value={so.spoolRetailCostDollars} onChange={(e) => setSpecialOrders((prev) => prev.map((x) => (x.key === so.key ? { ...x, spoolRetailCostDollars: e.target.value } : x)))} />
                </div>
                <div className="field">
                  <label>Spool weight (g)</label>
                  <input aria-label="Spool weight (g)" className="input mono" type="number" min="1" value={so.spoolWeightGrams} onChange={(e) => setSpecialOrders(prev => prev.map(x => x.key === so.key ? { ...x, spoolWeightGrams: e.target.value } : x))} />
                </div>
                <div className="field">
                  <label>Used from new spools (g)</label>
                  <input className="input mono" type="number" step="0.1" value={so.consumedGrams} onChange={(e) => setSpecialOrders((prev) => prev.map((x) => (x.key === so.key ? { ...x, consumedGrams: e.target.value } : x)))} />
                </div>
                <div className="field">
                  <label>Spools Qty</label>
                  <input className="input mono" type="number" min="1" step="1" value={so.spoolsRequired} onChange={(e) => setSpecialOrders((prev) => prev.map((x) => (x.key === so.key ? { ...x, spoolsRequired: e.target.value } : x)))} />
                </div>
                <div className="field">
                  <label>Shipping ($)</label>
                  <input className="input mono" type="number" step="0.01" value={so.supplierShippingDollars} onChange={(e) => setSpecialOrders((prev) => prev.map((x) => (x.key === so.key ? { ...x, supplierShippingDollars: e.target.value } : x)))} />
                </div>
                <div className="field">
                  <label>Supplier Tax ($)</label>
                  <input className="input mono" type="number" step="0.01" value={so.supplierTaxDollars} onChange={(e) => setSpecialOrders((prev) => prev.map((x) => (x.key === so.key ? { ...x, supplierTaxDollars: e.target.value } : x)))} />
                </div>
              </div>
              {so.stockKey && so.mode === 'unused_spool_formula' && (
                <p className="xsmall muted">All plates combined. Check quantities after edits. The unused share is billed at a minimum of $24.99 per full spool, including handling. Supplier cost uses the price above.</p>
              )}
              {(so.mode === 'flat_fee' || so.mode === 'reduced_custom') && (
                <div className="field" style={{ maxWidth: '220px' }}>
                  <label>Custom Surcharge ($ CAD)</label>
                  <input className="input mono" type="number" step="0.01" value={so.customSurchargeDollars} onChange={(e) => setSpecialOrders((prev) => prev.map((x) => (x.key === so.key ? { ...x, customSurchargeDollars: e.target.value } : x)))} />
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Live Inventory & Printer Checks */}
      {!dirtyPrice && (inventoryChecks.length > 0 || printerCompat.length > 0) && (
        <div className="workbench-plate stack-sm" id="wb-stock-checks">
          <div className="small" style={{ fontWeight: 700 }}>Live Inventory &amp; Printer Compatibility</div>
          {inventoryChecks.some(ck => ck.shortfallGrams > 0 && !specialOrders.some(so => so.stockKey === stockKey(ck))) &&
            <p className="xsmall callout callout-warn">Stock is short including the safety reserve. Check whether you need another spool. Add each purchase once or leave it out if you will cover the cost.</p>}
          {inventoryChecks.map((ck, i) => (
            <div key={i} className="row-between xsmall" style={{ flexWrap: 'wrap', gap: '8px' }}>
              <span>
                <strong>{ck.plateName}</strong> · {ck.materialCode.replace(/_/g, ' ')}
                {ck.colourName ? ` (${ck.colourName})` : ''}: need <span className="mono">{ck.requiredGrams}g</span> (incl. reserve), avail{' '}
                <span className="mono">{ck.availableGrams}g</span>
              </span>
              <div className="row" style={{ gap: '6px' }}>
                <span className={`badge ${ck.status === 'in_stock' ? 'badge-ok' : ck.status === 'special_order' ? 'badge-danger' : 'badge-warn'}`}>
                  {ck.status === 'in_stock' ? 'In Stock' : ck.status === 'special_order' ? 'Special Order' : 'Insufficient'}
                </span>
                {ck.shortfallGrams > 0 && !specialOrders.some(so => so.stockKey === stockKey(ck)) && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => addSpecialOrderFromShortfall(ck)}
                  >
                    + Add Special Order
                  </button>
                )}
              </div>
            </div>
          ))}
          {printerCompat.length > 0 && (
            <div className="row" style={{ flexWrap: 'wrap', gap: '6px', marginTop: '4px' }}>
              {printerCompat.map((pc) => (
                <span key={pc.id} className={`badge ${pc.compatible ? 'badge-ok' : 'badge-warn'}`} title={pc.reasons.join(' ')}>
                  {pc.name}: {pc.compatible ? 'Compatible' : 'Check Limits'}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Action: Recalculate */}
      <button
        id="wb-recalc-btn"
        type="button"
        className="btn btn-secondary"
        onClick={() => void handleRecalculate()}
        disabled={blocked}
      >
        {recalculating ? 'Recalculating...' : 'Recalculate & Check Stock'}
      </button>

      {/* Calculated Summary */}
      {editable && dirtyPrice
        ? <div className="callout callout-warn">Recalculate to review the current price before approval.</div>
        : calcResult && (
        <div className="workbench-plate stack-sm" id="wb-summary-card">
          <div className="row-between">
            <strong className="small">Calculated Quote Summary (v{detail.quote.pricingVersionNumber})</strong>
            <span className="badge badge-accent">{calcResult.totalFilamentGrams} g · {formatDuration(calcResult.totalPrintMinutes)}</span>
          </div>

          <div className="summary-lines" style={{ margin: '4px 0' }}>
            <div className="summary-line"><span>Material</span><span className="mono">{formatCad(calcResult.materialTotalCents)}</span></div>
            <div className="summary-line"><span>Machine time</span><span className="mono">{formatCad(calcResult.machineTotalCents)}</span></div>
            {calcResult.minimumOrderAdjustmentCents > 0 && (
              <div className="summary-line"><span>Minimum order adjustment</span><span className="mono">{formatCad(calcResult.minimumOrderAdjustmentCents)}</span></div>
            )}
            {calcResult.cadDesignCents > 0 && (
              <div className="summary-line"><span>Custom CAD design</span><span className="mono">{formatCad(calcResult.cadDesignCents)}</span></div>
            )}
            {calcResult.finishingCents > 0 && (
              <div className="summary-line"><span>Finishing &amp; assembly</span><span className="mono">{formatCad(calcResult.finishingCents)}</span></div>
            )}
            {calcResult.rushSurchargeCents > 0 && (
              <div className="summary-line"><span>Rush surcharge</span><span className="mono">{formatCad(calcResult.rushSurchargeCents)}</span></div>
            )}
            {calcResult.specialOrderSurchargeCents > 0 && (
              <div className="summary-line"><span>Special-order filament &amp; handling</span><span className="mono">{formatCad(calcResult.specialOrderSurchargeCents)}</span></div>
            )}
            {calcResult.discountCents > 0 && (
              <div className="summary-line">
                <span>Discount{calcResult.promoCode ? ` (${calcResult.promoCode})` : ''}</span>
                <span className="mono">-{formatCad(calcResult.discountCents)}</span>
              </div>
            )}
            {(calcResult.manualAdjustmentCents ?? 0) !== 0 && (
              <div id="wb-manual-adj-line" className="summary-line">
                <span>
                  Price adjustment
                  {calcResult.manualAdjustmentReason ? ` (${calcResult.manualAdjustmentReason})` : ''}
                </span>
                <span className="mono">
                  {(calcResult.manualAdjustmentCents ?? 0) > 0 ? '+' : ''}
                  {formatCad(calcResult.manualAdjustmentCents ?? 0)}
                </span>
              </div>
            )}
            {calcResult.gstCents > 0 && (
              <div className="summary-line"><span>GST</span><span className="mono">{formatCad(calcResult.gstCents)}</span></div>
            )}
            {calcResult.pstCents > 0 && (
              <div className="summary-line"><span>BC PST</span><span className="mono">{formatCad(calcResult.pstCents)}</span></div>
            )}
            <div className="summary-line summary-line-total">
              <span>Total (CAD)</span>
              <span id="wb-grand-total" className="mono">{formatCad(calcResult.grandTotalCents)}</span>
            </div>
            <div className="summary-line summary-line-deposit">
              <span>Required Deposit</span>
              <span id="wb-deposit-total" className="mono">{formatCad(calcResult.depositCents)}</span>
            </div>
            <div className="summary-line xsmall muted">
              <span>Balance at pickup · Est. {calcResult.turnaroundMinDays}–{calcResult.turnaroundMaxDays} bus. days</span>
              <span className="mono">{formatCad(calcResult.balanceAtPickupCents)}</span>
            </div>
          </div>

          {calcResult.warnings.map((w, i) => (
            <div key={i} className={`callout xsmall ${w.code === 'PROCUREMENT_EXCEEDS_TOTAL' ? 'callout-danger' : 'callout-warn'}`}>
              {w.message}
            </div>
          ))}
        </div>
      )}

      {/* Owner-only Private Margin Preview */}
      {!dirtyPrice && estimatedProfitability && (
        <div id="wb-margin-preview" className="workbench-plate stack-sm">
          <div className="row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
            <strong className="small">Private Cost &amp; Margin Preview (Owner Only)</strong>
            <span
              className={`badge mono ${
                estimatedProfitability.estimatedMarginPercent < 20 ? 'badge-warn' : 'badge-ok'
              }`}
            >
              {estimatedProfitability.estimatedMarginPercent.toFixed(1)}% Est. Margin
            </span>
          </div>
          <div className="summary-lines xsmall" style={{ margin: '2px 0' }}>
            <div className="summary-line">
              <span className="muted">Pre-tax revenue</span>
              <span className="mono">{formatCad(estimatedProfitability.revenueCents)}</span>
            </div>
            <div className="summary-line">
              <span className="muted">Est. filament replacement</span>
              <span className="mono">-{formatCad(estimatedProfitability.filamentRetailCostCents)}</span>
            </div>
            <div className="summary-line">
              <span className="muted">Power + depreciation + failure contingency</span>
              <span className="mono">
                -{formatCad(
                  estimatedProfitability.electricityCostCents +
                    estimatedProfitability.depreciationCostCents +
                    estimatedProfitability.failedPrintContingencyCents,
                )}
              </span>
            </div>
            {estimatedProfitability.directOtherCostsCents > 0 && (
              <div className="summary-line"><span>Unused filament, shipping and supplier tax</span><span>-{formatCad(estimatedProfitability.directOtherCostsCents)}</span></div>
            )}
            <div className="summary-line">
              <span className="muted">Est. studio labour</span>
              <span className="mono">-{formatCad(estimatedProfitability.labourCostCents)}</span>
            </div>
            <div className="summary-line summary-line-total" style={{ fontSize: '0.88rem' }}>
              <span>Est. Cash Profit (excl. labour/depr.)</span>
              <span className="mono">{formatCad(estimatedProfitability.estimatedCashProfitCents)}</span>
            </div>
            <div className="summary-line">
              <span>Est. Economic Profit</span>
              <span className="mono">{formatCad(estimatedProfitability.estimatedEconomicProfitCents)}</span>
            </div>
          </div>
          {estimatedProfitability.estimatedMarginPercent < 20 && (
            <div className="callout callout-warn xsmall">
              Margin is below 20%. Double-check print time, filament waste, or consider a manual adjustment before approving.
            </div>
          )}
        </div>
      )}

      {/* Approve & Send */}
      <div className="workbench-plate stack-sm">
        <div className="small" style={{ fontWeight: 700 }}>Approve &amp; Share with Customer</div>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="wb-expiry">Quote Valid For (days)</label>
            <input id="wb-expiry" className="input mono" type="number" min="1" max="60" value={expiryDays} onChange={(e) => setExpiryDays(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="wb-public-note">Customer-Visible Note (optional)</label>
            <input id="wb-public-note" className="input" placeholder="e.g. Printed on X2D at 0.20mm" value={publicNote} onChange={(e) => setPublicNote(e.target.value)} />
          </div>
        </div>
        <label className="checkbox-row" style={{ minHeight: 'auto', padding: 0 }}>
          <input
            id="wb-bambu-reviewed-checkbox"
            type="checkbox"
            checked={verifiedSignature === signature}
            onChange={(e) => setVerifiedSignature(e.target.checked ? signature : null)}
          />
          <span className="xsmall">I personally verified the current quote's print data in Bambu Studio. Leave unchecked for a manual or otherwise unverified review.</span>
        </label>
        <label className="checkbox-row" style={{ minHeight: 'auto', padding: 0 }}>
          <input
            id="wb-share-breakdown-checkbox"
            type="checkbox"
            checked={showFilamentBreakdown}
            onChange={(e) => setShowFilamentBreakdown(e.target.checked)}
          />
          <span className="xsmall muted">
            Share detailed filament breakdown on customer link (off by default — customer only sees total filament &amp; price unless you turn this on now or later)
          </span>
        </label>
        {hasProcurementWarn && (
          <label className="checkbox-row" style={{ minHeight: 'auto', padding: 0 }}>
            <input type="checkbox" checked={allowOverride} onChange={(e) => setAllowOverride(e.target.checked)} />
            <span className="xsmall">I understand procurement exceeds order total and still want to approve.</span>
          </label>
        )}
        {importReview && !importConfirmed && (
          <div className="callout callout-warn xsmall">
            Check the confirmation box in &ldquo;Confirm Imported Slicer / OCR Mapping&rdquo; above before approving.
          </div>
        )}

        {wbError && <div className="callout callout-danger small">{wbError}</div>}
        {wbMessage && <div id="wb-message" className="callout callout-ok small">{wbMessage}</div>}

        <div className="row" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <button
            id="wb-approve-btn"
            type="button"
            className="btn btn-primary"
            onClick={() => void handleApprove()}
            disabled={blocked || dirtyPrice || (Boolean(importReview) && !importConfirmed)}
          >
            {approving ? 'Approving...' : 'Approve & Send Quote'}
          </button>
          {trackingUrl && (
            <>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  void navigator.clipboard?.writeText(trackingUrl);
                  setCopiedLink(true);
                  setTimeout(() => setCopiedLink(false), 2000);
                }}
              >
                {copiedLink ? 'Link Copied' : 'Copy Customer Quote Link'}
              </button>
              <a href={detail.quote.customerTrackingPath!} target="_blank" rel="noopener noreferrer" className="btn btn-ghost btn-sm">
                Open Customer View
              </a>
            </>
          )}
        </div>

        {detail.quote.approvedQuote && (
          <div
            id="wb-optional-breakdown-controls"
            className="panel-subtle stack-xs"
            style={{ padding: '10px 12px', marginTop: '4px' }}
          >
            <div className="row-between" style={{ gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              <span className="xsmall" style={{ fontWeight: 700 }}>
                Customer Filament Breakdown (Optional)
              </span>
              <span className={`badge ${detail.quote.approvedQuote.showFilamentBreakdown ? 'badge-ok' : ''}`}>
                {detail.quote.approvedQuote.showFilamentBreakdown ? 'Shared on link' : 'Hidden (default)'}
              </span>
            </div>
            <p className="xsmall muted" style={{ margin: 0 }}>
              If the customer asks for a detailed breakdown later, turn it on for their tracking link or copy a clean summary to paste into Messenger/email (never shows internal costs).
            </p>
            <div className="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
              <button
                id="wb-toggle-breakdown-btn"
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={togglingBreakdown}
                onClick={() =>
                  void handleToggleBreakdownVisibility(!detail.quote.approvedQuote?.showFilamentBreakdown)
                }
              >
                {togglingBreakdown
                  ? 'Updating...'
                  : detail.quote.approvedQuote.showFilamentBreakdown
                    ? 'Hide Breakdown from Customer Link'
                    : 'Share Breakdown on Customer Link'}
              </button>
              <button
                id="wb-copy-breakdown-btn"
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  const text = formatCustomerFilamentBreakdownText(
                    detail.quote.quoteNumber,
                    detail.quote.approvedQuote!,
                  );
                  void navigator.clipboard?.writeText(text);
                  setCopiedBreakdown(true);
                  setTimeout(() => setCopiedBreakdown(false), 2200);
                }}
              >
                {copiedBreakdown ? 'Breakdown Copied!' : 'Copy Breakdown Text'}
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="wb-sticky-actions" role="region" aria-label="Quick quote actions">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => void handleRecalculate()}
          disabled={blocked}
        >
          {recalculating ? 'Calculating...' : 'Recalculate'}
        </button>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => void handleApprove()}
          disabled={blocked || dirtyPrice || (Boolean(importReview) && !importConfirmed)}
        >
          {approving ? 'Approving...' : 'Approve'}
        </button>
      </div>
    </div>
  );
}
