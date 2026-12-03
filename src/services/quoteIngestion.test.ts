import { describe, expect, it } from 'vitest';
import { extractQuoteLocally } from '../domain/localExtractor.ts';
import { computeCanonicalHash } from '../domain/fingerprint.ts';
import {
  ingestQuoteText,
  ingestQuotesBatch,
  type IngestibleQuoteRecord,
} from './quoteIngestion.ts';

const ORIGINAL_TEXT = `De: Laura Méndez <ventas@genpower.com>
Asunto: Cotización generador

Estimados:

Nuestra oferta: equipo GP-1350 de 1.350 kW COP, apto para operación continua en planta. El precio es USD 198.000. Plazo de entrega: 3 semanas. Garantía: 12 meses. Quedamos atentos a sus comentarios y a disposición para una visita técnica sin cargo.

Saludos cordiales,
Laura Méndez
GenPower S.A.`;

const FORWARDED_TEXT = `----- Mensaje reenviado por J. Pérez el 03/12/2026 -----
${ORIGINAL_TEXT}`;

const OTHER_TEXT = `De: Carlos Ruiz <ventas@voltandes.com>
Asunto: Cotización generador

Estimados:

Nuestra oferta: equipo VA-1400 de 1.350 kW COP. El precio es USD 210.500. Plazo de entrega: 5 semanas. Garantía: 18 meses.

Saludos,
Carlos Ruiz
VoltAndes Ltda.`;

async function asExistingRecord(
  id: string,
  label: string,
  rawText: string,
): Promise<IngestibleQuoteRecord> {
  return {
    input: { id, label, rawText, receivedAt: '2026-12-03T08:00:00Z' },
    extracted: extractQuoteLocally(rawText),
    extractionMethod: 'LOCAL_FALLBACK',
    canonicalHash: await computeCanonicalHash(rawText),
  };
}

describe('ingestQuoteText — duplicate kinds (I-3)', () => {
  it('marks an exact re-send as a TEXT duplicate', async () => {
    const existing = [await asExistingRecord('q-1', 'Oferta A', ORIGINAL_TEXT)];
    const result = await ingestQuoteText({
      id: 'q-2',
      label: 'Oferta B',
      rawText: ORIGINAL_TEXT,
      receivedAt: '2026-12-03T09:00:00Z',
      existingRecords: existing,
    });

    expect(result.isDuplicate).toBe(true);
    expect(result.duplicateKind).toBe('TEXT');
    expect(result.duplicateOfLabel).toBe('Oferta A');
  });

  it('marks a forwarded copy (extra header line, different text hash) as a FIELDS duplicate', async () => {
    const existing = [await asExistingRecord('q-1', 'Oferta A', ORIGINAL_TEXT)];
    const result = await ingestQuoteText({
      id: 'q-2',
      label: 'Oferta B',
      rawText: FORWARDED_TEXT,
      receivedAt: '2026-12-03T09:00:00Z',
      existingRecords: existing,
    });

    expect(result.canonicalHash).not.toBe(existing[0].canonicalHash);
    expect(result.isDuplicate).toBe(true);
    expect(result.duplicateKind).toBe('FIELDS');
    expect(result.duplicateOfLabel).toBe('Oferta A');
    expect(result.fallbackReason).toContain('Duplicado por campos');
  });

  it('does not mark a genuinely different offer as duplicate', async () => {
    const existing = [await asExistingRecord('q-1', 'Oferta A', ORIGINAL_TEXT)];
    const result = await ingestQuoteText({
      id: 'q-2',
      label: 'Oferta B',
      rawText: OTHER_TEXT,
      receivedAt: '2026-12-03T09:00:00Z',
      existingRecords: existing,
    });

    expect(result.isDuplicate).toBe(false);
    expect(result.duplicateKind).toBeNull();
  });
});

describe('ingestQuotesBatch — fields duplicates (I-3)', () => {
  it('counts a forwarded copy inside the batch as a fields duplicate', async () => {
    const summary = await ingestQuotesBatch(
      [
        { id: 'b-1', label: 'Oferta A', rawText: ORIGINAL_TEXT, receivedAt: '2026-12-03T08:00:00Z' },
        { id: 'b-2', label: 'Oferta B', rawText: FORWARDED_TEXT, receivedAt: '2026-12-03T09:00:00Z' },
        { id: 'b-3', label: 'Oferta C', rawText: OTHER_TEXT, receivedAt: '2026-12-03T10:00:00Z' },
      ],
      [],
      { useEdgeApi: false },
    );

    expect(summary.ingestedCount).toBe(2);
    expect(summary.duplicateCount).toBe(1);
    expect(summary.fieldsDuplicateCount).toBe(1);

    const forwarded = summary.results.find((r) => r.input.id === 'b-2')!;
    expect(forwarded.isDuplicate).toBe(true);
    expect(forwarded.duplicateKind).toBe('FIELDS');
    expect(forwarded.duplicateOfLabel).toBe('Oferta A');

    const other = summary.results.find((r) => r.input.id === 'b-3')!;
    expect(other.isDuplicate).toBe(false);
  });
});
