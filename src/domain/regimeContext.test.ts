import { describe, expect, it } from 'vitest';
import { extractQuoteLocally } from './localExtractor.ts';

/**
 * Regression tests for the failure groups found by the 1,100-case adversarial
 * battery (~/workspace/rfq-stress-1000/INFORME-1000.md):
 * - F1: negation with words between the cue and the regime token.
 * - F4: regime stated by contrast ("a diferencia de… PRP, esta unidad es COP").
 */
describe('F1 — negation with intermediate words before the regime token', () => {
  it('«No es un equipo ESP sino COP» resolves to COP', () => {
    const text = `De: James Carter <ventas@northerngensetsltd.com>
Asunto: Cotización y aclaración técnica
Estimados:
El equipo ofrecido es el VX-2000, de 1.300 kW. No es un equipo ESP sino COP. precio de 335.000 USD. Entrega en 2 meses. Garantía: 24 meses.
Saludos cordiales,
James Carter`;

    const extracted = extractQuoteLocally(text);
    expect(extracted.powerValue).toBe(1300);
    expect(extracted.ratingRegime).toBe('COP');
  });

  it('«No es un equipo PRP sino COP» resolves to COP', () => {
    const text = `De: Emma Wilson <ventas@voltiberia.com>
Asunto: Cotización y aclaración técnica
Estimados:
El equipo ofrecido es el KP-1500, de 1350 kW. No es un equipo PRP sino COP. Precio: EUR 230000. Tiempo de entrega: 42 días. La garantía no está incluida.
Saludos cordiales,
Tomás Aguirre`;

    const extracted = extractQuoteLocally(text);
    expect(extracted.powerValue).toBe(1350);
    expect(extracted.ratingRegime).toBe('COP');
  });

  it('«no corresponde a ESP, corresponde a COP» resolves to COP', () => {
    const text = `Proveedor: GenSur
El equipo ofrecido es de 1.300 kW; no corresponde a ESP, corresponde a COP. Precio: USD 199.000. Garantía: 12 meses.`;

    const extracted = extractQuoteLocally(text);
    expect(extracted.ratingRegime).toBe('COP');
  });

  it('«is not a PRP unit but a COP unit» resolves to COP', () => {
    const text = `From: Sarah Mitchell <sales@electropowerltda.com>
Subject: Generator set quotation
Dear Sirs,
We offer a EG-1350 generator set rated at 1400 kW. This is not a PRP unit but a COP unit. Price: USD 210000. Lead time 6 weeks.`;

    const extracted = extractQuoteLocally(text);
    expect(extracted.powerValue).toBe(1400);
    expect(extracted.ratingRegime).toBe('COP');
  });
});

describe('F4 — regime stated by contrast with other equipment', () => {
  it('«A diferencia de las configuraciones en PRP… esta unidad está dimensionada en régimen COP» resolves to COP', () => {
    const text = `Estimados:
Nuestra oferta: equipo GEN-1400 de 1.400 kW, precio USD 230.000, entrega 10 semanas, garantía 12 meses.

A diferencia de las configuraciones en PRP que solemos ofrecer para alquiler temporario, esta unidad está dimensionada en régimen COP para operación permanente, que es lo que su proceso necesita.`;

    const extracted = extractQuoteLocally(text);
    expect(extracted.powerValue).toBe(1400);
    expect(extracted.ratingRegime).toBe('COP');
  });

  it('«En contraste con los equipos en ESP que alquilamos, el equipo ofrecido es COP» resolves to COP', () => {
    const text = `Estimados:
Nuestra oferta: equipo PG-1250X de 1.250 kW, precio GBP 175.000, entrega 4 semanas.

En contraste con los equipos en ESP que alquilamos para emergencias, el equipo ofrecido es COP y está pensado para operación continua.`;

    const extracted = extractQuoteLocally(text);
    expect(extracted.powerValue).toBe(1250);
    expect(extracted.ratingRegime).toBe('COP');
  });

  it('«Frente a las unidades PRP de alquiler, esta unidad es COP» resolves to COP', () => {
    const text = `Estimados:
Nuestra oferta: equipo SD-1800 de 1600 kW, precio USD 240000, plazo de entrega 8 semanas.

Frente a las unidades PRP de alquiler, esta unidad es COP y se entrega lista para operar en continuo.`;

    const extracted = extractQuoteLocally(text);
    expect(extracted.powerValue).toBe(1600);
    expect(extracted.ratingRegime).toBe('COP');
  });

  it('a contrast cue in a previous clause does not background the offered regime', () => {
    const text = `Proveedor: GenSur
A diferencia de otros proveedores, ofrecemos un equipo de 1.300 kW en régimen COP. Precio: USD 199.000. Garantía: 12 meses.`;

    const extracted = extractQuoteLocally(text);
    expect(extracted.powerValue).toBe(1300);
    expect(extracted.ratingRegime).toBe('COP');
  });
});
