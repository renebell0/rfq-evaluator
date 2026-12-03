import { describe, expect, it } from 'vitest';
import { evaluateQuotes, type QuoteEvaluationInput } from './evaluator.ts';
import { exportToJson, exportToMarkdown } from './exporters.ts';
import { computeCanonicalHash } from './fingerprint.ts';
import { extractQuoteLocally } from './localExtractor.ts';
import { generateRfiDrafts } from './rfiGenerator.ts';
import {
  DEFAULT_RFQ_PARAMETERS,
  type AuditEvent,
  type RawQuoteInput,
} from './types.ts';

function buildDeterministicBatch(totalCount: number): {
  inputs: RawQuoteInput[];
  expectedCounts: {
    valid: number;
    validWithGaps: number;
    nonComparable: number;
    belowMinPower: number;
    incomplete: number;
    duplicate: number;
  };
} {
  const inputs: RawQuoteInput[] = [];
  const uniqueTexts: string[] = [];
  const expectedCounts = {
    valid: 0,
    validWithGaps: 0,
    nonComparable: 0,
    belowMinPower: 0,
    incomplete: 0,
    duplicate: 0,
  };

  const currencies = ['USD', 'EUR', 'GBP'] as const;

  for (let i = 0; i < totalCount; i++) {
    const id = `stress-q-${i + 1}`;
    const label = `Oferta S-${i + 1}`;
    const receivedAt = new Date(
      Date.UTC(2026, 11, 1, 8, 0, i)
    ).toISOString();

    if (i % 5 === 4 && uniqueTexts.length > 0) {
      // ~20% exact duplicates with whitespace/casing variations
      const sourceText = uniqueTexts[(i - 1) % uniqueTexts.length];
      const noisyDuplicate = `  ${sourceText.replace(/\n/g, '  \n  ').toLowerCase()}  `;
      inputs.push({ id, label, rawText: noisyDuplicate, receivedAt });
      expectedCounts.duplicate++;
      continue;
    }

    const uniqueIndex = uniqueTexts.length;
    const variant = uniqueIndex % 5;
    const currency = currencies[uniqueIndex % currencies.length];
    let rawText = '';

    switch (variant) {
      case 0: {
        const power = 1250 + (uniqueIndex % 300);
        const price = 180000 + uniqueIndex * 10;
        rawText = [
          `Proveedor: ValidPower-${uniqueIndex} S.A.`,
          `Cotización: VP-${uniqueIndex}`,
          `Modelo: VP-${power}-COP`,
          `Potencia nominal: ${power} kW COP`,
          `Precio total: ${currency} ${price.toLocaleString('en-US')}`,
          `Garantía: 24 meses`,
          `Plazo de entrega: 8 semanas`,
        ].join('\n');
        expectedCounts.valid++;
        break;
      }
      case 1: {
        const power = 1220 + (uniqueIndex % 200);
        const price = 175000 + uniqueIndex * 10;
        rawText = [
          `Proveedor: GapGen-${uniqueIndex} GmbH`,
          `Cotización: GG-${uniqueIndex}`,
          `Modelo: GG-${power}`,
          `Potencia nominal: ${power} kW COP`,
          `Precio total: ${currency} ${price.toLocaleString('en-US')}`,
          `Plazo de entrega: 10 semanas`,
        ].join('\n');
        expectedCounts.validWithGaps++;
        break;
      }
      case 2: {
        rawText = [
          `Proveedor: PrimeOnly-${uniqueIndex} Ltd.`,
          `Cotización: PO-${uniqueIndex}`,
          `Modelo: PO-1500P`,
          `Potencia nominal: 1.500 kVA PRP`,
          `Precio total: USD ${170000 + uniqueIndex * 5}`,
          `Condiciones: Sin garantía`,
        ].join('\n');
        expectedCounts.nonComparable++;
        break;
      }
      case 3: {
        const lowPower = 950 + (uniqueIndex % 200);
        rawText = [
          `Proveedor: LowPower-${uniqueIndex} Corp.`,
          `Cotización: LP-${uniqueIndex}`,
          `Modelo: LP-${lowPower}`,
          `Potencia nominal: ${lowPower} kW COP`,
          `Precio total: USD ${135000 + uniqueIndex * 5}`,
          `Garantía: 12 meses`,
        ].join('\n');
        expectedCounts.belowMinPower++;
        break;
      }
      case 4: {
        rawText = [
          `Proveedor: Incomplete-${uniqueIndex} Inc.`,
          `Cotización: INC-${uniqueIndex}`,
          `Modelo: INC-1300`,
          `Potencia nominal: 1.300 kW COP`,
          `Garantía: 12 meses`,
          `Plazo de entrega: 6 semanas`,
        ].join('\n');
        expectedCounts.incomplete++;
        break;
      }
    }

    uniqueTexts.push(rawText);
    inputs.push({ id, label, rawText, receivedAt });
  }

  return { inputs, expectedCounts };
}

