import type {
  BusinessSettings,
  OrderStatus,
  PricingRules,
  PublicBusinessSettings,
  QuoteCalculationInput,
  QuoteCalculationResult,
  CustomerFriendlyStatus,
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
    liveSpoolInventoryEnabled: boolean;
    turnstileEnabled: boolean;
    turnstileSiteKey: string;
  };
}

export interface TrackedQuoteResponse {
  quoteNumber: string;
  status: OrderStatus;
  customerStatus: CustomerFriendlyStatus;
  customerName: string;
  customerEmailMasked: string;
  externalModelUrl: string | null;
  modelRepository: string | null;
  modelDescription: string;
  materials: Array<{ materialCode: string; colourName: string }>;
  quantity: number;
  dimensionsScale: string;
  intendedUse: string;
  qualityRequirement: string;
  isRush: boolean;
  pricingVersionNumber: number;
  estimate: QuoteCalculationResult | null;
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
    activePricingVersion: number;
    printerCount: number;
  };
  countsByStatus: Record<string, number>;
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
    materials: Array<{ materialCode: string; colourName: string }>;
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
    estimate: QuoteCalculationResult | null;
    adminNotes: string;
    ipRightsConfirmed: boolean;
    policyAccepted: boolean;
    consentRecordedAt: string;
    createdAt: string;
    updatedAt: string;
  };
  events: Array<{
    id: number;
    fromStatus: string | null;
    toStatus: string;
    actorType: string;
    note: string;
    createdAt: string;
  }>;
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

export interface AdminPrinterInfo extends PublicPrinterInfo {
  id: number;
  manufacturer: string;
  wattsEstimate: number;
  purchaseCostCents: number;
  usefulHours: number;
  residualValueCents: number;
  operatingHours: number;
  availabilityStatus: string;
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
  calculateEstimate: (input: QuoteCalculationInput) =>
    apiRequest<{ pricingVersionNumber: number; estimate: QuoteCalculationResult }>(
      '/api/public/estimate',
      { method: 'POST', body: JSON.stringify(input) },
    ),
  submitQuote: (payload: Record<string, unknown>) =>
    apiRequest<{
      quoteNumber: string;
      trackingToken: string;
      trackingPath: string;
      status: OrderStatus;
      customerStatus: CustomerFriendlyStatus;
      pricingVersionNumber: number;
      estimate: QuoteCalculationResult | null;
    }>('/api/public/quotes', { method: 'POST', body: JSON.stringify(payload) }),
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
  getSettings: () => apiRequest<{ settings: BusinessSettings }>('/api/admin/settings'),
  saveSettings: (settings: BusinessSettings) =>
    apiRequest<{ settings: BusinessSettings; updatedAt: string }>('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),
  getPrinters: () => apiRequest<{ printers: AdminPrinterInfo[] }>('/api/admin/printers'),
};
