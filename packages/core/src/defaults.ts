export interface MaterialRateRule {
  code: string;
  name: string;
  ratePer100gCents: number;
  machineHourRateOverrideCents: number | null;
  requiresEnclosure: boolean;
  amsCompatible: boolean;
  description: string;
  active: boolean;
}

export interface PricingRules {
  currency: 'CAD';
  materials: MaterialRateRule[];
  machineHourRateCents: number;
  minimumOrderCents: number;
  cadDesignHourlyCents: number;
  finishingHourlyCents: number;
  rushSurchargePercent: number;
  inventoryReservePercent: number;
  standardDepositPercent: number;
  standardDepositMinCents: number;
  specialOrderDepositPercent: number;
  cadDepositPercent: number;
  rushDepositPercent: number;
  gstEnabled: boolean;
  gstRatePercent: number;
  pstEnabled: boolean;
  pstRatePercent: number;
  inStockMinDays: number;
  inStockMaxDays: number;
  insufficientStockMinDays: number;
  insufficientStockMaxDays: number;
  specialOrderMinDays: number;
  specialOrderMaxDays: number;
}

export interface PolicyEntry {
  slug: string;
  title: string;
  content: string;
}

export interface NotificationTemplate {
  eventType:
    | 'quote_requested'
    | 'quote_ready'
    | 'deposit_confirmed'
    | 'filament_ordered'
    | 'order_delayed'
    | 'ready_for_pickup'
    | 'pickup_reminder'
    | 'order_completed';
  subject: string;
  body: string;
}

export interface NotificationSettings {
  customerEmailEnabled: boolean;
  adminEmailEnabled: boolean;
  adminPushEnabled: boolean;
  pickupReminderDays: number;
  templates: NotificationTemplate[];
}

export interface FinanceSettings {
  electricityRateCentsPerKwh: number;
  labourHourlyRateCents: number;
  failedPrintContingencyPercent: number;
  defaultFilamentReplacementCentsPerKg: number;
  pstSmallSellerWarningCents: number;
  pstSmallSellerThresholdCents: number;
  gstSmallSupplierWarningCents: number;
  gstSmallSupplierThresholdCents: number;
}

export interface BusinessSettings {
  businessName: string;
  tagline: string;
  publicPickupArea: string;
  contactEmail: string;
  contactPhone: string;
  /** Admin-only: never returned in GET /api/public/config */
  privatePickupAddress: string;
  /** Admin-only: revealed only after quote acceptance / deposit stage */
  interacEmail: string;
  eTransferInstructionsTemplate: string;
  pickupDeadlineDays: number;
  policies: PolicyEntry[];
  /** Admin-only: notification toggles and email templates */
  notifications?: NotificationSettings;
  /** Admin-only: operating costs, labour, failure contingency, and tax thresholds */
  finance?: FinanceSettings;
}

export interface PublicBusinessSettings {
  businessName: string;
  tagline: string;
  publicPickupArea: string;
  contactEmail: string;
  contactPhone: string;
  pickupDeadlineDays: number;
  policies: PolicyEntry[];
}

export interface PrinterSeed {
  code: string;
  name: string;
  manufacturer: string;
  model: string;
  buildVolumeSingleX: number;
  buildVolumeSingleY: number;
  buildVolumeSingleZ: number;
  buildVolumeDualX: number | null;
  buildVolumeDualY: number | null;
  buildVolumeDualZ: number | null;
  isEnclosed: boolean;
  maxNozzleTempC: number;
  maxChamberTempC: number;
  amsModel: string | null;
  supportedMaterials: string[];
  wattsEstimate: number;
  purchaseCostCents: number;
  usefulHours: number;
  residualValueCents: number;
  notes: string;
}

