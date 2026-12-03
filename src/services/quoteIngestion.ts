import {
  computeCanonicalHash,
  computeFieldsFingerprint,
  textsAreNearDuplicates,
} from '../domain/fingerprint.ts';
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

/** How a duplicate was detected: exact text hash, or extracted-fields match (forward / re-send, I-3). */
export type DuplicateKind = 'TEXT' | 'FIELDS';

export interface QuoteIngestionResult extends IngestibleQuoteRecord {
  isDuplicate: boolean;
  duplicateKind: DuplicateKind | null;
  duplicateOfLabel: string | null;
  fallbackReason: string | null;
}

export interface BatchQuoteItem {
  id: string;
  label: string;
  rawText: string;
  receivedAt: string;
}

export interface BatchIngestionOptions {
  useEdgeApi?: boolean;
  concurrency?: number;
  batchSize?: number;
  onProgress?: (processed: number, total: number) => void;
}

export interface BatchIngestionSummary {
  results: QuoteIngestionResult[];
  ingestedCount: number;
  duplicateCount: number;
  /** Subset of duplicateCount detected by extracted-fields match (forwards), not by text hash. */
  fieldsDuplicateCount: number;
  aiEdgeCount: number;
  localFallbackCount: number;
}

/**
 * Finds a previously ingested record that the given extraction identifies as
 * the same quote by FIELDS (I-3): identical fields fingerprint AND near-
 * duplicate body text. Returns null when there is no such record.
 */
function findFieldsDuplicate(
  extracted: ExtractedQuoteData,
  rawText: string,
  candidates: IngestibleQuoteRecord[],
): IngestibleQuoteRecord | null {
  const fingerprint = computeFieldsFingerprint(extracted);
  if (fingerprint === null) {
    return null;
  }
  for (const record of candidates) {
    if (computeFieldsFingerprint(record.extracted) !== fingerprint) {
      continue;
    }
    if (textsAreNearDuplicates(rawText, record.input.rawText)) {
      return record;
    }
  }
  return null;
}

interface EdgeExtractResponse {
  mode?: 'AI_EDGE' | 'LOCAL_FALLBACK';
  reason?: string;
  extracted?: ExtractedQuoteData | null;
}

const EDGE_TIMEOUT_MS = 8500;
const DEFAULT_BATCH_SIZE = 50;
const DEFAULT_CONCURRENCY = 4;

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, 0);
  });
}

async function extractViaEdgeWithFallback(
  rawText: string,
): Promise<{
  extracted: ExtractedQuoteData;
  extractionMethod: ExtractionMethod;
  fallbackReason: string | null;
}> {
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
          extracted: data.extracted,
          extractionMethod: 'AI_EDGE',
          fallbackReason: null,
        };
      }

      return {
        extracted: extractQuoteLocally(rawText),
        extractionMethod: 'LOCAL_FALLBACK',
        fallbackReason:
          data.reason ??
          'Edge API devolvió LOCAL_FALLBACK; usando parser determinista local.',
      };
    }

    return {
      extracted: extractQuoteLocally(rawText),
      extractionMethod: 'LOCAL_FALLBACK',
      fallbackReason: `Edge API HTTP ${response.status}; usando parser determinista local.`,
    };
  } catch (error) {
    const message =
      error instanceof Error && error.name === 'AbortError'
        ? 'Timeout de Edge API (8.5s); usando parser determinista local.'
        : 'Endpoint /api/extract no disponible; usando parser determinista local.';

    return {
      extracted: extractQuoteLocally(rawText),
      extractionMethod: 'LOCAL_FALLBACK',
      fallbackReason: message,
    };
  } finally {
    globalThis.clearTimeout(timeoutId);
  }
}

