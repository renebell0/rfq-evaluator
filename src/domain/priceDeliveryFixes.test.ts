import { describe, expect, it } from 'vitest';
import { parseDeliveryFromText } from './delivery.ts';
import { extractQuoteLocally } from './localExtractor.ts';

/**
 * Regression tests for the failure groups found by the 1,100-case adversarial
 * battery (~/workspace/rfq-stress-1000/INFORME-1000.md):
 * - F2: a distractor amount in prefix format beat the real suffix price.
 * - F3: "Plazo de garantía" was captured as the delivery time.
 */
describe('F2 — price candidates compete by context, not by format', () => {
  it('suffix offer price wins over a prefix distractor in an internal note', () => {
    const text = `From: Lucía Fernández <sales@tecnoenergasa.com>
Subject: Generator set quotation
Dear Sirs,
We offer a MT-2200 generator set rated at 1250 kW COP. price of 130000 USD. Lead time 14 weeks. 12 months warranty.
Best regards,
Lucía Fernández
----- Mensaje reenviado -----
De: Operaciones <ops@cliente.com>
Fecha: 3/11/2026
Les comento que la planta actual opera con un generador de respaldo de 800 kW para emergencias.
Nota interna: el servicio de mantenimiento anual se cotizó aparte en USD 8.000.`;

    const extracted = extractQuoteLocally(text);
    expect(extracted.priceAmount).toBe(130000);
    expect(extracted.currency).toBe('USD');
  });

  it('labelled offer price wins even when the distractor appears first', () => {
    const text = `De: Sarah Mitchell <ventas@gensursa.com>
Asunto: Cotización grupo electrógeno
Nota interna: el servicio de mantenimiento anual se cotizó aparte en USD 9.000.
Estimados:
Nuestra oferta: grupo electrógeno GEN-1400 de 1500 kW en régimen COP. El precio es GBP 260000. Tiempo de entrega: 10 semanas. Garantía: 18 meses.`;

    const extracted = extractQuoteLocally(text);
    expect(extracted.priceAmount).toBe(260000);
    expect(extracted.currency).toBe('GBP');
  });

  it('prefix offer price with a label wins over an earlier prefix distractor', () => {
    const text = `De: Ana Beltrán <ventas@atlaspowersolutions.com>
Asunto: Cotización grupo electrógeno
Nota interna: el servicio de mantenimiento anual se cotizó aparte en USD 4.000.
Estimados:
Nuestra oferta: grupo electrógeno GEN-1400 de 1300 kW en régimen COP. Precio: USD 340000. plazo: 1 mes. Garantía: 12 meses.`;

    const extracted = extractQuoteLocally(text);
    expect(extracted.priceAmount).toBe(340000);
    expect(extracted.currency).toBe('USD');
  });

  it('falls back to the distractor when it is the only amount in the text', () => {
    const text = `De: Operaciones <ops@cliente.com>
Nota interna: el servicio de mantenimiento anual se cotizó aparte en USD 8.000.`;

    const extracted = extractQuoteLocally(text);
    expect(extracted.priceAmount).toBe(8000);
    expect(extracted.currency).toBe('USD');
  });
});

describe('F3 — «Plazo de garantía» is not a delivery time', () => {
  it('warranty term alone does not produce a delivery time, warranty still found', () => {
    const text = `De: Sarah Mitchell <ventas@tecnoenergasa.com>
Asunto: Cotización

Estimados:

Nuestra oferta: equipo SD-1800 de 1600 kW COP. El precio es USD 240000. Plazo de garantía: 12 meses.

Saludos cordiales,
James Carter`;

    const extracted = extractQuoteLocally(text);
    expect(extracted.deliveryWeeks).toBeNull();
    expect(extracted.warrantyMonths).toBe(12);
  });

  it('a real delivery fragment after the warranty term is still found', () => {
    const text = `Proveedor: GenSur
Equipo de 1.300 kW COP. Precio: USD 199.000. Plazo de garantía: 12 meses. Plazo de entrega: 10 semanas.`;

    const extracted = extractQuoteLocally(text);
    expect(extracted.deliveryWeeks).toBe(10);
    expect(extracted.warrantyMonths).toBe(12);
  });

  it('parseDeliveryFromText skips warranty fragments', () => {
    expect(parseDeliveryFromText('Plazo de garantía: 12 meses.')).toBeNull();
    expect(
      parseDeliveryFromText('Warranty period: 24 months. Lead time: 6 weeks.')
        ?.weeks
    ).toBe(6);
  });
});
