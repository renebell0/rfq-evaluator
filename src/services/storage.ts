import type { AuditEvent, RfiDraft, RfqParameters } from '../domain/types.ts';
import type { IngestibleQuoteRecord } from './quoteIngestion.ts';

export const LEGACY_LOCAL_STORAGE_KEY = 'rfq-evaluator-state-v1';
const DB_NAME = 'rfq-evaluator-db';
const DB_VERSION = 1;
const STORE_NAME = 'app_state';
const STATE_KEY = 'current';

export interface PersistedAppState {
  records: IngestibleQuoteRecord[];
  params: RfqParameters;
  rfiDrafts: RfiDraft[];
  auditLog: AuditEvent[];
}

function isValidPersistedState(value: unknown): value is PersistedAppState {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const candidate = value as Partial<PersistedAppState>;
  return (
    Array.isArray(candidate.records) &&
    Boolean(candidate.params) &&
    Array.isArray(candidate.rfiDrafts) &&
    Array.isArray(candidate.auditLog)
  );
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof globalThis.indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = globalThis.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readFromIdb(db: IDBDatabase): Promise<PersistedAppState | null> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(STATE_KEY);
      req.onsuccess = () => {
        resolve(isValidPersistedState(req.result) ? req.result : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function writeToIdb(db: IDBDatabase, state: PersistedAppState): Promise<void> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(state, STATE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function clearIdb(db: IDBDatabase): Promise<void> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(STATE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function readLegacyLocalStorage(): PersistedAppState | null {
  try {
    const raw = globalThis.localStorage?.getItem(LEGACY_LOCAL_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as unknown;
    return isValidPersistedState(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function clearLegacyLocalStorage(): void {
  try {
    globalThis.localStorage?.removeItem(LEGACY_LOCAL_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

/**
 * Loads persisted state from IndexedDB. If empty, migrates any legacy
 * localStorage state into IndexedDB and clears the legacy key.
 */
export async function loadAppState(): Promise<PersistedAppState | null> {
  const db = await openDatabase();
  if (db) {
    try {
      const idbState = await readFromIdb(db);
      if (idbState) {
        return idbState;
      }

      const legacy = readLegacyLocalStorage();
      if (legacy) {
        await writeToIdb(db, legacy);
        clearLegacyLocalStorage();
        return legacy;
      }
      return null;
    } finally {
      db.close();
    }
  }

  return readLegacyLocalStorage();
}

export async function saveAppStateImmediate(
  state: PersistedAppState,
): Promise<void> {
  const db = await openDatabase();
  if (db) {
    try {
      await writeToIdb(db, state);
      return;
    } finally {
      db.close();
    }
  }

  try {
    globalThis.localStorage?.setItem(
      LEGACY_LOCAL_STORAGE_KEY,
      JSON.stringify(state),
    );
  } catch {
    // Ignore quota errors in fallback
  }
}

export async function clearAppState(): Promise<void> {
  clearLegacyLocalStorage();
  const db = await openDatabase();
  if (db) {
    try {
      await clearIdb(db);
    } finally {
      db.close();
    }
  }
}

/**
 * Creates a debounced asynchronous writer (default 300ms) for IndexedDB persistence.
 */
export function createDebouncedStateSaver(delayMs = 300): {
  scheduleSave: (state: PersistedAppState) => void;
  cancelPending: () => void;
} {
  let timerId: ReturnType<typeof globalThis.setTimeout> | null = null;

  return {
    scheduleSave(state: PersistedAppState) {
      if (timerId !== null) {
        globalThis.clearTimeout(timerId);
      }
      timerId = globalThis.setTimeout(() => {
        timerId = null;
        void saveAppStateImmediate(state);
      }, delayMs);
    },
    cancelPending() {
      if (timerId !== null) {
        globalThis.clearTimeout(timerId);
        timerId = null;
      }
    },
  };
}
