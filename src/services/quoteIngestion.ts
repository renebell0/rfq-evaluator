import { computeCanonicalHash } from '../domain/fingerprint.ts';
import { extractQuoteLocally } from '../domain/localExtractor.ts';
import type {
  ExtractedQuoteData,
  ExtractionMethod,
  RawQuoteInput,
} from '../domain/types.ts';

export interface IngestibleQuoteRecord {
  input: RawQuoteInput;
  extracted: ExtractedQuoteData;
  extractionMethod: ExtractionMethod;
  canonicalHash: string;
}

export interface QuoteIngestionResult extends IngestibleQuoteRecord {
  isDuplicate: boolean;
  duplicateOfLabel: string | null;
  fallbackReason: string | null;
}

interface EdgeExtractResponse {
  mode?: 'AI_EDGE' | 'LOCAL_FALLBACK';
  reason?: string;
  extracted?: ExtractedQuoteData | null;
}

const EDGE_TIMEOUT_MS = 8500;

/**
 * Ingests a free-text quote:
 * 1. Computes canonical SHA-256 fingerprint before any network call.
 * 2. If an identical canonical hash already exists, skips /api/extract ($0 AI cost).
 * 3. Otherwise calls POST /api/extract with timeout and transparent fallback to extractQuoteLocally.
 */
export async function ingestQuoteText(params: {
  id: string;
  label: string;
  rawText: string;
  receivedAt: string;
  existingRecords: IngestibleQuoteRecord[];
}): Promise<QuoteIngestionResult> {
  const { id, label, rawText, receivedAt, existingRecords } = params;
  const canonicalHash = await computeCanonicalHash(rawText);

  const input: RawQuoteInput = {
    id,
    label: label.trim() || 'Cotización',
    rawText,
    receivedAt,
  };

  const existingMatch = existingRecords.find(
    (record) => record.canonicalHash === canonicalHash,
  );

  if (existingMatch) {
    return {
      input,
      extracted: existingMatch.extracted,
      extractionMethod: 'LOCAL_FALLBACK',
      canonicalHash,
      isDuplicate: true,
      duplicateOfLabel: existingMatch.input.label,
      fallbackReason:
        'Duplicado detectado por huella canónica SHA-256 previa (omitiendo /api/extract).',
    };
  }

  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => controller.abort(), EDGE_TIMEOUT_MS);

  try {
    const response = await fetch('/api/extract', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ rawText }),
      signal: controller.signal,
    });

    if (response.ok) {
      const data = (await response.json()) as EdgeExtractResponse;
      if (data.mode === 'AI_EDGE' && data.extracted) {
        return {
          input,
          extracted: data.extracted,
          extractionMethod: 'AI_EDGE',
          canonicalHash,
          isDuplicate: false,
          duplicateOfLabel: null,
          fallbackReason: null,
        };
      }

      const reason =
        data.reason ?? 'Edge API devolvió LOCAL_FALLBACK; usando parser determinista local.';
      return {
        input,
        extracted: extractQuoteLocally(rawText),
        extractionMethod: 'LOCAL_FALLBACK',
        canonicalHash,
        isDuplicate: false,
        duplicateOfLabel: null,
        fallbackReason: reason,
      };
    }

    return {
      input,
      extracted: extractQuoteLocally(rawText),
      extractionMethod: 'LOCAL_FALLBACK',
      canonicalHash,
      isDuplicate: false,
      duplicateOfLabel: null,
      fallbackReason: `Edge API HTTP ${response.status}; usando parser determinista local.`,
    };
  } catch (error) {
    const message =
      error instanceof Error && error.name === 'AbortError'
        ? 'Timeout de Edge API (8.5s); usando parser determinista local.'
        : 'Endpoint /api/extract no disponible; usando parser determinista local.';

    return {
      input,
      extracted: extractQuoteLocally(rawText),
      extractionMethod: 'LOCAL_FALLBACK',
      canonicalHash,
      isDuplicate: false,
      duplicateOfLabel: null,
      fallbackReason: message,
    };
  } finally {
    globalThis.clearTimeout(timeoutId);
  }
}