export const DEFAULT_MATERIALS: MaterialRateRule[] = [
  {
    code: 'PLA_BASIC',
    name: 'PLA Basic',
    ratePer100gCents: 1200,
    machineHourRateOverrideCents: null,
    requiresEnclosure: false,
    amsCompatible: true,
    description: 'Reliable everyday filament for prototypes, organizers, decor, and light-duty parts.',
    active: true,
  },
  {
    code: 'PLA_MATTE',
    name: 'PLA Matte',
    ratePer100gCents: 1200,
    machineHourRateOverrideCents: null,
    requiresEnclosure: false,
    amsCompatible: true,
    description: 'Low-sheen matte finish that hides layer lines nicely for display pieces and gifts.',
    active: true,
  },
  {
    code: 'PLA_SILK',
    name: 'PLA Silk',
    ratePer100gCents: 1500,
    machineHourRateOverrideCents: null,
    requiresEnclosure: false,
    amsCompatible: true,
    description: 'Glossy metallic-like sheen for decorative items, trophies, and eye-catching accents.',
    active: true,
  },
  {
    code: 'PETG_BASIC_HF',
    name: 'PETG Basic / HF',
    ratePer100gCents: 1200,
    machineHourRateOverrideCents: null,
    requiresEnclosure: false,
    amsCompatible: true,
    description: 'Tougher and more heat/moisture resistant than PLA; great for brackets and functional prints.',
    active: true,
  },
  {
    code: 'PETG_TRANSLUCENT',
    name: 'PETG Translucent',
    ratePer100gCents: 1500,
    machineHourRateOverrideCents: null,
    requiresEnclosure: false,
    amsCompatible: true,
    description: 'Light-diffusing translucent PETG suitable for shades, covers, and durable accents.',
    active: true,
  },
  {
    code: 'ABS',
    name: 'ABS',
    ratePer100gCents: 1400,
    machineHourRateOverrideCents: null,
    requiresEnclosure: true,
    amsCompatible: true,
    description: 'Impact- and heat-resistant engineering plastic printed in our enclosed X2D chamber.',
    active: true,
  },
  {
    code: 'ASA',
    name: 'ASA',
    ratePer100gCents: 1600,
    machineHourRateOverrideCents: null,
    requiresEnclosure: true,
    amsCompatible: true,
    description: 'UV- and weather-resistant outdoor filament ideal for Comox Valley exterior hardware.',
    active: true,
  },
  {
    code: 'PLA_CF',
    name: 'PLA-CF',
    ratePer100gCents: 2000,
    machineHourRateOverrideCents: null,
    requiresEnclosure: false,
    amsCompatible: true,
    description: 'Carbon-fibre reinforced PLA with stiffer walls and a textured matte dark finish.',
    active: true,
  },
  {
    code: 'PETG_CF',
    name: 'PETG-CF',
    ratePer100gCents: 2200,
    machineHourRateOverrideCents: null,
    requiresEnclosure: true,
    amsCompatible: true,
    description: 'Rigid carbon-fibre reinforced PETG combining durability, mild heat resistance, and stiffness.',
    active: true,
  },
  {
    code: 'TPU',
    name: 'TPU',
    ratePer100gCents: 2500,
    machineHourRateOverrideCents: null,
    requiresEnclosure: false,
    amsCompatible: false,
    description: 'Flexible rubber-like filament for gaskets, bumpers, straps, and shock-absorbing parts.',
    active: true,
  },
  {
    code: 'PC',
    name: 'PC',
    ratePer100gCents: 2500,
    machineHourRateOverrideCents: null,
    requiresEnclosure: true,
    amsCompatible: true,
    description: 'High-strength polycarbonate with high heat deflection; printed enclosed on X2D.',
    active: true,
  },
  {
    code: 'PA_CF',
    name: 'PA-CF',
    ratePer100gCents: 4500,
    machineHourRateOverrideCents: null,
    requiresEnclosure: true,
    amsCompatible: false,
    description: 'Carbon-fibre nylon for demanding mechanical fixtures, jigs, and high-heat functional parts.',
    active: true,
  },
];

