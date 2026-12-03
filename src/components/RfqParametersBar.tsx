import { useState } from 'react';
import {
  AlertTriangle,
  Lock,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import type { EvaluatedQuote, RfqParameters } from '../domain/types.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

export type FxStatus = 'LIVE' | 'MANUAL' | 'ERROR';

interface RfqParametersBarProps {
  params: RfqParameters;
  quotes: EvaluatedQuote[];
  fxStatus: FxStatus;
  fxSourceDate: string | null;
  fxSyncing: boolean;
  onSyncFx: () => Promise<void>;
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
  fxStatus,
  fxSourceDate,
  fxSyncing,
  onSyncFx,
  onParamsChange,
}: RfqParametersBarProps) {
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [draftMinPower, setDraftMinPower] = useState(String(params.minPowerKw));
  const [draftEurRate, setDraftEurRate] = useState(String(params.eurToUsdRate));
  const [draftGbpRate, setDraftGbpRate] = useState(String(params.gbpToUsdRate));

  const receivedCount = quotes.length;
  const comparableCount = quotes.filter((q) => q.isComparable).length;
  const duplicateCount = quotes.filter(
    (q) => q.status === 'DUPLICATE_EXCLUDED',
  ).length;
  const blockedCount = quotes.filter(
    (q) => !q.isComparable && q.status !== 'DUPLICATE_EXCLUDED',
  ).length;
  const bestOffer = quotes.find((q) => q.rank === 1) ?? null;

  const openEditor = () => {
    setDraftMinPower(String(params.minPowerKw));
    setDraftEurRate(String(params.eurToUsdRate));
    setDraftGbpRate(String(params.gbpToUsdRate));
    setEditModalOpen(true);
  };

  const parsedMinPower = Number(draftMinPower);
  const parsedEurRate = Number(draftEurRate);
  const parsedGbpRate = Number(draftGbpRate);
  const isDraftValid =
    Number.isFinite(parsedMinPower) &&
    parsedMinPower > 0 &&
    Number.isFinite(parsedEurRate) &&
    parsedEurRate > 0 &&
    Number.isFinite(parsedGbpRate) &&
    parsedGbpRate > 0;

  const hasChanges =
    isDraftValid &&
    (parsedMinPower !== params.minPowerKw ||
      parsedEurRate !== params.eurToUsdRate ||
      parsedGbpRate !== params.gbpToUsdRate);

  const handleConfirmParams = () => {
    if (!isDraftValid) {
      return;
    }
    if (hasChanges) {
      onParamsChange({
        ...params,
        minPowerKw: parsedMinPower,
        eurToUsdRate: parsedEurRate,
        gbpToUsdRate: parsedGbpRate,
      });
    }
    setEditModalOpen(false);
  };

  const fxBadgeText =
    fxStatus === 'LIVE'
      ? `BCE · ${fxSourceDate ?? 'hoy'}`
      : fxStatus === 'MANUAL'
        ? 'Manual'
        : 'Sin sincronizar';

  return (
    <section className="panel" aria-label="Resumen ejecutivo y reglas RFQ">
      <div className="panel-header">
        <h2 className="panel-title">
          <SlidersHorizontal size={14} />
          Resumen Ejecutivo y Criterio ISO 8528
        </h2>
        <span className="panel-subtitle mono-tabular">
          Criterio estricto: {params.requiredUnit} {params.requiredRegime} (ISO 8528-1)
        </span>
      </div>

      <div className="kpi-strip kpi-strip-top">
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
          <span className="kpi-label">Mejor Oferta Comparable</span>
          <span className="kpi-value">
            {bestOffer ? formatUsd(bestOffer.normalizedUsd) : 'Sin elegibles'}
          </span>
          {bestOffer && (
            <span className="kpi-subvalue">
              {bestOffer.label} · {bestOffer.extracted.supplierName ?? 'Proveedor'}
            </span>
          )}
        </div>
      </div>

      <div className="governance-bar">
        <div className="governance-items">
          <span className="governance-lock-pill">
            <Lock size={11} />
            Parámetros protegidos
          </span>
          <span className="governance-item mono-tabular">
            Potencia mín: <strong>≥ {params.minPowerKw.toLocaleString('en-US')} kW COP</strong>
          </span>
          <span className="governance-item mono-tabular">
            1 EUR = <strong>{params.eurToUsdRate.toFixed(4)} USD</strong>
          </span>
          <span className="governance-item mono-tabular">
            1 GBP = <strong>{params.gbpToUsdRate.toFixed(4)} USD</strong>
          </span>
          <span
            className={`status-badge ${
              fxStatus === 'LIVE'
                ? 'status-valid'
                : fxStatus === 'MANUAL'
                  ? 'status-duplicate'
                  : 'status-valid-gaps'
            }`}
            title="Fuente y fecha del tipo de cambio aplicado"
          >
            FX: {fxBadgeText}
          </span>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          <button
            type="button"
            className="btn"
            disabled={fxSyncing}
            onClick={() => void onSyncFx()}
            title="Consultar tasas oficiales del Banco Central Europeo vía /api/fx"
          >
            <RefreshCw size={13} />
            {fxSyncing ? 'Sincronizando FX...' : 'Sincronizar FX (BCE)'}
          </button>

          <button
            type="button"
            className="btn"
            onClick={openEditor}
            title="Editar parámetros críticos con confirmación obligatoria"
          >
            <Lock size={13} />
            Modificar parámetros
          </button>
        </div>
      </div>

      {fxStatus === 'ERROR' && (
        <div
          className="notice-bar notice-bar-warn"
          style={{ margin: '10px 16px 12px' }}
          role="alert"
        >
          <AlertTriangle size={14} />
          <span>
            No se pudo verificar tasa FX en vivo; usando tasa base/manual — verifique antes de adjudicar para evitar pérdidas cambiarias
          </span>
        </div>
      )}

      <ConfirmDialog
        open={editModalOpen}
        title="Modificar parámetros críticos del RFQ"
        description="Cualquier cambio en la potencia mínima o en los tipos de cambio recalculará el ranking financiero, los estados de elegibilidad ISO 8528 y quedará registrado en la bitácora de auditoría."
        confirmLabel="Confirmar y recalcular"
        cancelLabel="Cancelar"
        confirmDisabled={!isDraftValid}
        onConfirm={handleConfirmParams}
        onCancel={() => setEditModalOpen(false)}
      >
        <div className="modal-form-grid">
          <label className="param-field">
            <span className="param-label">Potencia mínima ({params.requiredUnit} {params.requiredRegime})</span>
            <input
              type="number"
              min={1}
              step={10}
              className="input input-mono"
              value={draftMinPower}
              onChange={(e) => setDraftMinPower(e.target.value)}
            />
          </label>

          <label className="param-field">
            <span className="param-label">Tipo de cambio EUR → USD</span>
            <input
              type="number"
              min={0.01}
              step={0.0001}
              className="input input-mono"
              value={draftEurRate}
              onChange={(e) => setDraftEurRate(e.target.value)}
            />
          </label>

          <label className="param-field">
            <span className="param-label">Tipo de cambio GBP → USD</span>
            <input
              type="number"
              min={0.01}
              step={0.0001}
              className="input input-mono"
              value={draftGbpRate}
              onChange={(e) => setDraftGbpRate(e.target.value)}
            />
          </label>
        </div>

        <div className="modal-warning-box">
          <ShieldAlert size={14} />
          <span>
            Regla ISO 8528-1: las ofertas en kVA o régimen PRP/ESP/LTP permanecen bloqueadas independientemente del umbral de potencia.
          </span>
        </div>
      </ConfirmDialog>
    </section>
  );
}
