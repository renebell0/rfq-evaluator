import { describe, expect, it } from 'vitest';
import { onRequestPost } from '../../functions/api/extract.ts';
import {
  convertDeliveryToWeeks,
  normalizeDeliveryUnitToken,
  parseDeliveryFromText,
} from './delivery.ts';
import { extractQuoteLocally } from './localExtractor.ts';

describe('delivery — shared deterministic conversion', () => {
  it('converts days -> ceil(n/7), weeks -> n, months -> n*4', () => {
    expect(convertDeliveryToWeeks(21, 'days')).toBe(3);
    expect(convertDeliveryToWeeks(14, 'days')).toBe(2);
    expect(convertDeliveryToWeeks(7, 'days')).toBe(1);
    expect(convertDeliveryToWeeks(8, 'days')).toBe(2);
    expect(convertDeliveryToWeeks(1, 'days')).toBe(1);
    expect(convertDeliveryToWeeks(6, 'weeks')).toBe(6);
    expect(convertDeliveryToWeeks(12, 'weeks')).toBe(12);
    expect(convertDeliveryToWeeks(2, 'months')).toBe(8);
    expect(convertDeliveryToWeeks(1, 'months')).toBe(4);
    expect(convertDeliveryToWeeks(0, 'days')).toBeNull();
    expect(convertDeliveryToWeeks(-3, 'weeks')).toBeNull();
  });

  it('normalizes unit tokens in Spanish and English, singular and plural', () => {
    expect(normalizeDeliveryUnitToken('días')).toBe('days');
    expect(normalizeDeliveryUnitToken('Día')).toBe('days');
    expect(normalizeDeliveryUnitToken('dias')).toBe('days');
    expect(normalizeDeliveryUnitToken('days')).toBe('days');
    expect(normalizeDeliveryUnitToken('day')).toBe('days');
    expect(normalizeDeliveryUnitToken('semanas')).toBe('weeks');
    expect(normalizeDeliveryUnitToken('semana')).toBe('weeks');
    expect(normalizeDeliveryUnitToken('weeks')).toBe('weeks');
    expect(normalizeDeliveryUnitToken('week')).toBe('weeks');
    expect(normalizeDeliveryUnitToken('meses')).toBe('months');
    expect(normalizeDeliveryUnitToken('mes')).toBe('months');
    expect(normalizeDeliveryUnitToken('months')).toBe('months');
    expect(normalizeDeliveryUnitToken('month')).toBe('months');
    expect(normalizeDeliveryUnitToken('años')).toBeNull();
    expect(normalizeDeliveryUnitToken('fortnights')).toBeNull();
  });

  it('parses the delivery fragment deterministically from raw text (ES/EN)', () => {
    expect(parseDeliveryFromText('entrega 21 días')).toEqual({
      value: 21,
      unit: 'days',
      weeks: 3,
    });
    expect(parseDeliveryFromText('entrega 14 días')?.weeks).toBe(2);
    expect(parseDeliveryFromText('Plazo de entrega: 8 semanas')?.weeks).toBe(8);
    expect(parseDeliveryFromText('Lead time: 12 weeks')?.weeks).toBe(12);
    expect(parseDeliveryFromText('delivery in 14 days')?.weeks).toBe(2);
    expect(parseDeliveryFromText('entrega en 2 meses')?.weeks).toBe(8);
    expect(parseDeliveryFromText('sin plazo mencionado')).toBeNull();
  });
});

describe('delivery — local parser regression (21/14 days bug, local path)', () => {
  it('«entrega 21 días» -> 3 weeks and «entrega 14 días» -> 2 weeks via extractQuoteLocally', () => {
    const a = extractQuoteLocally(
      'Proveedor A: 1.200 kW COP, USD 185.000, entrega 21 días, garantía 12 meses'
    );
    expect(a.deliveryWeeks).toBe(3);

    const b = extractQuoteLocally(
      'Proveedor B: 1.500 kVA PRP, USD 160.000, entrega 14 días'
    );
    expect(b.deliveryWeeks).toBe(2);

    const c = extractQuoteLocally(
      'Proveedor C: 1.250 kW COP, EUR 170.000, entrega 6 semanas'
    );
    expect(c.deliveryWeeks).toBe(6);
  });
});

// --- Edge path with a mocked Workers AI model (no real API calls, no quota) ---

interface MockModelPayload {
  supplierName: string | null;
  quoteCode: string | null;
  modelName: string | null;
  powerValue: number | null;
  powerUnit: string | null;
  ratingRegime: string;
  priceAmount: number | null;
  currency: string | null;
  warrantyMonths: number | null;
  deliveryValue: number | null;
  deliveryUnit: string | null;
  sourceExcerpt: string;
}

