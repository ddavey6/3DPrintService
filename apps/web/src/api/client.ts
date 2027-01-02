import type {
  AvailabilityStatus,
  BusinessSettings,
  CustomerFriendlyStatus,
  EstimatedJobProfitabilityResult,
  ExpenseCategory,
  ExpensePaymentMethod,
  FinanceSettings,
  LabourTaskType,
  MaintenanceComponentType,
  ModelDimensions,
  OrderStatus,
  PaymentEntryType,
  PaymentMethod,
  PaymentState,
  PaymentSummary,
  PricingRules,
  PrinterSyncHealth,
  PromoDiscountType,
  PromoRuleSnapshot,
  PublicBusinessSettings,
  QuoteCalculationInput,
  QuoteCalculationResult,
  RealizedPeriodProfitabilityResult,
  ReportDateRange,
  ReportPeriod,
  SpoolLocation,
  SpoolStatus,
  TaxThresholdsReport,
} from '@cv3dp/core';

export interface PublicPrinterInfo {
  code: string;
  name: string;
  model: string;
  buildVolumeSingle: { x: number; y: number; z: number };
  buildVolumeDual: { x: number; y: number; z: number } | null;
  isEnclosed: boolean;
  maxNozzleTempC: number;
  maxChamberTempC: number;
  amsModel: string | null;
  supportedMaterials: string[];
  notes: string;
}

export interface PublicConfigResponse {
  business: PublicBusinessSettings;
  pricing: {
    versionNumber: number;
    rules: PricingRules;
  };
  printers: PublicPrinterInfo[];
  features: {
    directFileUploadsEnabled: boolean;
    storageProvider?: string;
    maxUploadBytes?: number;
    maxFilesPerQuote?: number;
    liveSpoolInventoryEnabled: boolean;
    turnstileEnabled: boolean;
    turnstileSiteKey: string;
  };
}

export interface PublicCatalogueItem {
  id: number;
  manufacturer: string;
  materialCode: string;
  materialType: string;
  materialName: string;
  productName: string;
  colourName: string;
  colourCode: string;
  swatchHex: string;
  swatchHexes: string[];
  nominalWeightG: number;
  format: string;
  characteristics: string;
  printerCompatibility: string[];
  amsCompatible: boolean;
  specialOrderable: boolean;
  ratePer100gCents: number;
  availabilityStatus: AvailabilityStatus;
  availableGrams: number;
  turnaroundMinDays: number;
  turnaroundMaxDays: number;
}

export interface AdminCatalogueProduct {
  id: number;
  externalSource: string;
  externalId: string | null;
  manufacturer: string;
  materialCode: string;
  materialName: string;
  materialType: string;
  productName: string;
  colourName: string;
  colourCode: string;
  sku: string;
  swatchHex: string;
  swatchHexes: string[];
  nominalWeightG: number;
  emptySpoolWeightG: number;
  retailPriceCadCents: number | null;
  format: 'spool' | 'refill';
  supplierUrl: string;
  characteristics: string;
  printerCompatibility: string[];
  amsCompatible: boolean;
  specialOrderable: boolean;
  isActive: boolean;
  physicalGrams: number;
  reservedGrams: number;
  availableGrams: number;
  overReservedGrams: number;
  activeSpoolCount: number;
  availabilityStatus: AvailabilityStatus;
  ratePer100gCents: number;
  updatedAt: string;
}

