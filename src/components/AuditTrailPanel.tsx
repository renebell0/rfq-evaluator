import { useState } from 'react';
import { History } from 'lucide-react';
import type { AuditEvent } from '../domain/types.ts';

interface AuditTrailPanelProps {
  events: AuditEvent[];
}

const AUDIT_BATCH_SIZE = 50;

export function AuditTrailPanel({ events }: AuditTrailPanelProps) {
  const [visibleLimit, setVisibleLimit] = useState<number>(AUDIT_BATCH_SIZE);

  const visibleEvents = events.slice(0, visibleLimit);
  const hasMore = visibleLimit < events.length;

  return (
    <section className="panel" aria-label="Registro de auditoría cronológico">
      <div className="panel-header">
        <h2 className="panel-title">
          <History size={14} />
          Registro de Auditoría Inmutable
        </h2>
        <span className="panel-subtitle mono-tabular">
          {visibleEvents.length} / {events.length}{' '}
          {events.length === 1 ? 'evento' : 'eventos'}
        </span>
      </div>

      <div className="audit-list">
        {events.length === 0 ? (
          <div className="panel-body">
            <span className="panel-subtitle">Sin eventos registrados.</span>
          </div>
        ) : (
          visibleEvents.map((event) => (
            <div key={event.id} className="audit-item">
              <div className="audit-top">
                <span className="audit-type">{event.type}</span>
                <time className="audit-time" dateTime={event.timestamp}>
                  {event.timestamp}
                </time>
              </div>
              <div className="audit-summary">{event.summary}</div>
              {event.details && <div className="audit-details">{event.details}</div>}
            </div>
          ))
        )}
      </div>

      {hasMore && (
        <div className="pagination-bar">
          <span className="mono-tabular">
            Mostrando {visibleEvents.length} de {events.length} eventos
          </span>
          <button
            type="button"
            className="btn"
            onClick={() => setVisibleLimit((prev) => prev + AUDIT_BATCH_SIZE)}
          >
            Cargar 50 más
          </button>
        </div>
      )}
    </section>
  );
}