export const DEFAULT_PRICING_RULES: PricingRules = {
  currency: 'CAD',
  materials: DEFAULT_MATERIALS,
  machineHourRateCents: 200,
  minimumOrderCents: 1500,
  cadDesignHourlyCents: 5000,
  finishingHourlyCents: 3000,
  rushSurchargePercent: 50,
  inventoryReservePercent: 15,
  standardDepositPercent: 25,
  standardDepositMinCents: 500,
  specialOrderDepositPercent: 50,
  cadDepositPercent: 50,
  rushDepositPercent: 100,
  gstEnabled: false,
  gstRatePercent: 5,
  pstEnabled: false,
  pstRatePercent: 7,
  inStockMinDays: 1,
  inStockMaxDays: 3,
  insufficientStockMinDays: 5,
  insufficientStockMaxDays: 14,
  specialOrderMinDays: 7,
  specialOrderMaxDays: 14,
};

export const DEFAULT_POLICIES: PolicyEntry[] = [
  {
    slug: 'terms',
    title: 'Terms of Service',
    content:
      'All instant estimates are non-binding approximations. A binding quote is issued only after we review your model and confirm print data. We print customer-supplied models and do not offer custom 3D modelling or CAD design. We reserve the right to decline unsafe, unlawful, or unsuitable print requests.',
  },
  {
    slug: 'deposits',
    title: 'Deposits & Interac e-Transfer',
    content:
      'Standard prints require a deposit of 25% or $5 CAD (whichever is greater). Special-order filament orders require 50% or the procurement cost (whichever is greater). Rush orders require 100%. Deposits are credited toward your total, with the balance due at pickup via Interac e-Transfer or arranged method. Production begins only after deposit receipt is confirmed.',
  },
  {
    slug: 'cancellations-refunds',
    title: 'Cancellations & Refunds (BC Consumer Protection)',
    content:
      'Orders cancelled before printing starts or special-order filament is purchased receive a full refund of the deposit. Once custom fabrication has started or non-returnable filament has been ordered specifically for your job, deposits may be non-refundable to cover actual costs incurred. In accordance with British Columbia consumer protection law, if we cannot supply your order within 30 days of the agreed supply date, you may cancel before pickup for a full refund.',
  },
  {
    slug: 'pickup',
    title: 'Local Pickup (No Shipping)',
    content:
      'All orders are local pickup only in Courtenay / Comox Valley, BC — we do not offer shipping. For privacy, exact pickup instructions are shared once your print is ready for pickup. Please collect completed orders within 14 days unless alternate arrangements are agreed.',
  },
  {
    slug: 'print-quality',
    title: 'Print Quality & Tolerances',
    content:
      'FDM 3D prints naturally exhibit fine layer lines and minor seam or support marks. Dimensional tolerances are generally within ±0.2 mm to ±0.4 mm depending on geometry and material. Let us know if a part requires tight mating clearances before we slice.',
  },
  {
    slug: 'intellectual-property',
    title: 'Intellectual Property & Acceptable Use',
    content:
      'Comox Valley 3D Printing operates strictly as a local fabrication service for customer-supplied files and links. By submitting a model or link from MakerWorld, Printables, Thingiverse, or elsewhere, you confirm you hold the necessary rights or licence to have it printed and accept responsibility for compliance with applicable copyright, trademark, and licence terms. We reserve the right to decline any request, and we do not accept safety-critical aircraft, automotive, medical, firearm, or load-bearing structural parts requiring engineering certification.',
  },
  {
    slug: 'privacy',
    title: 'Privacy & File Handling',
    content:
      'Your contact information, model links, and project notes are kept strictly private and used solely to quote, produce, and coordinate pickup for your order. Customer models are never published or shared with third parties.',
  },
];

