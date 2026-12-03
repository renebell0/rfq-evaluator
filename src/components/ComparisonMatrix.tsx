import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Search,
  ShieldCheck,
  Table2,
} from 'lucide-react';
import type { EvaluatedQuote, ValidationStatus } from '../domain/types.ts';

interface ComparisonMatrixProps {
  quotes: EvaluatedQuote[];
}

type MatrixFilter = 'ALL' | 'COMPARABLE' | 'BLOCKED' | 'DUPLICATE' | 'WITH_GAPS';

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

const FILTER_OPTIONS: Array<{ value: MatrixFilter; label: string }> = [
  { value: 'ALL', label: 'Todas' },
  { value: 'COMPARABLE', label: 'Comparables' },
  { value: 'WITH_GAPS', label: 'Con faltantes' },
  { value: 'BLOCKED', label: 'Bloqueadas' },
  { value: 'DUPLICATE', label: 'Duplicadas' },
];

function getStatusBadgeClass(status: ValidationStatus): string {
  switch (status) {
    case 'VALID':
      return 'status-badge status-valid';
    case 'VALID_WITH_GAPS':
      return 'status-badge status-valid-gaps';
    case 'NON_COMPARABLE_RATING':
    case 'BELOW_MIN_POWER':
      return 'status-badge status-non-comparable';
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

function matchesFilter(quote: EvaluatedQuote, filter: MatrixFilter): boolean {
  switch (filter) {
    case 'ALL':
      return true;
    case 'COMPARABLE':
      return quote.isComparable;
    case 'BLOCKED':
      return !quote.isComparable && quote.status !== 'DUPLICATE_EXCLUDED';
    case 'DUPLICATE':
      return quote.status === 'DUPLICATE_EXCLUDED';
    case 'WITH_GAPS':
      return quote.gaps.length > 0 && quote.status !== 'DUPLICATE_EXCLUDED';
  }
}

export function ComparisonMatrix({ quotes }: ComparisonMatrixProps) {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<MatrixFilter>('ALL');
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(10);

  const filteredQuotes = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return quotes.filter((quote) => {
      if (!matchesFilter(quote, statusFilter)) {
        return false;
      }
      if (!query) {
        return true;
      }
      const haystack = [
        quote.label,
        quote.extracted.supplierName ?? '',
        quote.extracted.modelName ?? '',
        quote.extracted.quoteCode ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [quotes, searchQuery, statusFilter]);

  const totalCount = filteredQuotes.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  useEffect(() => {
    setPage(1);
  }, [searchQuery, statusFilter, quotes.length, pageSize]);

  const safePage = Math.min(page, totalPages);
  const startIndex = (safePage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, totalCount);
  const visibleQuotes = filteredQuotes.slice(startIndex, endIndex);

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

      <div className="filter-toolbar">
        <div className="filter-search-wrap">
          <Search size={14} className="filter-search-icon" />
          <input
            type="search"
            className="input filter-search-input"
            placeholder="Buscar proveedor, modelo, código o etiqueta..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Buscar cotizaciones"
          />
        </div>

        <div className="filter-pills" role="group" aria-label="Filtrar por estado">
          {FILTER_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`filter-pill-btn ${
                statusFilter === option.value ? 'is-active' : ''
              }`}
              onClick={() => setStatusFilter(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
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
            {visibleQuotes.length === 0 ? (
              <tr>
                <td colSpan={8} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '24px' }}>
                  No hay cotizaciones que coincidan con el filtro actual.
                </td>
              </tr>
            ) : (
              visibleQuotes.map((quote) => {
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
                        {isDuplicate ? 'Excluida' : formatUsd(quote.normalizedUsd)}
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
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="pagination-bar">
        <span className="mono-tabular">
          {totalCount === 0
            ? 'Mostrando 0 de 0'
            : `Mostrando ${startIndex + 1}–${endIndex} de ${totalCount}`}
        </span>
        <div className="pagination-controls">
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '12px',
              color: '#475569',
            }}
          >
            <span>Ver:</span>
            <select
              className="select"
              style={{ padding: '4px 8px', fontSize: '12px' }}
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              aria-label="Filas por página en matriz"
            >
              {PAGE_SIZE_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn"
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            <ChevronLeft size={14} />
            Anterior
          </button>
          <span className="mono-tabular">
            Página {safePage} / {totalPages}
          </span>
          <button
            type="button"
            className="btn"
            disabled={safePage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          >
            Siguiente
            <ChevronRight size={14} />
          </button>
        </div>
      </div>
    </section>
  );
}