export interface AdminSpool {
  id: number;
  spoolCode: string;
  productId: number;
  manufacturer: string;
  materialCode: string;
  materialType: string;
  productName: string;
  colourName: string;
  colourCode: string;
  swatchHex: string;
  swatchHexes: string[];
  rfidUid: string | null;
  originalWeightG: number;
  remainingG: number;
  reservedG: number;
  availableG: number;
  isOverReserved: boolean;
  overReservedG: number;
  remainingPercent: number;
  isLowStock: boolean;
  emptySpoolWeightG: number;
  purchaseDate: string | null;
  purchaseCostCadCents: number | null;
  retailReplacementCadCents: number | null;
  location: SpoolLocation;
  printerId: number | null;
  printerName: string | null;
  amsSlot: number | null;
  status: SpoolStatus;
  lastMeasuredAt: string;
  measurementSource: string;
  measurementReliability: number;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface SpoolAdjustmentEntry {
  id: number;
  previousG: number;
  newG: number;
  deltaG: number;
  method: string;
  reason: string;
  isPersonalPrint: boolean;
  grossWeightG: number | null;
  tareWeightG: number | null;
  quoteId: number | null;
  actorType: string;
  createdAt: string;
}

export interface AdminReservation {
  id: number;
  quoteId: number | null;
  quoteNumber: string | null;
  orderReference: string;
  spoolId: number;
  spoolCode: string;
  spoolLocation: SpoolLocation;
  productId: number;
  manufacturer: string;
  materialCode: string;
  colourName: string;
  swatchHex: string;
  estimatedGrams: number;
  reservePercent: number;
  reservedGrams: number;
  status: string;
  riskLevel: string;
  notes: string;
  createdAt: string;
  resolvedAt: string | null;
}

export interface AllocationPlanResponse {
  product: { id: number; nominal_weight_g: number; colour_name: string; material_code: string };
  reservePercent: number;
  plan: {
    canFulfill: boolean;
    requiresSpoolChange: boolean;
    needsSpecialOrder: boolean;
    requiredGrams: number;
    allocatedGrams: number;
    shortfallGrams: number;
    recommendedSpoolsToOrder: number;
    reprintWarning: boolean;
    allocations: Array<{
      spoolId: number;
      spoolCode: string;
      location: SpoolLocation;
      amsSlot: number | null;
      availableBeforeG: number;
      allocateGrams: number;
    }>;
  };
}

export interface ImportPreviewRow {
  rowIndex: number;
  valid: boolean;
  errors: string[];
  isDuplicate: boolean;
  duplicateReason?: string;
  existingProductId?: number | null;
  matchedProductId?: number | null;
  normalized: Record<string, unknown>;
}

export interface ImportPreviewResponse {
  total: number;
  validCount: number;
  invalidCount: number;
  duplicateCount: number;
  rows: ImportPreviewRow[];
}

export interface QuoteFileSummary {
  id: number;
  originalFilename: string;
  sanitizedFilename?: string;
  fileExt: string;
  fileKind: string;
  sizeBytes: number;
  storageProvider?: string;
  sha256Hex?: string;
  dimensions: ModelDimensions | null;
  metadata: Record<string, unknown>;
  expiresAt: string;
  createdAt: string;
}

export interface DepositInstructions {
  interacEmail: string;
  depositCents: number;
  reference: string;
  instructions: string;
}

export interface InventoryCheckLine {
  plateIndex: number;
  plateName: string;
  materialCode: string;
  colourName?: string;
  matchedProductId: number | null;
  matchedProductName: string | null;
  estimatedGrams: number;
  lineRequiredGrams?: number;
  requiredGrams: number;
  aggregatedRequiredGrams?: number;
  availableGrams: number;
  shortfallGrams: number;
  nominalWeightG: number;
  retailPriceCadCents: number | null;
  suggestedSpoolsToOrder: number;
  status: 'in_stock' | 'insufficient_stock' | 'special_order';
  requiresVariantSelection?: boolean;
}

export interface PrinterCompatibilityResult {
  id: number;
  code: string;
  name: string;
  isEnclosed: boolean;
  amsModel: string | null;
  compatible: boolean;
  reasons: string[];
}

export interface PickupDetails {
  address: string;
  pickupArea: string;
  pickupNotes: string;
  scheduledAt: string | null;
  deadlineAt: string | null;
  balanceDueCents: number;
  interacEmail: string | null;
  reference: string;
  contactEmail: string;
  contactPhone: string;
}

export interface BcDisclosure {
  businessName: string;
  contactEmail: string;
  publicPickupArea: string;
  totalCents: number;
  depositCents: number;
  balanceCents: number;
  turnaroundMinDays: number;
  turnaroundMaxDays: number;
  bcSupplyDate: string;
  pickupDeadlineDays: number;
  cancellationSummary: string;
  acceptedAt?: string;
}

export interface CustomerTimelineItem {
  label: string;
  stage: string;
  createdAt: string;
}

export interface PublicPaymentHistoryItem {
  id: number;
  entryType: PaymentEntryType;
  entryLabel: string;
  methodLabel: string;
  amountCents: number;
  referenceCode: string;
  receivedAt: string;
}

export interface PaymentEntry {
  id: number;
  quoteId: number;
  quoteNumber?: string;
  customerName?: string;
  entryType: PaymentEntryType;
  entryLabel: string;
  method: PaymentMethod;
  methodLabel: string;
  amountCents: number;
  currency: string;
  referenceCode: string;
  payerName: string;
  notes: string;
  receivedAt: string;
  createdAt: string;
}

export interface AdminOrderListItem {
  id: number;
  quoteNumber: string;
  status: OrderStatus;
  statusLabel: string;
  customerName: string;
  customerEmail: string;
  isRush: boolean;
  quantity: number;
  assignedPrinterId: number | null;
  printerName: string | null;
  paymentSummary: PaymentSummary;
  paymentStateLabel: string;
  activeReservationCount: number;
  reservedGrams: number;
  filamentSupplierEta: string | null;
  pickupScheduledAt: string | null;
  pickupDeadlineAt: string | null;
  isOverduePickup: boolean;
  acceptedAt: string | null;
  depositConfirmedAt: string | null;
  readyForPickupAt: string | null;
  completedAt: string | null;
  updatedAt: string;
}

export interface AdminOrdersResponse {
  orders: AdminOrderListItem[];
  summary: {
    totalOrders: number;
    awaitingDepositCount: number;
    awaitingFilamentCount: number;
    inProductionCount: number;
    readyForPickupCount: number;
    overduePickupCount: number;
    outstandingBalanceCents: number;
    totalNetCollectedCents: number;
  };
}

export interface AdminOrderDetail {
  order: {
    id: number;
    quoteNumber: string;
    status: OrderStatus;
    statusLabel: string;
    allowedNextStatuses: OrderStatus[];
    customerName: string;
    customerEmail: string;
    customerPhone: string;
    isRush: boolean;
    quantity: number;
    materials: Array<{ materialCode: string; colourName: string; productId?: number }>;
    pricingVersionNumber: number;
    assignedPrinterId: number | null;
    printerName: string | null;
    approvedQuote: (QuoteCalculationResult & { publicNote?: string; showFilamentBreakdown?: boolean; bambuStudioReviewed?: boolean }) | null;
    bcSupplyDate: string | null;
    acceptedAt: string | null;
    depositConfirmedAt: string | null;
    productionStartedAt: string | null;
    readyForPickupAt: string | null;
    pickupDeadlineAt: string | null;
    pickupScheduledAt: string | null;
    pickupNotes: string;
    filamentSupplierEta: string | null;
    completedAt: string | null;
    cancelledAt: string | null;
    cancellationReason: string;
    customerTrackingPath: string | null;
    privatePickupAddress: string;
    interacEmail: string;
  };
  payments: PaymentEntry[];
  paymentSummary: PaymentSummary;
  reservations: Array<{
    id: number;
    spoolId: number;
    spoolCode: string;
    location: string;
    materialCode: string;
    colourName: string;
    swatchHex: string;
    estimatedGrams: number;
    reservePercent: number;
    reservedGrams: number;
    status: string;
    riskLevel: string;
    createdAt: string;
    resolvedAt: string | null;
  }>;
  notifications: Array<{
    id: number;
    channel: string;
    recipientRole: string;
    recipientTarget: string;
    eventType: string;
    subject: string;
    status: string;
    errorMessage: string;
    createdAt: string;
  }>;
  events: Array<{
    id: number;
    fromStatus: string | null;
    toStatus: string;
    actorType: string;
    note: string;
    createdAt: string;
  }>;
}

export interface AdminPaymentsResponse {
  payments: PaymentEntry[];
  summary: {
    grossCollectedCents: number;
    totalRefundedCents: number;
    netCollectedCents: number;
  };
}

export interface AdminNotificationLog {
  id: number;
  quoteId: number | null;
  quoteNumber: string | null;
  channel: string;
  recipientRole: string;
  recipientTarget: string;
  eventType: string;
  subject: string;
  bodyPreview: string;
  status: string;
  providerMessageId: string;
  errorMessage: string;
  createdAt: string;
}

export interface AdminPushDevice {
  id: number;
  deviceLabel: string;
  endpointHost: string;
  lastSuccessAt: string | null;
  lastError: string;
  createdAt: string;
}

export interface AdminNotificationsResponse {
  providers: {
    brevoConfigured: boolean;
    brevoSenderEmail: string;
    adminNotificationEmailConfigured: boolean;
    ntfyConfigured: boolean;
    ntfyServerUrl: string;
    webPushConfigured: boolean;
    webPushPublicKey: string;
    webPushDeviceCount: number;
    brevoSentToday: number;
    brevoDailyLimit: number;
    brevoSoftCap: number;
  };
  pushDevices: AdminPushDevice[];
  logs: AdminNotificationLog[];
}

export type { PaymentEntryType, PaymentMethod, PaymentState, PaymentSummary };

export interface TrackedQuoteResponse {
  quoteNumber: string;
  status: OrderStatus;
  customerStatus: CustomerFriendlyStatus;
  customerName: string;
  customerEmailMasked: string;
  externalModelUrl: string | null;
  modelRepository: string | null;
  modelDescription: string;
  materials: Array<{ materialCode: string; colourName: string; productId?: number }>;
  quantity: number;
  dimensionsScale: string;
  intendedUse: string;
  qualityRequirement: string;
  isRush: boolean;
  pricingVersionNumber: number;
  estimate: QuoteCalculationResult | null;
  approvedQuote: (QuoteCalculationResult & { publicNote?: string; showFilamentBreakdown?: boolean; bambuStudioReviewed?: boolean }) | null;
  approvedAt: string | null;
  quoteExpiresAt: string | null;
  acceptedAt: string | null;
  depositConfirmedAt: string | null;
  readyForPickupAt: string | null;
  completedAt: string | null;
  depositInstructions: DepositInstructions | null;
  paymentSummary: PaymentSummary | null;
  paymentHistory: PublicPaymentHistoryItem[];
  pickupDetails: PickupDetails | null;
  filamentSupplierEta: string | null;
  bcDisclosure: BcDisclosure | null;
  customerTimeline: CustomerTimelineItem[];
  files: QuoteFileSummary[];
  createdAt: string;
  updatedAt: string;
}

export interface AdminUser {
  id: number;
  email: string;
  displayName: string;
  role: string;
}

export interface AdminDashboardResponse {
  counts: {
    totalQuotes: number;
    newRequests: number;
    awaitingReview: number;
    awaitingDeposit: number;
    awaitingFilament: number;
    inProduction: number;
    readyForPickup: number;
    overduePickup: number;
    outstandingBalanceCents: number;
    netCollectedCents: number;
    brevoSentToday: number;
    activePricingVersion: number;
    printerCount: number;
    activeSpoolCount: number;
    lowStockCount: number;
    activeReservationCount: number;
    totalPhysicalGrams: number;
    totalReservedGrams: number;
    unreconciledPrintJobs: number;
    monthlyRevenueCents: number;
    monthlyEstimatedProfitCents: number;
  };
  countsByStatus: Record<string, number>;
  printers: Array<{
    id: number;
    code: string;
    name: string;
    availabilityStatus: string;
    lastSyncAt: string | null;
    lastSyncStatus: string;
    syncVerifiedOnHardware: boolean;
    syncHealth: PrinterSyncHealthInfo;
    operatingHours: number;
  }>;
  lowStockSpools: Array<{
    id: number;
    spoolCode: string;
    materialCode: string;
    colourName: string;
    swatchHex: string;
    location: SpoolLocation;
    remainingG: number;
    reservedG: number;
    availableG: number;
  }>;
  recentQuotes: Array<{
    id: number;
    quoteNumber: string;
    status: OrderStatus;
    statusLabel: string;
    customerName: string;
    modelRepository: string | null;
    isRush: boolean;
    estimatedTotalCents: number | null;
    pricingVersionNumber: number;
    createdAt: string;
  }>;
}

export interface AdminQuoteListItem {
  id: number;
  quoteNumber: string;
  status: OrderStatus;
  statusLabel: string;
  customerName: string;
  customerEmail: string;
  modelRepository: string | null;
  externalModelUrl: string | null;
  quantity: number;
  isRush: boolean;
  estimatedTotalCents: number | null;
  estimatedDepositCents: number | null;
  pricingVersionNumber: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminPromoCodeItem {
  id: number;
  code: string;
  description: string;
  discountType: PromoDiscountType;
  discountPercent: number;
  discountFixedCents: number;
  friendsMaterialPercent: number;
  friendsMachineHourCents: number;
  friendsWaiveMinimum: boolean;
  isActive: boolean;
  maxUses: number | null;
  timesUsed: number;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminQuoteDetail {
  quote: {
    id: number;
    quoteNumber: string;
    status: OrderStatus;
    statusLabel: string;
    customerName: string;
    customerEmail: string;
    customerPhone: string;
    externalModelUrl: string | null;
    modelRepository: string | null;
    modelDescription: string;
    materials: Array<{ materialCode: string; colourName: string; productId?: number }>;
    quantity: number;
    dimensionsScale: string;
    intendedUse: string;
    qualityRequirement: string;
    notes: string;
    isRush: boolean;
    knownGrams: number | null;
    knownPrintMinutes: number | null;
    pricingVersionId: number;
    pricingVersionNumber: number;
    pricingSnapshot: PricingRules;
    promoCode?: string;
    promoSnapshot?: PromoRuleSnapshot | null;
    estimate: QuoteCalculationResult | null;
    reviewedInput: { input: QuoteCalculationInput; filamentProductIds?: Array<number | null> } | null;
    approvedQuote: (QuoteCalculationResult & { publicNote?: string; showFilamentBreakdown?: boolean; bambuStudioReviewed?: boolean }) | null;
    approvedAt: string | null;
    quoteExpiresAt: string | null;
    acceptedAt: string | null;
    assignedPrinterId: number | null;
    customerTrackingPath: string | null;
    adminNotes: string;
    ipRightsConfirmed: boolean;
    policyAccepted: boolean;
    consentRecordedAt: string;
    createdAt: string;
    updatedAt: string;
  };
  files: QuoteFileSummary[];
  slicerImports: Array<{
    id: number;
    sourceType: string;
    filename: string;
    confidence: number | null;
    extractedSummary: Record<string, unknown>;
    warnings: string[];
    createdAt: string;
  }>;
  events: Array<{
    id: number;
    fromStatus: string | null;
    toStatus: string;
    actorType: string;
    note: string;
    createdAt: string;
  }>;
  estimatedProfitability?: EstimatedJobProfitabilityResult | null;
}

export interface AdminPricingResponse {
  active: {
    id: number;
    versionNumber: number;
    rules: PricingRules;
    notes: string;
    createdAt: string;
  };
  history: Array<{
    id: number;
    versionNumber: number;
    notes: string;
    createdAt: string;
  }>;
}

export interface PrinterSyncHealthInfo {
  health: PrinterSyncHealth;
  ageMinutes: number | null;
  label: string;
}

export interface LoadedSpoolInfo {
  id: number;
  spoolCode: string;
  location: SpoolLocation;
  amsSlot: number | null;
  remainingG: number;
  reservedG: number;
  availableG: number;
  measurementSource: string;
  measurementReliability: number;
  rfidUid: string | null;
  colourName: string;
  materialCode: string;
  swatchHex: string;
}

export interface EnrichedTrayView {
  amsUnitIndex: number | null;
  trayId: number;
  slotIndex: number | null;
  location: SpoolLocation;
  isEmpty: boolean;
  rfidUid: string | null;
  trayType: string;
  subBrands: string;
  materialCode: string;
  colourHex: string;
  nominalWeightG: number | null;
  remainPercent: number | null;
  estimatedGrams: number | null;
  remainReliabilityNote: string;
  linkedSpoolId: number | null;
  linkedSpoolCode: string | null;
  linkedRemainingG: number | null;
  linkedReservedG: number | null;
  linkedMeasurementSource: string | null;
  linkedMeasurementReliability: number | null;
  measurementDecision:
    | 'empty'
    | 'updated'
    | 'created'
    | 'preserved_higher_reliability'
    | 'linked_no_weight'
    | 'unmatched';
}

export interface BambuLiveState {
  printerCode: string;
  reportedAt: string;
  isSimulated: boolean;
  firmwareVersion: string;
  gcodeState: string;
  availabilityStatus: string;
  remainEstimateEnabled: boolean;
  isAmsLite: boolean;
  progressPercent: number | null;
  remainingMinutes: number | null;
  nozzleTempC: number | null;
  bedTempC: number | null;
  chamberTempC: number | null;
  amsHumidityLevel: number | null;
  amsTempC: number | null;
  amsDryTimeMinutes: number | null;
  amsMapping: number[];
  trays: EnrichedTrayView[];
  activeJob: {
    externalJobKey: string;
    taskId: string;
    subtaskName: string;
    gcodeState: string;
    progressPercent: number | null;
    remainingMinutes: number | null;
    elapsedMinutes: number | null;
    estimatedGrams: number | null;
    amsMapping: number[];
  } | null;
}

export interface BridgeTokenItem {
  id: number;
  label: string;
  tokenPrefix: string;
  isActive: boolean;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface PrintJobItem {
  id: number;
  printerId: number;
  printerName: string;
  printerCode: string;
  quoteId: number | null;
  quoteNumber: string | null;
  spoolId: number | null;
  spoolCode: string | null;
  externalJobKey: string;
  subtaskName: string;
  jobType: 'unclassified' | 'business' | 'personal' | 'failed';
  gcodeState: string;
  progressPercent: number | null;
  estimatedGrams: number | null;
  actualGrams: number | null;
  wastedGrams: number | null;
  durationMinutes: number | null;
  isSimulated: boolean;
  filamentReconciled: boolean;
  hoursRecorded: boolean;
  deductionSkippedReason: string;
  notes: string;
  startedAt: string;
  completedAt: string | null;
  createdAt: string;
}

export type SimulateScenario =
  | 'ams_loaded'
  | 'spool_removed'
  | 'print_running'
  | 'print_completed'
  | 'print_failed'
  | 'stale_reading'
  | 'sync_error';

export interface SimulateSyncResponse {
  ok: true;
  scenario: SimulateScenario;
  status?: string;
  message?: string;
  printerCode?: string;
  isSimulated?: boolean;
  ignoredStale?: boolean;
  deduplicated?: boolean;
  reason?: string;
  spoolsMatched?: number;
  spoolsCreated?: number;
  spoolsUpdated?: number;
  spoolsRemoved?: number;
  spoolsPreservedHigherReliability?: number;
  unopenedArchived?: number;
  unmatchedSlots?: Array<{ location: SpoolLocation; slotIndex: number | null; materialCode: string; colourHex: string }>;
  jobEvent?: string | null;
  warnings?: string[];
}

export interface AdminPrinterInfo extends PublicPrinterInfo {
  id: number;
  manufacturer: string;
  wattsEstimate: number;
  purchaseCostCents: number;
  usefulHours: number;
  residualValueCents: number;
  operatingHours: number;
  availabilityStatus: string;
  firmwareVersion: string;
  lastSyncAt: string | null;
  lastSyncStatus: string;
  lastSyncError: string;
  syncVerifiedOnHardware: boolean;
  syncHealth: PrinterSyncHealthInfo;
  failedPrintCount: number;
  totalWastedGrams: number;
  liveState: BambuLiveState | null;
  loadedSpools: LoadedSpoolInfo[];
  unreconciledJobCount: number;
}

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // non-JSON response
  }

  if (!res.ok) {
    const message =
      typeof data === 'object' && data !== null && 'error' in data && typeof data.error === 'string'
        ? data.error
        : `Request failed (${res.status})`;
    const err = new Error(message) as Error & { status?: number; issues?: Record<string, string[]> };
    err.status = res.status;
    if (typeof data === 'object' && data !== null && 'issues' in data) {
      err.issues = (data as { issues: Record<string, string[]> }).issues;
    }
    throw err;
  }

  return data as T;
}

export const api = {
  getPublicConfig: () => apiRequest<PublicConfigResponse>('/api/public/config'),
  getPublicCatalogue: (params?: { material?: string; availability?: string; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.material) qs.set('material', params.material);
    if (params?.availability) qs.set('availability', params.availability);
    if (params?.q) qs.set('q', params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ pricingVersionNumber: number; count: number; items: PublicCatalogueItem[] }>(
      `/api/public/catalogue${suffix}`,
    );
  },
  validatePromoCode: (code: string) =>
    apiRequest<{
      valid: boolean;
      code: string;
      discountType: PromoDiscountType;
      summary: string;
    }>('/api/public/promo/validate', { method: 'POST', body: JSON.stringify({ code }) }),
  calculateEstimate: (input: QuoteCalculationInput & { promoCode?: string }) =>
    apiRequest<{
      pricingVersionNumber: number;
      estimate: QuoteCalculationResult;
      appliedPromo?: { code: string; summary: string } | null;
      promoError?: string | null;
      overallStockStatus?: 'in_stock' | 'insufficient_stock' | 'special_order';
      inventoryChecks?: InventoryCheckLine[];
    }>('/api/public/estimate', { method: 'POST', body: JSON.stringify(input) }),
  submitQuote: (payload: Record<string, unknown>) =>
    apiRequest<{
      quoteNumber: string;
      trackingToken: string;
      trackingPath: string;
      status: OrderStatus;
      customerStatus: CustomerFriendlyStatus;
      pricingVersionNumber: number;
      estimate: QuoteCalculationResult | null;
      attachmentsPending?: boolean;
    }>('/api/public/quotes', { method: 'POST', body: JSON.stringify(payload) }),
  finalizeQuoteSubmission: (
    trackingToken: string,
    payload: { expectedFileCount?: number; proceedWithoutMissingFiles?: boolean },
  ) =>
    apiRequest<{
      ok: boolean;
      uploadedCount: number;
      notified: boolean;
      alreadyNotified?: boolean;
    }>(`/api/public/quotes/${encodeURIComponent(trackingToken)}/finalize`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getTrackedQuote: (token: string) =>
    apiRequest<TrackedQuoteResponse>(`/api/public/quotes/${encodeURIComponent(token)}`),

  adminLogin: (email: string, password: string) =>
    apiRequest<{ user: AdminUser }>('/api/admin/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  adminLogout: () => apiRequest<{ ok: boolean }>('/api/admin/auth/logout', { method: 'POST' }),
  adminMe: () => apiRequest<{ user: AdminUser }>('/api/admin/auth/me'),
  getDashboard: () => apiRequest<AdminDashboardResponse>('/api/admin/dashboard'),
  listQuotes: (params?: { status?: string; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.q) qs.set('q', params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ quotes: AdminQuoteListItem[] }>(`/api/admin/quotes${suffix}`);
  },
  getQuoteDetail: (id: number) => apiRequest<AdminQuoteDetail>(`/api/admin/quotes/${id}`),
  updateQuote: (id: number, body: { status?: OrderStatus; adminNotes?: string }) =>
    apiRequest<{ ok: boolean; status: OrderStatus; statusLabel: string; adminNotes: string; updatedAt: string }>(
      `/api/admin/quotes/${id}`,
      { method: 'PATCH', body: JSON.stringify(body) },
    ),
  getPricing: () => apiRequest<AdminPricingResponse>('/api/admin/pricing'),
  savePricing: (rules: PricingRules, notes: string) =>
    apiRequest<{ active: AdminPricingResponse['active'] }>('/api/admin/pricing', {
      method: 'PUT',
      body: JSON.stringify({ rules, notes }),
    }),
  listPromoCodes: () => apiRequest<{ items: AdminPromoCodeItem[] }>('/api/admin/promo-codes'),
  createPromoCode: (payload: {
    code: string;
    description?: string;
    discountType: PromoDiscountType;
    discountPercent?: number;
    discountFixedCents?: number;
    friendsMaterialPercent?: number;
    friendsMachineHourCents?: number;
    friendsWaiveMinimum?: boolean;
    isActive?: boolean;
    maxUses?: number | null;
    expiresAt?: string | null;
  }) =>
    apiRequest<{ item: AdminPromoCodeItem }>('/api/admin/promo-codes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updatePromoCode: (
    id: number,
    payload: {
      description?: string;
      discountType?: PromoDiscountType;
      discountPercent?: number;
      discountFixedCents?: number;
      friendsMaterialPercent?: number;
      friendsMachineHourCents?: number;
      friendsWaiveMinimum?: boolean;
      isActive?: boolean;
      maxUses?: number | null;
      expiresAt?: string | null;
    },
  ) =>
    apiRequest<{ item: AdminPromoCodeItem }>(`/api/admin/promo-codes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deletePromoCode: (id: number) =>
    apiRequest<{ ok: boolean; id: number }>(`/api/admin/promo-codes/${id}`, {
      method: 'DELETE',
    }),
  getSettings: () => apiRequest<{ settings: BusinessSettings }>('/api/admin/settings'),
  saveSettings: (settings: BusinessSettings) =>
    apiRequest<{ settings: BusinessSettings; updatedAt: string }>('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),
  getPrinters: () => apiRequest<{ printers: AdminPrinterInfo[] }>('/api/admin/printers'),

  // Stage 2: Catalogue, Spools, Adjustments, Bulk Import & Atomic Reservations
  listAdminCatalogue: (params?: { material?: string; manufacturer?: string; stocked?: boolean; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.material) qs.set('material', params.material);
    if (params?.manufacturer) qs.set('manufacturer', params.manufacturer);
    if (params?.stocked) qs.set('stocked', '1');
    if (params?.q) qs.set('q', params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ count: number; manufacturers: string[]; products: AdminCatalogueProduct[] }>(
      `/api/admin/catalogue${suffix}`,
    );
  },
  createCatalogueProduct: (body: Record<string, unknown>) =>
    apiRequest<{ ok: boolean; id: number }>('/api/admin/catalogue', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateCatalogueProduct: (id: number, body: Record<string, unknown>) =>
    apiRequest<{ ok: boolean; id: number; updatedAt: string }>(`/api/admin/catalogue/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  previewCatalogueImport: (rows: Record<string, unknown>[]) =>
    apiRequest<ImportPreviewResponse>('/api/admin/catalogue/import/preview', {
      method: 'POST',
      body: JSON.stringify({ rows }),
    }),
  commitCatalogueImport: (rows: Record<string, unknown>[], duplicateStrategy: 'skip' | 'update') =>
    apiRequest<{ ok: boolean; created: number; updated: number; skipped: number }>(
      '/api/admin/catalogue/import/commit',
      { method: 'POST', body: JSON.stringify({ rows, duplicateStrategy }) },
    ),

  listSpools: (params?: { material?: string; location?: string; status?: string; lowStock?: boolean; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.material) qs.set('material', params.material);
    if (params?.location) qs.set('location', params.location);
    if (params?.status) qs.set('status', params.status);
    if (params?.lowStock) qs.set('lowStock', '1');
    if (params?.q) qs.set('q', params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ count: number; spools: AdminSpool[] }>(`/api/admin/spools${suffix}`);
  },
  createSpool: (body: Record<string, unknown>) =>
    apiRequest<{ ok: boolean; id: number; spoolCode: string }>('/api/admin/spools', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getSpoolDetail: (id: number) =>
    apiRequest<{
      spool: AdminSpool;
      adjustments: SpoolAdjustmentEntry[];
      reservations: Array<{
        id: number;
        orderReference: string;
        quoteId: number | null;
        estimatedGrams: number;
        reservePercent: number;
        reservedGrams: number;
        status: string;
        riskLevel: string;
        notes: string;
        createdAt: string;
        resolvedAt: string | null;
      }>;
    }>(`/api/admin/spools/${id}`),
  updateSpool: (id: number, body: Record<string, unknown>) =>
    apiRequest<{ ok: boolean; id: number }>(`/api/admin/spools/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  adjustSpool: (id: number, body: Record<string, unknown>) =>
    apiRequest<{
      ok: boolean;
      spoolId: number;
      previousG: number;
      remainingG: number;
      reservedG: number;
      availableG: number;
      overReserved: boolean;
      deltaG: number;
      status: SpoolStatus;
    }>(`/api/admin/spools/${id}/adjust`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  previewSpoolImport: (rows: Record<string, unknown>[]) =>
    apiRequest<ImportPreviewResponse>('/api/admin/inventory/import/preview', {
      method: 'POST',
      body: JSON.stringify({ rows }),
    }),
  commitSpoolImport: (
    rows: Record<string, unknown>[],
    duplicateStrategy: 'skip' | 'update',
    createMissingProducts = true,
  ) =>
    apiRequest<{ ok: boolean; created: number; updated: number; skipped: number }>(
      '/api/admin/inventory/import/commit',
      { method: 'POST', body: JSON.stringify({ rows, duplicateStrategy, createMissingProducts }) },
    ),

  listReservations: (params?: { status?: string; quoteId?: number; spoolId?: number }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.quoteId) qs.set('quoteId', String(params.quoteId));
    if (params?.spoolId) qs.set('spoolId', String(params.spoolId));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ reservations: AdminReservation[] }>(`/api/admin/reservations${suffix}`);
  },
  planAllocation: (body: {
    productId: number;
    estimatedGrams: number;
    reservePercent?: number;
    allowMultiSpoolSwap?: boolean;
  }) =>
    apiRequest<AllocationPlanResponse>('/api/admin/reservations/plan', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  createReservations: (body: Record<string, unknown>) =>
    apiRequest<{ ok: boolean; ids: number[] }>('/api/admin/reservations', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  resolveReservation: (
    id: number,
    body: { action: 'consume' | 'release' | 'cancel'; actualConsumedGrams?: number; reason?: string },
  ) =>
    apiRequest<{ ok: boolean; id: number; status: string; consumedGrams?: number; remainingG?: number }>(
      `/api/admin/reservations/${id}`,
      { method: 'PATCH', body: JSON.stringify(body) },
    ),

  // Stage 3: Private File Uploads, Workbench Recalculation & Quote Approval
  uploadQuoteFile: async (
    trackingToken: string,
    file: File,
    dimensions?: ModelDimensions | null,
  ): Promise<{ file: QuoteFileSummary }> => {
    const form = new FormData();
    form.append('file', file);
    if (dimensions) {
      form.append('dimensionsJson', JSON.stringify(dimensions));
    }
    const res = await fetch(`/api/public/quotes/${encodeURIComponent(trackingToken)}/files`, {
      method: 'POST',
      credentials: 'same-origin',
      body: form,
    });
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      // non-JSON
    }
    if (!res.ok) {
      const msg =
        typeof data === 'object' && data !== null && 'error' in data && typeof data.error === 'string'
          ? data.error
          : `Upload failed (${res.status})`;
      throw new Error(msg);
    }
    return data as { file: QuoteFileSummary };
  },
  acceptQuote: (trackingToken: string, body: { approvedAt: string; acceptedTerms: true; customerNote?: string }) =>
    apiRequest<{
      ok: boolean;
      status: OrderStatus;
      customerStatus: CustomerFriendlyStatus;
      acceptedAt: string;
      approvedQuote: QuoteCalculationResult & { publicNote?: string };
      depositInstructions: DepositInstructions;
    }>(`/api/public/quotes/${encodeURIComponent(trackingToken)}/accept`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  downloadQuoteFileBytes: async (quoteId: number, fileId: number): Promise<Uint8Array> => {
    const res = await fetch(`/api/admin/quotes/${quoteId}/files/${fileId}/download`, {
      credentials: 'same-origin',
    });
    if (!res.ok) {
      throw new Error(`Failed to download file (${res.status}).`);
    }
    return new Uint8Array(await res.arrayBuffer());
  },
  deleteQuoteFile: (quoteId: number, fileId: number) =>
    apiRequest<{ ok: boolean; id: number }>(`/api/admin/quotes/${quoteId}/files/${fileId}`, {
      method: 'DELETE',
    }),
  cleanupExpiredFiles: () =>
    apiRequest<{ ok: boolean; deletedCount: number; failedCount: number; remainingCount: number }>('/api/admin/files/cleanup-expired', {
      method: 'POST',
    }),
  recalculateQuote: (
    quoteId: number,
    body: {
      input: QuoteCalculationInput;
      assignedPrinterId?: number | null;
      saveAsPrepared?: boolean;
      filamentProductIds?: Array<number | null>;
      promoCode?: string | null;
      slicerImport?: {
        sourceType: 'sliced_3mf' | 'unsliced_3mf' | 'gcode' | 'screenshot_ocr' | 'manual';
        filename?: string;
        confidence?: number | null;
        extractedSummary?: Record<string, unknown>;
        warnings?: string[];
      };
    },
  ) =>
    apiRequest<{
      pricingVersionNumber: number;
      status: OrderStatus;
      statusLabel: string;
      result: QuoteCalculationResult;
      inventoryChecks: InventoryCheckLine[];
      overallStockStatus: 'in_stock' | 'insufficient_stock' | 'special_order';
      printerCompatibility: PrinterCompatibilityResult[];
      estimatedProfitability?: EstimatedJobProfitabilityResult | null;
    }>(`/api/admin/quotes/${quoteId}/recalculate`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  approveQuote: (
    quoteId: number,
    body: {
      input?: QuoteCalculationInput;
      assignedPrinterId?: number | null;
      filamentProductIds?: Array<number | null>;
      promoCode?: string | null;
      expiryDays?: number;
      publicNote?: string;
      showFilamentBreakdown?: boolean;
      allowProcurementExceedsTotal?: boolean;
      bambuStudioReviewed?: boolean;
    },
  ) =>
    apiRequest<{
      ok: boolean;
      id: number;
      quoteNumber: string;
      status: OrderStatus;
      statusLabel: string;
      approvedAt: string;
      quoteExpiresAt: string;
      approvedQuote: QuoteCalculationResult & { publicNote?: string; showFilamentBreakdown?: boolean; bambuStudioReviewed?: boolean };
      overallStockStatus?: 'in_stock' | 'insufficient_stock' | 'special_order';
      inventoryChecks?: InventoryCheckLine[];
      estimatedProfitability?: EstimatedJobProfitabilityResult | null;
    }>(`/api/admin/quotes/${quoteId}/approve`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  setQuoteBreakdownVisibility: (quoteId: number, showFilamentBreakdown: boolean) =>
    apiRequest<{
      ok: boolean;
      id: number;
      showFilamentBreakdown: boolean;
      approvedQuote: QuoteCalculationResult & { publicNote?: string; showFilamentBreakdown?: boolean; bambuStudioReviewed?: boolean };
    }>(`/api/admin/quotes/${quoteId}/breakdown-visibility`, {
      method: 'PATCH',
      body: JSON.stringify({ showFilamentBreakdown }),
    }),

  // Stage 4: Orders, Interac e-Transfer Payments, Privacy-Gated Pickup & Notifications
  requestPickupWindow: (trackingToken: string, body: { preferredWindow: string; note?: string }) =>
    apiRequest<{ ok: boolean; scheduledAt: string }>(
      `/api/public/quotes/${encodeURIComponent(trackingToken)}/pickup-request`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  listOrders: (params?: { view?: string; status?: string; printerId?: number; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.view) qs.set('view', params.view);
    if (params?.status) qs.set('status', params.status);
    if (params?.printerId) qs.set('printerId', String(params.printerId));
    if (params?.q) qs.set('q', params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<AdminOrdersResponse>(`/api/admin/orders${suffix}`);
  },
  getOrderDetail: (id: number) => apiRequest<AdminOrderDetail>(`/api/admin/orders/${id}`),
  recordOrderPayment: (
    orderId: number,
    body: {
      entryType: PaymentEntryType;
      method: PaymentMethod;
      amountCents: number;
      referenceCode?: string;
      payerName?: string;
      notes?: string;
      receivedAt?: string;
      autoConfirmDeposit?: boolean;
      autoReserveFilament?: boolean;
      markRefunded?: boolean;
    },
  ) =>
    apiRequest<{
      ok: boolean;
      paymentId: number;
      status: OrderStatus;
      statusLabel: string;
      paymentSummary: PaymentSummary;
      payments: PaymentEntry[];
      reservationResult: {
        alreadyReserved: boolean;
        reservedCount: number;
        totalReservedGrams: number;
        warnings: string[];
        allocations: Array<{ spoolId: number; spoolCode: string; grams: number }>;
      } | null;
      notificationStatus: string | null;
    }>(`/api/admin/orders/${orderId}/payments`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  transitionOrder: (
    orderId: number,
    body: {
      toStatus: OrderStatus;
      assignedPrinterId?: number | null;
      filamentSupplierEta?: string;
      pickupNotes?: string;
      pickupScheduledAt?: string;
      cancellationReason?: string;
      note?: string;
      consumeReservations?: boolean;
      actualConsumedGrams?: number;
      wastedGrams?: number;
      notifyCustomer?: boolean;
      allowUnpaidBalance?: boolean;
    },
  ) =>
    apiRequest<{
      ok: boolean;
      id: number;
      status: OrderStatus;
      statusLabel: string;
      pickupDeadlineAt: string | null;
      filamentSummary: Record<string, unknown> | null;
      notificationStatus: string | null;
    }>(`/api/admin/orders/${orderId}/transition`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  reserveOrderFilament: (
    orderId: number,
    body?: { reservePercent?: number; riskLevel?: 'standard' | 'high_risk' | 'custom'; notes?: string },
  ) =>
    apiRequest<{
      ok: boolean;
      alreadyReserved: boolean;
      reservedCount: number;
      totalReservedGrams: number;
      warnings: string[];
      allocations: Array<{ spoolId: number; spoolCode: string; grams: number }>;
    }>(`/api/admin/orders/${orderId}/reserve-filament`, {
      method: 'POST',
      body: JSON.stringify(body ?? {}),
    }),
  sendOrderNotification: (
    orderId: number,
    body: {
      eventType:
        | 'quote_ready'
        | 'deposit_confirmed'
        | 'filament_ordered'
        | 'order_delayed'
        | 'ready_for_pickup'
        | 'pickup_reminder'
        | 'uncollected_reminder'
        | 'order_completed';
      customNote?: string;
      force?: boolean;
    },
  ) =>
    apiRequest<{ ok: boolean; status: string; logId: number; error?: string }>(
      `/api/admin/orders/${orderId}/notify`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  listPayments: () => apiRequest<AdminPaymentsResponse>('/api/admin/payments'),
  listNotifications: () => apiRequest<AdminNotificationsResponse>('/api/admin/notifications'),
  sendTestNotification: (body: { channel: 'email' | 'push' | 'both'; toEmail?: string }) =>
    apiRequest<{ ok: boolean; results: Record<string, { status: string; logId: number; error?: string }> }>(
      '/api/admin/notifications/test',
      { method: 'POST', body: JSON.stringify(body) },
    ),
  subscribeWebPush: (body: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    deviceLabel?: string;
  }) =>
    apiRequest<{ ok: boolean; id: number; deviceLabel: string }>(
      '/api/admin/notifications/push-subscriptions',
      { method: 'POST', body: JSON.stringify(body) },
    ),
  unsubscribeWebPush: (endpoint: string) =>
    apiRequest<{ ok: boolean }>('/api/admin/notifications/push-subscriptions/unsubscribe', {
      method: 'POST',
      body: JSON.stringify({ endpoint }),
    }),
  deletePushDevice: (id: number) =>
    apiRequest<{ ok: boolean }>(`/api/admin/notifications/push-subscriptions/${id}`, {
      method: 'DELETE',
    }),

  // Stage 5: Bambu Lab Read-Only Sync, Bridge Tokens, Simulator & Print Job Reconciliation
  updatePrinter: (
    id: number,
    body: {
      availabilityStatus?: string;
      notes?: string;
      amsModel?: string | null;
      wattsEstimate?: number;
      operatingHours?: number;
      purchaseCostCents?: number;
      usefulHours?: number;
      residualValueCents?: number;
    },
  ) =>
    apiRequest<{ ok: boolean; id: number; updatedAt: string }>(`/api/admin/printers/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  listBridgeTokens: () => apiRequest<{ tokens: BridgeTokenItem[] }>('/api/admin/sync/tokens'),
  createBridgeToken: (label: string) =>
    apiRequest<{ token: BridgeTokenItem; plaintextToken: string }>('/api/admin/sync/tokens', {
      method: 'POST',
      body: JSON.stringify({ label }),
    }),
  revokeBridgeToken: (id: number) =>
    apiRequest<{ ok: boolean; id: number }>(`/api/admin/sync/tokens/${id}`, { method: 'DELETE' }),
  simulateBambuSync: (printerCode: string, scenario: SimulateScenario) =>
    apiRequest<SimulateSyncResponse>('/api/admin/sync/simulate', {
      method: 'POST',
      body: JSON.stringify({ printerCode, scenario }),
    }),
  linkPrinterSlot: (
    printerId: number,
    body: { spoolId: number; location?: SpoolLocation; amsSlot?: number | null },
  ) =>
    apiRequest<{ ok: boolean; spoolCode: string; location: SpoolLocation; amsSlot: number | null }>(
      `/api/admin/printers/${printerId}/link-slot`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  listPrintJobs: (filter: 'all' | 'unreconciled' | 'business' | 'personal' | 'failed' = 'all') =>
    apiRequest<{ jobs: PrintJobItem[] }>(`/api/admin/print-jobs?filter=${encodeURIComponent(filter)}`),
  createManualPrintJob: (body: {
    printerId: number;
    subtaskName: string;
    classification: 'business' | 'personal' | 'failed';
    quoteId?: number | null;
    spoolId?: number | null;
    grams?: number;
    durationMinutes: number;
    notes?: string;
  }) =>
    apiRequest<{ ok: boolean; externalJobKey: string; deductionSkippedReason: string }>(
      '/api/admin/print-jobs',
      { method: 'POST', body: JSON.stringify(body) },
    ),
  reconcilePrintJob: (
    id: number,
    body: {
      classification: 'business' | 'personal' | 'failed';
      quoteId?: number | null;
      spoolId?: number | null;
      grams?: number;
      actualDurationMinutes?: number;
      skipFilamentDeduction?: boolean;
      notes?: string;
    },
  ) =>
    apiRequest<{
      ok: boolean;
      id: number;
      jobType: string;
      filamentReconciled: boolean;
      deductionSkippedReason: string;
      grams: number;
    }>(`/api/admin/print-jobs/${id}/reconcile`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // Stage 6: Operating Expenses, Maintenance, Labour & Financial/Tax Reports
  listExpenses: (params?: { category?: string; startDate?: string; endDate?: string; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.category) qs.set('category', params.category);
    if (params?.startDate) qs.set('startDate', params.startDate);
    if (params?.endDate) qs.set('endDate', params.endDate);
    if (params?.q) qs.set('q', params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{
      expenses: AdminExpense[];
      summary: {
        count: number;
        totalAmountCents: number;
        totalTaxCents: number;
        totalWithTaxCents: number;
        byCategory: Record<string, number>;
      };
    }>(`/api/admin/expenses${suffix}`);
  },
  createExpense: (body: {
    expenseDate: string;
    category: ExpenseCategory;
    vendor?: string;
    description: string;
    amountCents: number;
    taxCents?: number;
    paymentMethod?: ExpensePaymentMethod;
    printerId?: number | null;
    quoteId?: number | null;
    spoolId?: number | null;
    receiptReference?: string;
    isDeductible?: boolean;
    notes?: string;
  }) => apiRequest<{ ok: boolean; id: number }>('/api/admin/expenses', { method: 'POST', body: JSON.stringify(body) }),
  updateExpense: (id: number, body: Record<string, unknown>) =>
    apiRequest<{ ok: boolean; id: number; updatedAt: string }>(`/api/admin/expenses/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteExpense: (id: number) =>
    apiRequest<{ ok: boolean; id: number }>(`/api/admin/expenses/${id}`, { method: 'DELETE' }),
  listMaintenance: (params?: { printerId?: number }) => {
    const qs = new URLSearchParams();
    if (params?.printerId) qs.set('printerId', String(params.printerId));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ logs: AdminMaintenanceLog[]; summary: { count: number; totalCostCents: number } }>(
      `/api/admin/maintenance${suffix}`,
    );
  },
  createMaintenance: (body: {
    printerId: number;
    performedAt: string;
    componentType: MaintenanceComponentType;
    title: string;
    costCents?: number;
    printerHoursAtService?: number | null;
    recordExpense?: boolean;
    vendor?: string;
    paymentMethod?: ExpensePaymentMethod;
    receiptReference?: string;
    notes?: string;
  }) =>
    apiRequest<{ ok: boolean; id: number; expenseId: number | null }>('/api/admin/maintenance', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  deleteMaintenance: (id: number, deleteExpense = false) =>
    apiRequest<{ ok: boolean; id: number }>(
      `/api/admin/maintenance/${id}${deleteExpense ? '?deleteExpense=1' : ''}`,
      { method: 'DELETE' },
    ),
  listLabour: (params?: { quoteId?: number }) => {
    const qs = new URLSearchParams();
    if (params?.quoteId) qs.set('quoteId', String(params.quoteId));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{
      logs: AdminLabourLog[];
      summary: { count: number; businessMinutes: number; businessCostCents: number; personalMinutes: number };
    }>(`/api/admin/labour${suffix}`);
  },
  createLabour: (body: {
    quoteId?: number | null;
    printerId?: number | null;
    workDate: string;
    taskType: LabourTaskType;
    minutes: number;
    hourlyRateCents?: number;
    isPersonal?: boolean;
    notes?: string;
  }) =>
    apiRequest<{ ok: boolean; id: number; hourlyRateCents: number; costCents: number }>('/api/admin/labour', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  deleteLabour: (id: number) =>
    apiRequest<{ ok: boolean; id: number }>(`/api/admin/labour/${id}`, { method: 'DELETE' }),
  getOrderProfitability: (orderId: number) =>
    apiRequest<OrderProfitabilityResponse>(`/api/admin/orders/${orderId}/profitability`),
  getFinancialReport: (params: { period: ReportPeriod; startDate?: string; endDate?: string }) => {
    const qs = new URLSearchParams({ period: params.period });
    if (params.startDate) qs.set('startDate', params.startDate);
    if (params.endDate) qs.set('endDate', params.endDate);
    return apiRequest<AdminReportSummaryResponse>(`/api/admin/reports/summary?${qs.toString()}`);
  },
  // Stage 7: Security Safeguards, Backup/Verify & Password Rotation
  getSecurityStatus: () =>
    apiRequest<AdminSecurityStatusResponse>('/api/admin/security/status'),
  exportBackupJson: async (): Promise<{ blob: Blob; filename: string }> => {
    const res = await fetch('/api/admin/backup/export', { credentials: 'include' });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || `Backup export failed (${res.status}).`);
    }
    const cd = res.headers.get('content-disposition') ?? '';
    const match = /filename="([^"]+)"/i.exec(cd);
    const filename = match?.[1] ?? `cv3dp-backup-${new Date().toISOString().slice(0, 10)}.json`;
    return { blob: await res.blob(), filename };
  },
  verifyBackupJson: async (rawJsonText: string): Promise<AdminBackupVerifyResponse> => {
    const res = await fetch('/api/admin/backup/verify', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: rawJsonText,
    });
    const data = (await res.json().catch(() => ({}))) as AdminBackupVerifyResponse & { error?: string };
    if (!res.ok && typeof data.valid !== 'boolean') {
      throw new Error(data.error || `Backup verification failed (${res.status}).`);
    }
    return data;
  },
  changeAdminPassword: (body: { currentPassword: string; newPassword: string }) =>
    apiRequest<{ ok: boolean; message: string }>('/api/admin/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};

export interface AdminExpense {
  id: number;
  expenseDate: string;
  category: ExpenseCategory;
  categoryLabel: string;
  vendor: string;
  description: string;
  amountCents: number;
  taxCents: number;
  totalCents: number;
  currency: string;
  paymentMethod: ExpensePaymentMethod;
  paymentMethodLabel: string;
  printerId: number | null;
  printerName: string | null;
  quoteId: number | null;
  quoteNumber: string | null;
  spoolId: number | null;
  spoolCode: string | null;
  receiptReference: string;
  isDeductible: boolean;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminMaintenanceLog {
  id: number;
  printerId: number;
  printerName: string;
  printerCode: string;
  performedAt: string;
  componentType: MaintenanceComponentType;
  componentLabel: string;
  title: string;
  costCents: number;
  printerHoursAtService: number | null;
  expenseId: number | null;
  notes: string;
  createdAt: string;
}

export interface AdminLabourLog {
  id: number;
  quoteId: number | null;
  quoteNumber: string | null;
  printerId: number | null;
  printerName: string | null;
  workDate: string;
  taskType: LabourTaskType;
  taskLabel: string;
  minutes: number;
  hourlyRateCents: number;
  costCents: number;
  isPersonal: boolean;
  notes: string;
  createdAt: string;
}

export interface OrderProfitabilityResponse {
  orderId: number;
  quoteNumber: string;
  status: string;
  printerName: string | null;
  depreciationPerHourCents: number;
  consumedGrams: number;
  wastedGrams: number;
  estimated: EstimatedJobProfitabilityResult;
  realized: RealizedPeriodProfitabilityResult;
  labourLogs: Array<{
    id: number;
    workDate: string;
    taskType: LabourTaskType;
    taskLabel: string;
    minutes: number;
    hourlyRateCents: number;
    costCents: number;
    isPersonal: boolean;
    notes: string;
  }>;
}

export interface AdminReportSummaryResponse {
  dateRange: ReportDateRange;
  financeSettings: FinanceSettings;
  revenueAndDeposits: {
    completedOrderCount: number;
    completedOrderRevenueCents: number;
    depositsHeldOrderCount: number;
    depositsHeldCents: number;
    grossCashCollectedCents: number;
    refundsCents: number;
    netCashCollectedCents: number;
    outstandingBalancesCents: number;
  };
  estimatedSummary: {
    revenueCents: number;
    materialActualCostCents: number;
    materialRetailCostCents: number;
    electricityCostCents: number;
    depreciationCostCents: number;
    failedPrintContingencyPercent: number;
    failedPrintContingencyCents: number;
    labourCostCents: number;
    estimatedEconomicProfitCents: number;
  };
  realizedSummary: RealizedPeriodProfitabilityResult;
  personalPrinting: {
    printCount: number;
    gramsUsed: number;
    estimatedRetailCostCents: number;
    labourMinutes: number;
    revenueCents: number;
  };
  revenueByMaterial: Array<{
    materialCode: string;
    orderCount: number;
    grams: number;
    revenueCents: number;
  }>;
  revenueByPrinter: Array<{
    printerId: number;
    printerCode: string;
    printerName: string;
    orderCount: number;
    revenueCents: number;
    totalOperatingHours: number;
    periodBusinessHours: number;
    periodJobCount: number;
    periodFailedCount: number;
    failureRatePercent: number;
    wastedGrams: number;
    electricityCostCents: number;
    depreciationCostCents: number;
    depreciationPerHourCents: number;
    maintenanceCostCents: number;
    estimatedProfitCents: number;
  }>;
  revenueByOrderType: {
    standard: { count: number; revenueCents: number };
    rush: { count: number; revenueCents: number };
    specialOrder: { count: number; revenueCents: number };
    customCad: { count: number; revenueCents: number };
  };
  inventoryValuation: {
    activeSpoolCount: number;
    totalPhysicalGrams: number;
    totalReservedGrams: number;
    totalAvailableGrams: number;
    purchaseCostValueCents: number;
    retailReplacementValueCents: number;
  };
  taxThresholds: TaxThresholdsReport;
  bookkeeping: {
    orders: Array<Record<string, unknown>>;
    payments: Array<Record<string, unknown>>;
    expenses: AdminExpense[];
    maintenance: Array<Record<string, unknown>>;
    labour: Array<Record<string, unknown>>;
    inventory: Array<Record<string, unknown>>;
  };
}

export interface AdminSecurityStatusResponse {
  environment: string;
  storageProvider: string;
  turnstileEnabled: boolean;
  turnstileBypassActive: boolean;
  brevoConfigured: boolean;
  brevoSentToday: number;
  brevoDailyLimit: number;
  brevoSoftCap: number;
  ntfyConfigured: boolean;
  sessionSecretConfigured: boolean;
  activeAdminSessions: number;
  expiredFileCount: number;
  lastBackupExportAt: string | null;
  tableRowCounts: Record<string, number>;
  zeroBillingSafeguards: Array<{ id: string; label: string; active: boolean }>;
}

export interface AdminBackupVerifyResponse {
  valid: boolean;
  checksumMatch: boolean;
  schemaVersion: number | null;
  exportedAt: string | null;
  checksumSha256?: string;
  tableCounts: Record<string, number>;
  missingTables: string[];
  unexpectedSecretsFound: string[];
  warnings: string[];
}
