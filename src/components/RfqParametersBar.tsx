import { SlidersHorizontal } from 'lucide-react';
import type { EvaluatedQuote, RfqParameters } from '../domain/types.ts';

interface RfqParametersBarProps {
  params: RfqParameters;
  quotes: EvaluatedQuote[];
  onParamsChange: (nextParams: RfqParameters) => void;
}

function formatUsd(value: number | null): string {
  if (value === null) {
    return '—';
  }
  return `USD ${value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function RfqParametersBar({
  params,
  quotes,
  onParamsChange,
}: RfqParametersBarProps) {
  const receivedCount = quotes.length;
  const comparableCount = quotes.filter((q) => q.isComparable).length;
  const duplicateCount = quotes.filter(
    (q) => q.status === 'DUPLICATE_EXCLUDED',
  ).length;
  const blockedCount = quotes.filter(
    (q) => !q.isComparable && q.status !== 'DUPLICATE_EXCLUDED',
  ).length;
  const bestOffer = quotes.find((q) => q.rank === 1) ?? null;

  const handleNumberChange = (
    field: 'minPowerKw' | 'eurToUsdRate' | 'gbpToUsdRate',
    rawValue: string,
  ) => {
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return;
    }
    onParamsChange({
      ...params,
      [field]: parsed,
    });
  };

  return (
    <section className="panel" aria-label="Parámetros RFQ y KPIs">
      <div className="panel-header">
        <h2 className="panel-title">
          <SlidersHorizontal size={14} />
          Parámetros de Evaluación y Resumen
        </h2>
        <span className="panel-subtitle mono-tabular">
          Criterio estricto: {params.requiredUnit} {params.requiredRegime} (ISO 8528-1)
        </span>
      </div>

      <div className="params-grid">
        <label className="param-field">
          <span className="param-label">Potencia mínima (kW COP)</span>
          <input
            type="number"
            min={1}
            step={10}
            className="input input-mono"
            value={params.minPowerKw}
            onChange={(e) => handleNumberChange('minPowerKw', e.target.value)}
          />
          <span className="param-hint">
            Bloquea ofertas &lt; {params.minPowerKw} kW COP o en kVA/PRP/ESP
          </span>
        </label>

        <label className="param-field">
          <span className="param-label">Tipo de cambio EUR → USD</span>
          <input
            type="number"
            min={0.01}
            step={0.01}
            className="input input-mono"
            value={params.eurToUsdRate}
            onChange={(e) => handleNumberChange('eurToUsdRate', e.target.value)}
          />
          <span className="param-hint">
            1 EUR = {params.eurToUsdRate.toFixed(2)} USD
          </span>
        </label>

        <label className="param-field">
          <span className="param-label">Tipo de cambio GBP → USD</span>
          <input
            type="number"
            min={0.01}
            step={0.01}
            className="input input-mono"
            value={params.gbpToUsdRate}
            onChange={(e) => handleNumberChange('gbpToUsdRate', e.target.value)}
          />
          <span className="param-hint">
            1 GBP = {params.gbpToUsdRate.toFixed(2)} USD
          </span>
        </label>
      </div>

      <div className="kpi-strip">
        <div className="kpi-cell">
          <span className="kpi-label">Recibidas</span>
          <span className="kpi-value">{receivedCount}</span>
        </div>
        <div className="kpi-cell">
          <span className="kpi-label">Comparables</span>
          <span className="kpi-value">{comparableCount}</span>
        </div>
        <div className="kpi-cell">
          <span className="kpi-label">Bloqueadas</span>
          <span className="kpi-value">{blockedCount}</span>
        </div>
        <div className="kpi-cell">
          <span className="kpi-label">Duplicadas</span>
          <span className="kpi-value">{duplicateCount}</span>
        </div>
        <div className="kpi-cell">
          <span className="kpi-label">Mejor Oferta USD</span>
          <span className="kpi-value kpi-value-good">
            {bestOffer ? formatUsd(bestOffer.normalizedUsd) : '—'}
          </span>
        </div>
      </div>
    </section>
  );
}