/**
 * Ingests a single free-text quote:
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
      duplicateKind: 'TEXT',
      duplicateOfLabel: existingMatch.input.label,
      fallbackReason:
        'Duplicado detectado por huella canónica SHA-256 previa (omitiendo /api/extract).',
    };
  }

  const extraction = await extractViaEdgeWithFallback(rawText);

  // Casi-duplicado (I-3): el texto difiere (reenvío con líneas añadidas)
  // pero los campos extraídos y el cuerpo coinciden con una oferta previa.
  const fieldsMatch = findFieldsDuplicate(
    extraction.extracted,
    rawText,
    existingRecords,
  );
  if (fieldsMatch) {
    return {
      input,
      extracted: fieldsMatch.extracted,
      extractionMethod: extraction.extractionMethod,
      canonicalHash,
      isDuplicate: true,
      duplicateKind: 'FIELDS',
      duplicateOfLabel: fieldsMatch.input.label,
      fallbackReason: `Duplicado por campos de ${fieldsMatch.input.label}: campos extraídos coincidentes y cuerpo equivalente pese a huella de texto distinta (reenvío).`,
    };
  }

  return {
    input,
    extracted: extraction.extracted,
    extractionMethod: extraction.extractionMethod,
    canonicalHash,
    isDuplicate: false,
    duplicateKind: null,
    duplicateOfLabel: null,
    fallbackReason: extraction.fallbackReason,
  };
}

/**
 * High-throughput batch ingestion for 100-5,000+ quotes:
 * - O(1) duplicate lookup via Map<canonicalHash, IngestibleQuoteRecord>
 * - Processes in chunks of 50 with main-thread yield (setTimeout(..., 0))
 * - Defaults `useEdgeApi` to false for batches > 10, or bounded concurrency (4) for small batches.
 */
