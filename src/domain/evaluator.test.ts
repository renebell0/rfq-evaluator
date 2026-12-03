import { describe, expect, it } from 'vitest';
import { BASE_CASE_QUOTES } from './baseCase.ts';
import { evaluateQuotes } from './evaluator.ts';
import { exportToJson, exportToMarkdown } from './exporters.ts';
import { computeCanonicalHash, normalizeQuoteText } from './fingerprint.ts';
import { extractQuoteLocally, parseLocalizedNumber } from './localExtractor.ts';
import { generateRfiDrafts } from './rfiGenerator.ts';
import {
  DEFAULT_RFQ_PARAMETERS,
  type AuditEvent,
  type RawQuoteInput,
} from './types.ts';

async function evaluateBaseCase(params = DEFAULT_RFQ_PARAMETERS) {
  const inputs = await Promise.all(
    BASE_CASE_QUOTES.map(async (input) => ({
      input,
      extracted: extractQuoteLocally(input.rawText),
      extractionMethod: 'LOCAL_FALLBACK' as const,
      canonicalHash: await computeCanonicalHash(input.rawText),
    }))
  );
  return evaluateQuotes(inputs, params);
}

describe('fingerprint & canonical normalization', () => {
  it('produces identical SHA-256 hashes despite casing, whitespace, NFC, and punctuation noise', async () => {
    const raw1 = 'Proveedor: NordPower S.A.\nPotencia: 1.250 kW COP — Precio: USD 192,000!';
    const raw2 = '  proveedor   nordpower s a   potencia  1 250 kw cop   precio  usd 192 000  ';
    const nfd = raw1.normalize('NFD');

    expect(normalizeQuoteText(raw1)).toBe(normalizeQuoteText(raw2));
    const [h1, h2, h3] = await Promise.all([
      computeCanonicalHash(raw1),
      computeCanonicalHash(raw2),
      computeCanonicalHash(nfd),
    ]);

    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);
    expect(h1).toBe(h3);
  });
});

describe('localExtractor', () => {
  it('parses localized numbers with dot and comma thousand separators', () => {
    expect(parseLocalizedNumber('1.200')).toBe(1200);
    expect(parseLocalizedNumber('170.000')).toBe(170000);
    expect(parseLocalizedNumber('185,000')).toBe(185000);
    expect(parseLocalizedNumber('170.000,50')).toBe(170000.5);
    expect(parseLocalizedNumber('185,000.75')).toBe(185000.75);
  });

  it('extracts EUR, GBP, USD, kW/kVA, ISO 8528 regimes, warranty in years, delivery, and literal sourceExcerpt', () => {
    const text = `Supplier: Albion Power UK
Quote Ref: AP-990
Model: AP-1300-COP
Output: 1,300 kW COP
Total Price: £150,000
Warranty: 2 years comprehensive
Lead time: 12 weeks`;

    const extracted = extractQuoteLocally(text);
    expect(extracted.supplierName).toBe('Albion Power UK');
    expect(extracted.quoteCode).toBe('AP-990');
    expect(extracted.modelName).toBe('AP-1300-COP');
    expect(extracted.powerValue).toBe(1300);
    expect(extracted.powerUnit).toBe('kW');
    expect(extracted.ratingRegime).toBe('COP');
    expect(extracted.priceAmount).toBe(150000);
    expect(extracted.currency).toBe('GBP');
    expect(extracted.warrantyMonths).toBe(24);
    expect(extracted.deliveryWeeks).toBe(12);
    expect(text).toContain(extracted.sourceExcerpt);
  });

  it('recognizes ESP and LTP regimes and symbol currencies (€, $)', () => {
    const esp = extractQuoteLocally('Equipo: 1.400 kW ESP. Precio: € 160.000.');
    expect(esp.ratingRegime).toBe('ESP');
    expect(esp.currency).toBe('EUR');
    expect(esp.priceAmount).toBe(160000);

    const ltp = extractQuoteLocally('Equipo: 1.250 kW LTP. Precio: $185,000.');
    expect(ltp.ratingRegime).toBe('LTP');
    expect(ltp.currency).toBe('USD');
    expect(ltp.priceAmount).toBe(185000);
  });
});