export const DEFAULT_NOTIFICATION_TEMPLATES: NotificationTemplate[] = [
  {
    eventType: 'quote_requested',
    subject: 'Quote Request Received — {{QUOTE_NUMBER}}',
    body:
      'Hi {{CUSTOMER_NAME}},\n\nThanks for reaching out to {{BUSINESS_NAME}}! We received your quote request ({{QUOTE_NUMBER}}) and will review it and confirm the print data shortly.\n\nTrack your request anytime (no account needed):\n{{TRACKING_URL}}\n\nNote: Quotes and local Courtenay pickup are always free.',
  },
  {
    eventType: 'quote_ready',
    subject: 'Your Reviewed Quote Is Ready — {{QUOTE_NUMBER}}',
    body:
      'Hi {{CUSTOMER_NAME}},\n\nWe reviewed and sliced your model for {{QUOTE_NUMBER}}.\nTotal: {{TOTAL}} CAD\nRequired Deposit: {{DEPOSIT}} CAD\n\nReview the full breakdown and accept your quote here:\n{{TRACKING_URL}}\n\n{{CUSTOM_NOTE}}',
  },
  {
    eventType: 'deposit_confirmed',
    subject: 'Deposit Confirmed — {{QUOTE_NUMBER}}',
    body:
      'Hi {{CUSTOMER_NAME}},\n\nThank you! We confirmed receipt of your Interac e-Transfer deposit for {{QUOTE_NUMBER}}.\nRemaining balance at pickup: {{BALANCE}} CAD.\n\nTrack production progress:\n{{TRACKING_URL}}',
  },
  {
    eventType: 'filament_ordered',
    subject: 'Special-Order Filament Ordered — {{QUOTE_NUMBER}}',
    body:
      'Hi {{CUSTOMER_NAME}},\n\nWe ordered the filament required for {{QUOTE_NUMBER}}.\nEstimated filament arrival: {{FILAMENT_ETA}}.\n\nTrack status:\n{{TRACKING_URL}}\n\n{{CUSTOM_NOTE}}',
  },
  {
    eventType: 'order_delayed',
    subject: 'Schedule Update for Order {{QUOTE_NUMBER}}',
    body:
      'Hi {{CUSTOMER_NAME}},\n\nHere is a quick update on your order {{QUOTE_NUMBER}}.\n{{CUSTOM_NOTE}}\n\nIf you have any questions or would like to discuss options under BC consumer protection rules, reply to this email or check your tracking page:\n{{TRACKING_URL}}',
  },
  {
    eventType: 'ready_for_pickup',
    subject: 'Your 3D Print Is Ready for Pickup — {{QUOTE_NUMBER}}',
    body:
      'Hi {{CUSTOMER_NAME}},\n\nYour order {{QUOTE_NUMBER}} passed quality inspection and is ready for local pickup!\n\nPickup Address: {{PICKUP_ADDRESS}}\nBalance Due at Pickup: {{BALANCE}} CAD\nPlease pick up by: {{PICKUP_DEADLINE}}\n{{CUSTOM_NOTE}}\n\nSuggest a pickup window here:\n{{TRACKING_URL}}',
  },
  {
    eventType: 'pickup_reminder',
    subject: 'Friendly Pickup Reminder — {{QUOTE_NUMBER}}',
    body:
      'Hi {{CUSTOMER_NAME}},\n\nJust a friendly reminder that your completed order {{QUOTE_NUMBER}} is ready for pickup.\n\nPickup Address: {{PICKUP_ADDRESS}}\nBalance Due: {{BALANCE}} CAD\nPickup Deadline: {{PICKUP_DEADLINE}}\n{{CUSTOM_NOTE}}\n\nArrange a pickup time:\n{{TRACKING_URL}}',
  },
  {
    eventType: 'order_completed',
    subject: 'Order Complete — Thank You! ({{QUOTE_NUMBER}})',
    body:
      'Hi {{CUSTOMER_NAME}},\n\nYour order {{QUOTE_NUMBER}} is marked complete. Thank you for supporting local 3D printing in the Comox Valley!\n\nView your receipt summary:\n{{TRACKING_URL}}',
  },
];

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  customerEmailEnabled: true,
  adminEmailEnabled: true,
  adminPushEnabled: true,
  pickupReminderDays: 7,
  templates: DEFAULT_NOTIFICATION_TEMPLATES,
};

