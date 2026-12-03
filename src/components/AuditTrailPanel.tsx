import { useMemo, useState } from 'react';
import { History, Search } from 'lucide-react';
import type { AuditEvent } from '../domain/types.ts';

interface AuditTrailPanelProps {
  events: AuditEvent[];
}

const AUDIT_BATCH_SIZE = 10;

const EVENT_TYPE_OPTIONS: Array<{ value: 'ALL' | AuditEvent['type']; label: string }> = [
  { value: 'ALL', label: 'Todos los eventos' },
  { value: 'QUOTE_INGESTED', label: 'QUOTE_INGESTED' },
  { value: 'DUPLICATE_DETECTED', label: 'DUPLICATE_DETECTED' },
  { value: 'PARAMS_UPDATED', label: 'PARAMS_UPDATED' },
  { value: 'RFI_EDITED', label: 'RFI_EDITED' },
  { value: 'RFI_COPIED', label: 'RFI_COPIED' },
  { value: 'REPORT_EXPORTED', label: 'REPORT_EXPORTED' },
  { value: 'BASE_LOADED', label: 'BASE_LOADED' },
];

export function AuditTrailPanel({ events }: AuditTrailPanelProps) {
  const [visibleLimit, setVisibleLimit] = useState<number>(AUDIT_BATCH_SIZE);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | AuditEvent['type']>('ALL');

  const filteredEvents = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return events.filter((event) => {
      if (typeFilter !== 'ALL' && event.type !== typeFilter) {
        return false;
      }
      if (!query) {
        return true;
      }
      return (
        event.summary.toLowerCase().includes(query) ||
        (event.details ?? '').toLowerCase().includes(query) ||
        event.type.toLowerCase().includes(query)
      );
    });
  }, [events, searchQuery, typeFilter]);

  const visibleEvents = filteredEvents.slice(0, visibleLimit);
  const hasMore = visibleLimit < filteredEvents.length;

  return (
    <section className="panel" aria-label="Registro de auditoría cronológico">
      <div className="panel-header">
        <h2 className="panel-title">
          <History size={14} />
          Registro de Auditoría Inmutable
        </h2>
        <span className="panel-subtitle mono-tabular">
          {visibleEvents.length} / {filteredEvents.length}{' '}
          {filteredEvents.length === 1 ? 'evento' : 'eventos'}
        </span>
      </div>

      {events.length > 0 && (
        <div className="filter-toolbar">
          <div className="filter-search-wrap" style={{ minWidth: '160px' }}>
            <Search size={14} className="filter-search-icon" />
            <input
              type="search"
              className="input filter-search-input"
              placeholder="Buscar en bitácora..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setVisibleLimit(AUDIT_BATCH_SIZE);
              }}
              aria-label="Buscar eventos de auditoría"
            />
          </div>

          <select
            className="select"
            style={{ padding: '6px 10px', fontSize: '12px' }}
            value={typeFilter}
            onChange={(e) => {
              setTypeFilter(e.target.value as 'ALL' | AuditEvent['type']);
              setVisibleLimit(AUDIT_BATCH_SIZE);
            }}
            aria-label="Filtrar eventos por tipo"
          >
            {EVENT_TYPE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="audit-list">
        {filteredEvents.length === 0 ? (
          <div className="panel-body">
            <div className="notice-bar">
              Ningún evento coincide con el filtro actual.
            </div>
          </div>
        ) : (
          visibleEvents.map((event) => (
            <div key={event.id} className="audit-item">
              <div className="audit-item-head">
                <span className="audit-type">{event.type}</span>
                <span className="audit-time">{event.timestamp}</span>
              </div>
              <div className="audit-summary">{event.summary}</div>
              {event.details && (
                <div className="audit-details">{event.details}</div>
              )}
            </div>
          ))
        )}
      </div>

      {hasMore && (
        <div className="pagination-bar">
          <span className="mono-tabular">
            Mostrando últimos {visibleEvents.length} de {filteredEvents.length}
          </span>
          <button
            type="button"
            className="btn"
            onClick={() => setVisibleLimit((prev) => prev + AUDIT_BATCH_SIZE)}
          >
            Cargar {Math.min(AUDIT_BATCH_SIZE, filteredEvents.length - visibleLimit)} más
          </button>
        </div>
      )}
    </section>
  );
}
