import type { RawQuoteInput } from './types.ts';

const QUOTE_A_TEXT = `Proveedor: NordPower Industrial S.A.
Cotización: NP-2026-041
Modelo: NP-G1250C
Potencia nominal: 1.250 kW COP (ISO 8528 Continuous Operating Power)
Precio total: USD 192,000
Garantía: 24 meses de garantía integral de fábrica
Plazo de entrega: 8 semanas desde orden de compra`;

const QUOTE_B_TEXT = `Proveedor: VoltMax Generators Ltd.
Cotización: VM-8842
Modelo: VM-1500P
Potencia nominal: 1.500 kVA PRP (Prime Running Power)
Precio total: USD 175,000
Condiciones: Garantía no incluida en esta oferta
Plazo de entrega: 6 semanas`;

const QUOTE_C_TEXT = `Proveedor: EuroGen GmbH
Cotización: EG-2026-109
Modelo: EG-1220-COP
Potencia nominal: 1.220 kW COP (ISO 8528)
Precio total: EUR 170.000
Plazo de entrega: 10 semanas
Observación: Sin garantía especificada en la propuesta comercial.`;

export const BASE_CASE_QUOTES: RawQuoteInput[] = [
  {
    id: 'quote-a',
    label: 'Oferta A',
    rawText: QUOTE_A_TEXT,
    receivedAt: '2026-12-01T09:00:00.000Z',
  },
  {
    id: 'quote-b',
    label: 'Oferta B',
    rawText: QUOTE_B_TEXT,
    receivedAt: '2026-12-01T10:15:00.000Z',
  },
  {
    id: 'quote-c',
    label: 'Oferta C',
    rawText: QUOTE_C_TEXT,
    receivedAt: '2026-12-01T11:30:00.000Z',
  },
  {
    id: 'quote-a2',
    label: 'Oferta A2 (Reenvío)',
    rawText: QUOTE_A_TEXT,
    receivedAt: '2026-12-01T12:00:00.000Z',
  },
];
