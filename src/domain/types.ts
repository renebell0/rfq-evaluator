export type PowerUnit = 'kW' | 'kVA';

export type PowerRatingRegime = 'COP' | 'PRP' | 'ESP' | 'LTP' | 'UNKNOWN';

export type CurrencyCode = 'USD' | 'EUR' | 'GBP';

export type ExtractionMethod = 'AI_EDGE' | 'LOCAL_FALLBACK';

export type ValidationStatus =
  | 'VALID'
  | 'VALID_WITH_GAPS'
  | 'NON_COMPARABLE_RATING'
  | 'BELOW_MIN_POWER'
  | 'INCOMPLETE_DATA'
  | 'DUPLICATE_EXCLUDED';

export interface RfqParameters {
  minPowerKw: number;
  eurToUsdRate: number;
  gbpToUsdRate: number;
  requiredUnit: 'kW';
  requiredRegime: 'COP';
}

export const DEFAULT_RFQ_PARAMETERS: RfqParameters = {
  minPowerKw: 1200,
  eurToUsdRate: 1.1,
  gbpToUsdRate: 1.27,
  requiredUnit: 'kW',
  requiredRegime: 'COP',
};

export interface ExtractedQuoteData {
  supplierName: string | null;
  quoteCode: string | null;
  modelName: string | null;
  powerValue: number | null;
  powerUnit: PowerUnit | null;
  ratingRegime: PowerRatingRegime;
  priceAmount: number | null;
  currency: CurrencyCode | null;
  warrantyMonths: number | null;
  deliveryWeeks: number | null;
  sourceExcerpt: string;
}

export interface RawQuoteInput {
  id: string;
  label: string;
  rawText: string;
  receivedAt: string;
}

export interface EvaluatedQuote {
  id: string;
  label: string;
  rawText: string;
  receivedAt: string;
  extractionMethod: ExtractionMethod;
  canonicalHash: string;
  duplicateOfId: string | null;
  duplicateOfLabel: string | null;
  extracted: ExtractedQuoteData;
  normalizedUsd: number | null;
  status: ValidationStatus;
  statusReason: string;
  gaps: string[];
  isComparable: boolean;
  rank: number | null;
}

export interface RfiDraft {
  id: string;
  quoteId: string;
  supplierLabel: string;
  supplierName: string;
  subject: string;
  body: string;
  gaps: string[];
  sendLocked: true;
  lastEditedAt: string | null;
  copiedAt: string | null;
}

export type AuditEventType =
  | 'BASE_LOADED'
  | 'QUOTE_INGESTED'
  | 'DUPLICATE_DETECTED'
  | 'PARAMS_UPDATED'
  | 'RFI_EDITED'
  | 'RFI_COPIED'
  | 'REPORT_EXPORTED';

export interface AuditEvent {
  id: string;
  timestamp: string;
  type: AuditEventType;
  summary: string;
  details?: string;
}