export async function ingestQuotesBatch(
  items: BatchQuoteItem[],
  existingRecords: IngestibleQuoteRecord[],
  options: BatchIngestionOptions = {},
): Promise<BatchIngestionSummary> {
  const total = items.length;
  const batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
  const useEdgeApi = options.useEdgeApi ?? total <= 10;
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY);

  const seenByHash = new Map<string, IngestibleQuoteRecord>();
  for (const record of existingRecords) {
    if (!seenByHash.has(record.canonicalHash)) {
      seenByHash.set(record.canonicalHash, record);
    }
  }

  // Fields-fingerprint index (I-3): fingerprint -> records with that
  // fingerprint, so near-duplicate lookup stays O(1) amortized and the
  // text-overlap check only runs against same-fingerprint candidates.
  const seenByFields = new Map<string, IngestibleQuoteRecord[]>();
  const registerFieldsRecord = (record: IngestibleQuoteRecord) => {
    const fingerprint = computeFieldsFingerprint(record.extracted);
    if (fingerprint === null) {
      return;
    }
    const entries = seenByFields.get(fingerprint) ?? [];
    entries.push(record);
    seenByFields.set(fingerprint, entries);
  };
  for (const record of existingRecords) {
    registerFieldsRecord(record);
  }
  const findBatchFieldsDuplicate = (
    extracted: ExtractedQuoteData,
    rawText: string,
  ): IngestibleQuoteRecord | null => {
    const fingerprint = computeFieldsFingerprint(extracted);
    if (fingerprint === null) {
      return null;
    }
    for (const record of seenByFields.get(fingerprint) ?? []) {
      if (textsAreNearDuplicates(rawText, record.input.rawText)) {
        return record;
      }
    }
    return null;
  };

  const results: QuoteIngestionResult[] = [];
  let ingestedCount = 0;
  let duplicateCount = 0;
  let fieldsDuplicateCount = 0;
  let aiEdgeCount = 0;
  let localFallbackCount = 0;

  for (let start = 0; start < total; start += batchSize) {
    const chunk = items.slice(start, start + batchSize);

    // Compute canonical hashes in parallel for the chunk
    const hashedChunk = await Promise.all(
      chunk.map(async (item) => ({
        item,
        canonicalHash: await computeCanonicalHash(item.rawText),
      })),
    );

    const uniquePending: Array<{
      indexInChunk: number;
      item: BatchQuoteItem;
      canonicalHash: string;
    }> = [];
    const chunkResults = new Array<QuoteIngestionResult>(chunk.length);

    for (let i = 0; i < hashedChunk.length; i++) {
      const { item, canonicalHash } = hashedChunk[i];
      const input: RawQuoteInput = {
        id: item.id,
        label: item.label.trim() || 'Cotización',
        rawText: item.rawText,
        receivedAt: item.receivedAt,
      };

      const existing = seenByHash.get(canonicalHash);
      if (existing) {
        duplicateCount += 1;
        chunkResults[i] = {
          input,
          extracted: existing.extracted,
          extractionMethod: 'LOCAL_FALLBACK',
          canonicalHash,
          isDuplicate: true,
          duplicateKind: 'TEXT',
          duplicateOfLabel: existing.input.label,
          fallbackReason:
            'Duplicado detectado por huella canónica SHA-256 (O(1) Map).',
        };
        continue;
      }

      // Casi-duplicado (I-3) dentro del lote o contra registros previos:
      // se compara con la extracción local determinista del candidato.
      const localExtracted = extractQuoteLocally(item.rawText);
      const fieldsMatch = findBatchFieldsDuplicate(localExtracted, item.rawText);
      if (fieldsMatch) {
        duplicateCount += 1;
        fieldsDuplicateCount += 1;
        // Point this text hash at the original so an exact copy of the
        // forward is later caught by the text path against the original.
        seenByHash.set(canonicalHash, fieldsMatch);
        chunkResults[i] = {
          input,
          extracted: fieldsMatch.extracted,
          extractionMethod: 'LOCAL_FALLBACK',
          canonicalHash,
          isDuplicate: true,
          duplicateKind: 'FIELDS',
          duplicateOfLabel: fieldsMatch.input.label,
          fallbackReason: `Duplicado por campos de ${fieldsMatch.input.label}: campos extraídos coincidentes y cuerpo equivalente pese a huella de texto distinta (reenvío, lote).`,
        };
      } else {
        // Reserve hash immediately so duplicates within the same chunk are caught
        const placeholder: IngestibleQuoteRecord = {
          input,
          extracted: localExtracted,
          extractionMethod: 'LOCAL_FALLBACK',
          canonicalHash,
        };
        seenByHash.set(canonicalHash, placeholder);
        registerFieldsRecord(placeholder);
        uniquePending.push({ indexInChunk: i, item, canonicalHash });
      }
    }

    if (useEdgeApi && uniquePending.length > 0) {
      let cursor = 0;
      const workerCount = Math.min(concurrency, uniquePending.length);
      const workers = Array.from({ length: workerCount }, async () => {
        while (cursor < uniquePending.length) {
          const currentIndex = cursor;
          cursor += 1;
          const entry = uniquePending[currentIndex];
          const extraction = await extractViaEdgeWithFallback(entry.item.rawText);
          const input: RawQuoteInput = {
            id: entry.item.id,
            label: entry.item.label.trim() || 'Cotización',
            rawText: entry.item.rawText,
            receivedAt: entry.item.receivedAt,
          };
          const record: QuoteIngestionResult = {
            input,
            extracted: extraction.extracted,
            extractionMethod: extraction.extractionMethod,
            canonicalHash: entry.canonicalHash,
            isDuplicate: false,
            duplicateKind: null,
            duplicateOfLabel: null,
            fallbackReason: extraction.fallbackReason,
          };
          seenByHash.set(entry.canonicalHash, record);
          chunkResults[entry.indexInChunk] = record;
          ingestedCount += 1;
          if (extraction.extractionMethod === 'AI_EDGE') {
            aiEdgeCount += 1;
          } else {
            localFallbackCount += 1;
          }
        }
      });
      await Promise.all(workers);
    } else {
      for (const entry of uniquePending) {
        const reserved = seenByHash.get(entry.canonicalHash)!;
        chunkResults[entry.indexInChunk] = {
          ...reserved,
          isDuplicate: false,
          duplicateKind: null,
          duplicateOfLabel: null,
          fallbackReason: null,
        };
        ingestedCount += 1;
        localFallbackCount += 1;
      }
    }

    results.push(...chunkResults);
    options.onProgress?.(Math.min(start + chunk.length, total), total);

    if (start + batchSize < total) {
      await yieldToMainThread();
    }
  }

  return {
    results,
    ingestedCount,
    duplicateCount,
    fieldsDuplicateCount,
    aiEdgeCount,
    localFallbackCount,
  };
}