describe('evaluator — base case (A, B, C, A2)', () => {
  it('evaluates A, B, C, A2 with strict ISO 8528, FX EUR 170.000 -> USD 187.000, deduplication, and ranking', async () => {
    const results = await evaluateBaseCase();
    expect(results).toHaveLength(4);

    const quoteA = results.find((q) => q.id === 'quote-a')!;
    const quoteB = results.find((q) => q.id === 'quote-b')!;
    const quoteC = results.find((q) => q.id === 'quote-c')!;
    const quoteA2 = results.find((q) => q.id === 'quote-a2')!;

    // A: Valid >= 1.200 kW COP with warranty, USD 192,000 -> Rank #2
    expect(quoteA.status).toBe('VALID');
    expect(quoteA.isComparable).toBe(true);
    expect(quoteA.normalizedUsd).toBe(192000);
    expect(quoteA.gaps).toEqual([]);
    expect(quoteA.rank).toBe(2);

    // B: 1.500 kVA PRP without warranty -> Blocked as NON_COMPARABLE_RATING
    expect(quoteB.status).toBe('NON_COMPARABLE_RATING');
    expect(quoteB.isComparable).toBe(false);
    expect(quoteB.rank).toBeNull();
    expect(quoteB.gaps.length).toBeGreaterThanOrEqual(2);

    // C: 1.220 kW COP, EUR 170.000 * 1.10 = USD 187.000, no warranty -> VALID_WITH_GAPS, Rank #1
    expect(quoteC.status).toBe('VALID_WITH_GAPS');
    expect(quoteC.isComparable).toBe(true);
    expect(quoteC.normalizedUsd).toBe(187000);
    expect(quoteC.gaps).toContain('Garantía no especificada');
    expect(quoteC.rank).toBe(1);

    // A2: Exact copy of A -> DUPLICATE_EXCLUDED
    expect(quoteA2.status).toBe('DUPLICATE_EXCLUDED');
    expect(quoteA2.isComparable).toBe(false);
    expect(quoteA2.duplicateOfId).toBe('quote-a');
    expect(quoteA2.duplicateOfLabel).toBe('Oferta A');
    expect(quoteA2.rank).toBeNull();
    expect(quoteA2.normalizedUsd).toBeNull();
  });

  it('blocks BELOW_MIN_POWER when kW COP is under params.minPowerKw', async () => {
    const lowPowerInput: RawQuoteInput = {
      id: 'quote-low',
      label: 'Oferta Baja',
      rawText:
        'Proveedor: SmallGen\nPotencia: 1.100 kW COP\nPrecio: USD 140,000\nGarantía: 12 meses',
      receivedAt: '2026-12-02T08:00:00.000Z',
    };

    const [evaluated] = evaluateQuotes(
      [
        {
          input: lowPowerInput,
          extracted: extractQuoteLocally(lowPowerInput.rawText),
          extractionMethod: 'LOCAL_FALLBACK',
          canonicalHash: await computeCanonicalHash(lowPowerInput.rawText),
        },
      ],
      DEFAULT_RFQ_PARAMETERS
    );

    expect(evaluated.status).toBe('BELOW_MIN_POWER');
    expect(evaluated.isComparable).toBe(false);
    expect(evaluated.rank).toBeNull();
  });

  it('marks INCOMPLETE_DATA when power or price is missing', async () => {
    const incompleteInput: RawQuoteInput = {
      id: 'quote-inc',
      label: 'Oferta Incompleta',
      rawText: 'Proveedor: MysteryPower\nPotencia: 1.300 kW COP\nEntrega: 8 semanas',
      receivedAt: '2026-12-02T09:00:00.000Z',
    };

    const [evaluated] = evaluateQuotes(
      [
        {
          input: incompleteInput,
          extracted: extractQuoteLocally(incompleteInput.rawText),
          extractionMethod: 'LOCAL_FALLBACK',
          canonicalHash: await computeCanonicalHash(incompleteInput.rawText),
        },
      ],
      DEFAULT_RFQ_PARAMETERS
    );

    expect(evaluated.status).toBe('INCOMPLETE_DATA');
    expect(evaluated.isComparable).toBe(false);
    expect(evaluated.gaps).toContain('Precio o divisa faltante');
  });

  it('recalculates normalizedUsd and ranking when FX rate changes', async () => {
    const results = await evaluateBaseCase({
      ...DEFAULT_RFQ_PARAMETERS,
      eurToUsdRate: 1.2,
    });
    const quoteA = results.find((q) => q.id === 'quote-a')!;
    const quoteC = results.find((q) => q.id === 'quote-c')!;

    expect(quoteC.normalizedUsd).toBe(204000);
    expect(quoteA.rank).toBe(1);
    expect(quoteC.rank).toBe(2);
  });
});

describe('rfiGenerator & exporters', () => {
  it('generates locked RFI drafts only for non-duplicate quotes with gaps/blocks and exports MD & JSON', async () => {
    const results = await evaluateBaseCase();
    const rfiDrafts = generateRfiDrafts(results);

    expect(rfiDrafts).toHaveLength(2);
    expect(rfiDrafts.map((d) => d.quoteId)).toEqual(['quote-b', 'quote-c']);
    for (const draft of rfiDrafts) {
      expect(draft.sendLocked).toBe(true);
      expect(draft.gaps.length).toBeGreaterThan(0);
    }

    const auditLog: AuditEvent[] = [
      {
        id: 'evt-1',
        timestamp: '2026-12-01T12:05:00.000Z',
        type: 'BASE_LOADED',
        summary: 'Caso base cargado (4 ofertas)',
      },
    ];

    const md = exportToMarkdown(results, DEFAULT_RFQ_PARAMETERS, rfiDrafts, auditLog);
    expect(md).toContain('# Reporte de Evaluación RFQ');
    expect(md).toContain('USD 187,000.00');
    expect(md).toContain('NON_COMPARABLE_RATING');
    expect(md).toContain('DUPLICATE_EXCLUDED');
    expect(md).toContain('BASE_LOADED');

    const jsonStr = exportToJson(results, DEFAULT_RFQ_PARAMETERS, rfiDrafts, auditLog);
    const parsed = JSON.parse(jsonStr);
    expect(parsed.summary.totalReceived).toBe(4);
    expect(parsed.summary.comparableCount).toBe(2);
    expect(parsed.summary.duplicateCount).toBe(1);
    expect(parsed.summary.bestOfferId).toBe('quote-c');
    expect(parsed.rfiDrafts).toHaveLength(2);
  });
});


