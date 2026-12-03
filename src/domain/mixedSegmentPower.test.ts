import { describe, expect, it } from 'vitest';
import { extractQuoteLocally } from './localExtractor.ts';

/**
 * Regression: requirement and offer in the SAME sentence, separated only by
 * commas (found by manual UI testing — the 1,100-case battery separated
 * them with full stops, so its coarse segment logic never saw this shape).
 * The segment mixes requirement and offer signals, so the verdict must be
 * per candidate (its comma clause, then cue proximity), not per segment:
 * discarding the whole segment threw the offer away and the fallback picked
 * the requirement.
 */
describe('mixed requirement+offer segment (single sentence, commas)', () => {
  it('exact email from the manual test: requirement first, offer after commas → 1350 kW COP', () => {
    const text = `Asunto: Respuesta a su licitación
Estimados: en respuesta a su licitación, donde se solicitan 1.200 kW en régimen COP como mínimo, les ofrecemos nuestro generador de 1.350 kW en régimen COP, modelo GNR-1350. El precio de nuestra oferta es USD 198.000. Plazo de entrega: 21 días. Garantía: 12 meses.`;
    const ex = extractQuoteLocally(text);
    expect(ex.powerValue).toBe(1350);
    expect(ex.powerUnit).toBe('kW');
    expect(ex.ratingRegime).toBe('COP');
    expect(ex.priceAmount).toBe(198000);
    expect(ex.currency).toBe('USD');
    expect(ex.deliveryWeeks).toBe(3);
    expect(ex.warrantyMonths).toBe(12);
  });

  it('offer first, requirement after, same sentence → keeps the offer (1400)', () => {
    const text = `Estimados: ofrecemos 1.400 kW COP, no los 1.200 kW que se solicitan como mínimo. Precio: USD 150.000. Plazo de entrega: 4 semanas. Garantía: 12 meses.`;
    const ex = extractQuoteLocally(text);
    expect(ex.powerValue).toBe(1400);
    expect(ex.powerUnit).toBe('kW');
    expect(ex.ratingRegime).toBe('COP');
    expect(ex.deliveryWeeks).toBe(4);
    expect(ex.warrantyMonths).toBe(12);
  });

  it('english version: requirement clause first, offer clause after commas → 1350', () => {
    const text = `Subject: Reply to your tender
Dear team, in response to your tender, where a minimum of 1,200 kW COP rating is required, we offer our generator rated at 1,350 kW COP, model GNR-1350. Our price is USD 198,000. Delivery time: 3 weeks. Warranty: 12 months.`;
    const ex = extractQuoteLocally(text);
    expect(ex.powerValue).toBe(1350);
    expect(ex.powerUnit).toBe('kW');
    expect(ex.ratingRegime).toBe('COP');
    expect(ex.priceAmount).toBe(198000);
    expect(ex.currency).toBe('USD');
    expect(ex.deliveryWeeks).toBe(3);
    expect(ex.warrantyMonths).toBe(12);
  });

  it('no commas at all: both cues in one clause → proximity decides (1350)', () => {
    const text = `En su licitación se solicitan 1.200 kW COP como mínimo y ofrecemos 1.350 kW COP para cubrirlo. Precio: USD 198.000. Plazo de entrega: 21 días. Garantía: 12 meses.`;
    const ex = extractQuoteLocally(text);
    expect(ex.powerValue).toBe(1350);
    expect(ex.powerUnit).toBe('kW');
    expect(ex.ratingRegime).toBe('COP');
    expect(ex.deliveryWeeks).toBe(3);
  });
});
