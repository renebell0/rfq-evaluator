import { describe, expect, it } from 'vitest';
import { extractQuoteLocally } from './localExtractor.ts';

describe('power/regime selection — adversarial texts (fix I-2)', () => {
  it('ignores the tender requirement cited first and extracts the offered power', () => {
    const text = `De: Compras Cliente <compras@cliente.com>
En su licitación se solicita un generador de 1.200 kW COP como mínimo para la planta.
Nuestra oferta: equipo generador de 1.350 kW COP, precio USD 210.000, entrega 10 semanas, garantía 12 meses.`;

    const extracted = extractQuoteLocally(text);
    expect(extracted.powerValue).toBe(1350);
    expect(extracted.powerUnit).toBe('kW');
    expect(extracted.ratingRegime).toBe('COP');
    expect(extracted.priceAmount).toBe(210000);
  });

  it('resolves «no es PRP, es COP» to COP, not to the first regime token', () => {
    const text = `Proveedor: GenSur
El equipo ofrecido es de 1.300 kW; no es PRP, es COP. Precio: USD 199.000. Garantía: 12 meses.`;

    const extracted = extractQuoteLocally(text);
    expect(extracted.powerValue).toBe(1300);
    expect(extracted.ratingRegime).toBe('COP');
  });

  it('with two models, picks the power on the priced offer line, not the first one', () => {
    const text = `Modelo: GEN-900 — 900 kW COP, referencia de otra línea de productos.
Nuestra oferta — Modelo: GEN-1400, 1.400 kW COP, precio USD 230.000, garantía 12 meses.`;

    const extracted = extractQuoteLocally(text);
    expect(extracted.powerValue).toBe(1400);
    expect(extracted.powerUnit).toBe('kW');
    expect(extracted.ratingRegime).toBe('COP');
    expect(extracted.priceAmount).toBe(230000);
  });

  it('falls back to the first candidate when every mention is requirement context', () => {
    const text =
      'En su licitación se solicita un generador de 1.200 kW COP como mínimo.';
    const extracted = extractQuoteLocally(text);
    expect(extracted.powerValue).toBe(1200);
    expect(extracted.ratingRegime).toBe('COP');
  });
});