describe('unstructured supplier emails (localExtractor + evaluator)', () => {
  it('parses messy Spanish prose email with From header, years warranty, and dólares', async () => {
    const rawEmail = `De: Ventas IberiaGen <ventas@iberiagen.es>
Asunto: Re: Licitación grupo electrógeno 1200 kW

Hola equipo de compras,
Les confirmamos nuestra mejor oferta por el equipo C32 de 1.350 kW en régimen continuo según ISO 8528. El precio llave en mano puesto en obra es de 198.500 dólares americanos, con entrega en 12 semanas y garantía de 2 años.
Saludos,
Carlos Méndez | Tel: +56 9 8842 1100`;

    const extracted = extractQuoteLocally(rawEmail);
    expect(extracted.supplierName).toBe('Ventas IberiaGen');
    expect(extracted.powerValue).toBe(1350);
    expect(extracted.powerUnit).toBe('kW');
    expect(extracted.ratingRegime).toBe('COP');
    expect(extracted.priceAmount).toBe(198500);
    expect(extracted.currency).toBe('USD');
    expect(extracted.warrantyMonths).toBe(24);
    expect(extracted.deliveryWeeks).toBe(12);

    const [evaluated] = evaluateQuotes(
      [
        {
          input: {
            id: 'email-es',
            label: 'Email ES',
            rawText: rawEmail,
            receivedAt: '2026-12-03T10:00:00.000Z',
          },
          extracted,
          extractionMethod: 'LOCAL_FALLBACK',
          canonicalHash: await computeCanonicalHash(rawEmail),
        },
      ],
      DEFAULT_RFQ_PARAMETERS
    );

    expect(evaluated.status).toBe('VALID');
    expect(evaluated.normalizedUsd).toBe(198500);
  });

  it('parses messy English prose email with €165,000, Continuous Operating Power, and missing warranty', async () => {
    const rawEmail = `From: Alpine Power GmbH <sales@alpinepower.eu>
Subject: Re: Generator RFQ #2026-88

Hi, we can supply our AP-1280 unit rated at 1,280 kW Continuous Operating Power (ISO 8528) for €165,000 EXW Munich. Lead time is 9 weeks. No warranty is included in this base quote.
Best, Hans`;

    const extracted = extractQuoteLocally(rawEmail);
    expect(extracted.supplierName).toBe('Alpine Power GmbH');
    expect(extracted.powerValue).toBe(1280);
    expect(extracted.powerUnit).toBe('kW');
    expect(extracted.ratingRegime).toBe('COP');
    expect(extracted.priceAmount).toBe(165000);
    expect(extracted.currency).toBe('EUR');
    expect(extracted.warrantyMonths).toBeNull();
    expect(extracted.deliveryWeeks).toBe(9);

    const [evaluated] = evaluateQuotes(
      [
        {
          input: {
            id: 'email-en',
            label: 'Email EN',
            rawText: rawEmail,
            receivedAt: '2026-12-03T10:05:00.000Z',
          },
          extracted,
          extractionMethod: 'LOCAL_FALLBACK',
          canonicalHash: await computeCanonicalHash(rawEmail),
        },
      ],
      DEFAULT_RFQ_PARAMETERS
    );

    expect(evaluated.status).toBe('VALID_WITH_GAPS');
    expect(evaluated.normalizedUsd).toBe(181500);
    expect(evaluated.gaps).toContain('Garantía no especificada');
  });

  it('blocks unstructured email that omits ISO 8528 rating regime (1.400 kW without COP/PRP)', async () => {
    const rawEmail = `Hola, ofrecemos generador de 1.400 kW por USD 170,000 entrega 6 semanas, garantía 12 meses.`;
    const extracted = extractQuoteLocally(rawEmail);
    expect(extracted.powerValue).toBe(1400);
    expect(extracted.powerUnit).toBe('kW');
    expect(extracted.ratingRegime).toBe('UNKNOWN');

    const [evaluated] = evaluateQuotes(
      [
        {
          input: {
            id: 'email-unknown',
            label: 'Email Ambiguo',
            rawText: rawEmail,
            receivedAt: '2026-12-03T10:10:00.000Z',
          },
          extracted,
          extractionMethod: 'LOCAL_FALLBACK',
          canonicalHash: await computeCanonicalHash(rawEmail),
        },
      ],
      DEFAULT_RFQ_PARAMETERS
    );

    expect(evaluated.status).toBe('NON_COMPARABLE_RATING');
    expect(evaluated.isComparable).toBe(false);
    expect(evaluated.gaps).toContain(
      'Régimen ISO 8528 no especificado (se requiere kW COP)'
    );
  });
});