const TEXT_A =
  'Proveedor A: generador de 1.200 kW COP, precio USD 185.000, entrega 21 días, garantía 12 meses.';

function modelPayload(overrides: Partial<MockModelPayload>): MockModelPayload {
  return {
    supplierName: 'Proveedor A',
    quoteCode: null,
    modelName: null,
    powerValue: 1200,
    powerUnit: 'kW',
    ratingRegime: 'COP',
    priceAmount: 185000,
    currency: 'USD',
    warrantyMonths: 12,
    deliveryValue: 21,
    deliveryUnit: 'days',
    sourceExcerpt:
      'generador de 1.200 kW COP, precio USD 185.000, entrega 21 días, garantía 12 meses',
    ...overrides,
  };
}

async function callExtractWithMockAi(rawText: string, payload: MockModelPayload) {
  const request = {
    method: 'POST',
    headers: {
      get: (name: string) =>
        name.toLowerCase() === 'content-type' ? 'application/json' : null,
    },
    json: async () => ({ rawText }),
  };
  const env = {
    AI: {
      run: async () => ({ response: JSON.stringify(payload) }),
    },
  };
  const handler = onRequestPost as unknown as (
    context: unknown
  ) => Promise<Response>;
  const response = await handler({ request, env });
  return (await response.json()) as {
    mode: string;
    reason: string | null;
    extracted: { deliveryWeeks: number | null } | null;
  };
}

describe('delivery — AI edge path with mocked model (raw value + unit contract)', () => {
  it('«entrega 21 días» reported raw by the model -> deliveryWeeks 3', async () => {
    const result = await callExtractWithMockAi(TEXT_A, modelPayload({}));
    expect(result.mode).toBe('AI_EDGE');
    expect(result.extracted?.deliveryWeeks).toBe(3);
  });

  it('«entrega 14 días» reported raw by the model -> deliveryWeeks 2', async () => {
    const textB =
      'Proveedor B: generador de 1.500 kVA PRP, precio USD 160.000, entrega 14 días.';
    const result = await callExtractWithMockAi(
      textB,
      modelPayload({
        supplierName: 'Proveedor B',
        powerValue: 1500,
        powerUnit: 'kVA',
        ratingRegime: 'PRP',
        priceAmount: 160000,
        warrantyMonths: null,
        deliveryValue: 14,
        deliveryUnit: 'days',
        sourceExcerpt: 'generador de 1.500 kVA PRP, precio USD 160.000, entrega 14 días',
      })
    );
    expect(result.mode).toBe('AI_EDGE');
    expect(result.extracted?.deliveryWeeks).toBe(2);
  });

  it('model that (wrongly) claims 21 "weeks" for a 21-day text is overridden by deterministic code -> 3', async () => {
    const result = await callExtractWithMockAi(
      TEXT_A,
      modelPayload({ deliveryValue: 21, deliveryUnit: 'weeks' })
    );
    expect(result.mode).toBe('AI_EDGE');
    expect(result.extracted?.deliveryWeeks).toBe(3);
  });

  it('«entrega 6 semanas» reported raw -> deliveryWeeks 6', async () => {
    const textC =
      'Proveedor C: generador de 1.250 kW COP, precio EUR 170.000, entrega 6 semanas.';
    const result = await callExtractWithMockAi(
      textC,
      modelPayload({
        supplierName: 'Proveedor C',
        powerValue: 1250,
        priceAmount: 170000,
        currency: 'EUR',
        deliveryValue: 6,
        deliveryUnit: 'weeks',
        sourceExcerpt: 'generador de 1.250 kW COP, precio EUR 170.000, entrega 6 semanas',
      })
    );
    expect(result.mode).toBe('AI_EDGE');
    expect(result.extracted?.deliveryWeeks).toBe(6);
  });

  it('unit outside the enum invalidates the model output -> LOCAL_FALLBACK', async () => {
    const result = await callExtractWithMockAi(
      TEXT_A,
      modelPayload({ deliveryValue: 3, deliveryUnit: 'fortnights' })
    );
    expect(result.mode).toBe('LOCAL_FALLBACK');
    expect(result.extracted).toBeNull();
  });

  it('fabricated sourceExcerpt still fails verification -> LOCAL_FALLBACK', async () => {
    const result = await callExtractWithMockAi(
      TEXT_A,
      modelPayload({ sourceExcerpt: 'texto que no aparece en la cotización' })
    );
    expect(result.mode).toBe('LOCAL_FALLBACK');
    expect(result.reason).toBe('EXCERPT_VERIFICATION_FAILED');
  });
});