export const DEFAULT_FINANCE_SETTINGS: FinanceSettings = {
  electricityRateCentsPerKwh: 15,
  labourHourlyRateCents: 3000,
  failedPrintContingencyPercent: 15,
  defaultFilamentReplacementCentsPerKg: 2599,
  pstSmallSellerWarningCents: 800000,
  pstSmallSellerThresholdCents: 1000000,
  gstSmallSupplierWarningCents: 2500000,
  gstSmallSupplierThresholdCents: 3000000,
};

export const DEFAULT_BUSINESS_SETTINGS: BusinessSettings = {
  businessName: 'Comox Valley 3D Printing',
  tagline: 'Precision custom 3D printing right here in Courtenay, BC — honest pricing, dual-nozzle quality, local pickup.',
  publicPickupArea: 'Courtenay, BC (Comox Valley)',
  contactEmail: 'ddavey6@icloud.com',
  contactPhone: '',
  privatePickupAddress: 'Configure private pickup address in Admin Settings (never shown publicly).',
  interacEmail: 'configure-etransfer@example.invalid',
  eTransferInstructionsTemplate:
    'Send Interac e-Transfer for {{AMOUNT}} to {{INTERAC_EMAIL}} and include your quote/order number ({{REFERENCE}}) in the message field.',
  pickupDeadlineDays: 14,
  policies: DEFAULT_POLICIES,
  notifications: DEFAULT_NOTIFICATION_SETTINGS,
  finance: DEFAULT_FINANCE_SETTINGS,
};

export const DEFAULT_PRINTERS: PrinterSeed[] = [
  {
    code: 'X2D',
    name: 'Bambu Lab X2D',
    manufacturer: 'Bambu Lab',
    model: 'X2D (Dual-Nozzle)',
    buildVolumeSingleX: 256,
    buildVolumeSingleY: 256,
    buildVolumeSingleZ: 260,
    buildVolumeDualX: 235.5,
    buildVolumeDualY: 256,
    buildVolumeDualZ: 256,
    isEnclosed: true,
    maxNozzleTempC: 300,
    maxChamberTempC: 65,
    amsModel: 'AMS 2 Pro',
    supportedMaterials: [
      'PLA_BASIC',
      'PLA_MATTE',
      'PLA_SILK',
      'PETG_BASIC_HF',
      'PETG_TRANSLUCENT',
      'ABS',
      'ASA',
      'PLA_CF',
      'PETG_CF',
      'TPU',
      'PC',
      'PA_CF',
    ],
    wattsEstimate: 220,
    purchaseCostCents: 135000,
    usefulHours: 3000,
    residualValueCents: 20000,
    notes: 'Primary enclosed dual-nozzle printer with 65 °C active chamber heating and AMS 2 Pro. Dual nozzles reduce multi-colour purge waste and support-interface wear.',
  },
  {
    code: 'A1_MINI',
    name: 'Bambu Lab A1 Mini',
    manufacturer: 'Bambu Lab',
    model: 'A1 Mini',
    buildVolumeSingleX: 180,
    buildVolumeSingleY: 180,
    buildVolumeSingleZ: 180,
    buildVolumeDualX: null,
    buildVolumeDualY: null,
    buildVolumeDualZ: null,
    isEnclosed: false,
    maxNozzleTempC: 300,
    maxChamberTempC: 0,
    amsModel: null,
    supportedMaterials: ['PLA_BASIC', 'PLA_MATTE', 'PLA_SILK', 'PETG_BASIC_HF', 'PETG_TRANSLUCENT', 'TPU'],
    wattsEstimate: 85,
    purchaseCostCents: 35000,
    usefulHours: 2500,
    residualValueCents: 5000,
    notes: 'Fast open-frame printer ideal for smaller PLA, PETG, and flexible TPU jobs.',
  },
];

export function toPublicBusinessSettings(settings: BusinessSettings): PublicBusinessSettings {
  return {
    businessName: settings.businessName,
    tagline: settings.tagline,
    publicPickupArea: settings.publicPickupArea,
    contactEmail: settings.contactEmail,
    contactPhone: settings.contactPhone,
    pickupDeadlineDays: settings.pickupDeadlineDays,
    policies: settings.policies,
  };
}