describe('stress suite — 1,000 and 5,000 quotes', () => {
  it('processes 1,000 quotes end-to-end (SHA-256 + extract + evaluate + RFI + MD/JSON export) with exact counts and ranking', async () => {
    const t0 = performance.now();
    const { inputs, expectedCounts } = buildDeterministicBatch(1000);

    const prepared: QuoteEvaluationInput[] = await Promise.all(
      inputs.map(async (input) => ({
        input,
        extracted: extractQuoteLocally(input.rawText),
        extractionMethod: 'LOCAL_FALLBACK' as const,
        canonicalHash: await computeCanonicalHash(input.rawText),
      }))
    );

    const evaluated = evaluateQuotes(prepared, DEFAULT_RFQ_PARAMETERS);
    const rfiDrafts = generateRfiDrafts(evaluated);

    const auditLog: AuditEvent[] = [
      {
        id: 'stress-evt-1',
        timestamp: '2026-12-01T12:00:00.000Z',
        type: 'BASE_LOADED',
        summary: 'Lote de estrés de 1,000 cotizaciones procesado',
      },
    ];

    const md = exportToMarkdown(evaluated, DEFAULT_RFQ_PARAMETERS, rfiDrafts, auditLog);
    const jsonStr = exportToJson(evaluated, DEFAULT_RFQ_PARAMETERS, rfiDrafts, auditLog);
    const elapsedMs = performance.now() - t0;

    console.info(`[stress] 1,000 quotes end-to-end: ${elapsedMs.toFixed(2)} ms`);

    expect(evaluated).toHaveLength(1000);

    const comparable = evaluated.filter((q) => q.isComparable);
    const duplicates = evaluated.filter((q) => q.status === 'DUPLICATE_EXCLUDED');
    const blocked = evaluated.filter(
      (q) => !q.isComparable && q.status !== 'DUPLICATE_EXCLUDED'
    );

    expect(comparable).toHaveLength(
      expectedCounts.valid + expectedCounts.validWithGaps
    );
    expect(duplicates).toHaveLength(expectedCounts.duplicate);
    expect(blocked).toHaveLength(
      expectedCounts.nonComparable +
        expectedCounts.belowMinPower +
        expectedCounts.incomplete
    );

    // Verify strict ascending normalizedUsd ranking and rank === 1 is the minimum
    const ranked = comparable
      .slice()
      .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));

    expect(ranked[0].rank).toBe(1);
    const minComparableUsd = Math.min(
      ...comparable.map((q) => q.normalizedUsd ?? Number.POSITIVE_INFINITY)
    );
    expect(ranked[0].normalizedUsd).toBe(minComparableUsd);

    for (let i = 1; i < ranked.length; i++) {
      expect(ranked[i].rank).toBe(i + 1);
      expect(ranked[i].normalizedUsd!).toBeGreaterThanOrEqual(
        ranked[i - 1].normalizedUsd!
      );
    }

    // Verify RFI drafts exclude duplicates and VALID quotes without gaps
    expect(rfiDrafts).toHaveLength(
      expectedCounts.validWithGaps +
        expectedCounts.nonComparable +
        expectedCounts.incomplete
    );
    expect(rfiDrafts.every((d) => d.sendLocked === true)).toBe(true);

    // Verify exports
    expect(md).toContain('# Reporte de Evaluación RFQ');
    const parsedJson = JSON.parse(jsonStr);
    expect(parsedJson.summary.totalReceived).toBe(1000);
    expect(parsedJson.summary.comparableCount).toBe(comparable.length);
    expect(parsedJson.summary.duplicateCount).toBe(duplicates.length);
    expect(parsedJson.summary.blockedCount).toBe(blocked.length);
    expect(parsedJson.summary.bestOfferId).toBe(ranked[0].id);
  }, 15000);

  it('evaluates 5,000 quotes + generates RFI drafts in < 1000 ms (O(N log N))', async () => {
    const { inputs, expectedCounts } = buildDeterministicBatch(5000);

    const prepared: QuoteEvaluationInput[] = await Promise.all(
      inputs.map(async (input) => ({
        input,
        extracted: extractQuoteLocally(input.rawText),
        extractionMethod: 'LOCAL_FALLBACK' as const,
        canonicalHash: await computeCanonicalHash(input.rawText),
      }))
    );

    const tStart = performance.now();
    const evaluated = evaluateQuotes(prepared, DEFAULT_RFQ_PARAMETERS);
    const rfiDrafts = generateRfiDrafts(evaluated);
    const evalAndRfiMs = performance.now() - tStart;

    console.info(
      `[stress] 5,000 quotes evaluateQuotes + generateRfiDrafts: ${evalAndRfiMs.toFixed(2)} ms`
    );

    expect(evaluated).toHaveLength(5000);
    expect(
      evaluated.filter((q) => q.status === 'DUPLICATE_EXCLUDED')
    ).toHaveLength(expectedCounts.duplicate);
    expect(rfiDrafts).toHaveLength(
      expectedCounts.validWithGaps +
        expectedCounts.nonComparable +
        expectedCounts.incomplete
    );
    expect(evalAndRfiMs).toBeLessThan(1000);
  }, 20000);
});
