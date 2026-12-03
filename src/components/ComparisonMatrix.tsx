import { Fragment, useState } from 'react';
import { ChevronDown, ChevronRight, ShieldCheck, Table2 } from 'lucide-react';
import type { EvaluatedQuote, ValidationStatus } from '../domain/types.ts';

interface ComparisonMatrixProps {
  quotes: EvaluatedQuote[];
}

function getStatusBadgeClass(status: ValidationStatus): string {
  switch (status) {
    case 'VALID':
      return 'status-badge status-valid';
    case 'VALID_WITH_GAPS':
      return 'status-badge status-valid-gaps';
    case 'NON_COMPARABLE_RATING':
      return 'status-badge status-non-comparable';
    case 'BELOW_MIN_POWER':
      return 'status-badge status-below-min';
    case 'INCOMPLETE_DATA':
      return 'status-badge status-incomplete';
    case 'DUPLICATE_EXCLUDED':
      return 'status-badge status-duplicate';
  }
}

function formatOriginalPrice(quote: EvaluatedQuote): string {
  if (quote.extracted.priceAmount === null || quote.extracted.currency === null) {
    return '—';
  }
  return `${quote.extracted.currency} ${quote.extracted.priceAmount.toLocaleString('en-US', {
    maximumFractionDigits: 2,
  })}`;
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

function formatPower(quote: EvaluatedQuote): string {
  if (quote.extracted.powerValue === null || quote.extracted.powerUnit === null) {
    return '—';
  }
  return `${quote.extracted.powerValue.toLocaleString('en-US')} ${quote.extracted.powerUnit} ${quote.extracted.ratingRegime}`;
}

export function ComparisonMatrix({ quotes }: ComparisonMatrixProps) {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const toggleRow = (id: string) => {
    setExpandedIds((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  };

  return (
    <section className="panel" aria-label="Matriz comparativa de cotizaciones">
      <div className="panel-header">
        <h2 className="panel-title">
          <Table2 size={14} />
          Matriz Comparativa ISO 8528
        </h2>
        <span className="panel-subtitle">
          Haz clic en cualquier fila para auditar la cita literal, huella SHA-256 y método de extracción
        </span>
      </div>

      <div className="table-scroll">
        <table className="rfq-table">
          <thead>
            <tr>
              <th style={{ width: '36px' }} aria-label="Expandir" />
              <th className="align-right">Rank</th>
              <th>Oferta / Proveedor</th>
              <th className="align-right">Potencia / Régimen</th>
              <th className="align-right">Precio Original</th>
              <th className="align-right">USD Normalizado</th>
              <th>Estado</th>
              <th>Gaps / Observaciones</th>
            </tr>
          </thead>
          <tbody>
            {quotes.map((quote) => {
              const isExpanded = Boolean(expandedIds[quote.id]);
              const isDuplicate = quote.status === 'DUPLICATE_EXCLUDED';
              return (
                <Fragment key={quote.id}>
                  <tr
                    className={`rfq-row ${isExpanded ? 'rfq-row-expanded' : ''} ${
                      isDuplicate ? 'rfq-row-duplicate' : ''
                    }`}
                    onClick={() => toggleRow(quote.id)}
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleRow(quote.id);
                      }
                    }}
                    aria-expanded={isExpanded}
                  >
                    <td>
                      {isExpanded ? (
                        <ChevronDown size={15} color="#475569" />
                      ) : (
                        <ChevronRight size={15} color="#64748b" />
                      )}
                    </td>
                    <td className="align-right mono-tabular">
                      {quote.rank !== null ? `#${quote.rank}` : '—'}
                    </td>
                    <td>
                      <div style={{ fontWeight: 600, color: '#0f172a' }}>
                        {quote.label}
                      </div>
                      <div style={{ fontSize: '12px', color: '#475569' }}>
                        {quote.extracted.supplierName ?? 'Proveedor no especificado'}
                        {quote.extracted.modelName ? ` · ${quote.extracted.modelName}` : ''}
                      </div>
                    </td>
                    <td className="align-right mono-tabular">
                      {formatPower(quote)}
                    </td>
                    <td className="align-right mono-tabular">
                      {formatOriginalPrice(quote)}
                    </td>
                    <td className="align-right mono-tabular" style={{ fontWeight: 600 }}>
                      {isDuplicate ? (
                        <span style={{ color: '#64748b', fontWeight: 500 }}>
                          Excluida
                        </span>
                      ) : quote.isComparable ? (
                        formatUsd(quote.normalizedUsd)
                      ) : (
                        <span
                          style={{ color: '#64748b', fontWeight: 400 }}
                          title="Excluida del ranking por bloqueo técnico ISO 8528"
                        >
                          {quote.normalizedUsd !== null
                            ? `(${formatUsd(quote.normalizedUsd)})`
                            : '—'}
                        </span>
                      )}
                    </td>
                    <td>
                      <span className={getStatusBadgeClass(quote.status)}>
                        {quote.status}
                      </span>
                    </td>
                    <td>
                      {quote.gaps.length === 0 ? (
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            fontSize: '12px',
                            color: '#166534',
                          }}
                        >
                          <ShieldCheck size={13} />
                          Sin faltantes
                        </span>
                      ) : (
                        <ul className="gap-list">
                          {quote.gaps.map((gap, index) => (
                            <li key={`${quote.id}-gap-${index}`}>{gap}</li>
                          ))}
                        </ul>
                      )}
                    </td>
                  </tr>

                  {isExpanded && (
                    <tr className="rfq-detail-row">
                      <td colSpan={8}>
                        <div className="rfq-detail-box">
                          <div>
                            <div className="param-label">
                              Cita textual literal (sourceExcerpt)
                            </div>
                            <pre className="excerpt-quote">
                              {quote.extracted.sourceExcerpt || 'Sin extracto disponible.'}
                            </pre>
                            <div
                              style={{
                                marginTop: '8px',
                                fontSize: '12px',
                                color: '#475569',
                              }}
                            >
                              <strong>Dictamen del motor:</strong> {quote.statusReason}
                            </div>
                          </div>

                          <div className="meta-kv-list">
                            <div className="meta-kv-item">
                              <span className="meta-kv-key">Método de extracción</span>
                              <span className="method-badge">{quote.extractionMethod}</span>
                            </div>
                            <div className="meta-kv-item">
                              <span className="meta-kv-key">Huella SHA-256</span>
                              <span
                                className="meta-kv-val"
                                title={quote.canonicalHash}
                              >
                                {quote.canonicalHash.slice(0, 16)}…
                              </span>
                            </div>
                            <div className="meta-kv-item">
                              <span className="meta-kv-key">Garantía / Entrega</span>
                              <span className="meta-kv-val">
                                {quote.extracted.warrantyMonths !== null
                                  ? `${quote.extracted.warrantyMonths} meses`
                                  : 'No especificada'}{' '}
                                ·{' '}
                                {quote.extracted.deliveryWeeks !== null
                                  ? `${quote.extracted.deliveryWeeks} sem`
                                  : 'Entrega N/D'}
                              </span>
                            </div>
                            <div className="meta-kv-item">
                              <span className="meta-kv-key">Referencia de duplicado</span>
                              <span className="meta-kv-val">
                                {quote.duplicateOfId
                                  ? `${quote.duplicateOfLabel ?? quote.duplicateOfId} (${quote.duplicateOfId})`
                                  : 'Original (sin duplicado previo)'}
                              </span>
                            </div>
                            <div className="meta-kv-item">
                              <span className="meta-kv-key">Recibida</span>
                              <span className="meta-kv-val">{quote.receivedAt}</span>
                            </div>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
