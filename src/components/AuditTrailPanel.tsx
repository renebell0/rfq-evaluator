import { History } from 'lucide-react';
import type { AuditEvent } from '../domain/types.ts';

interface AuditTrailPanelProps {
  events: AuditEvent[];
}

export function AuditTrailPanel({ events }: AuditTrailPanelProps) {
  return (
    <section className="panel" aria-label="Registro de auditoría cronológico">
      <div className="panel-header">
        <h2 className="panel-title">
          <History size={14} />
          Registro de Auditoría Inmutable
        </h2>
        <span className="panel-subtitle mono-tabular">
          {events.length} {events.length === 1 ? 'evento' : 'eventos'}
        </span>
      </div>

      <div className="audit-list">
        {events.length === 0 ? (
          <div className="panel-body">
            <span className="panel-subtitle">Sin eventos registrados.</span>
          </div>
        ) : (
          events.map((event) => (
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
    </section>
  );
}
