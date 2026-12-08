/**
 * Zero-dependency IndexedDB persistence for split-file WebDAV Notes:
 * - `meta` store holds lightweight `index` (groups + item metadata without body text).
 * - `bodies` store holds per-note Markdown bodies keyed by `id`, lifting the ~5 MB localStorage ceiling.
 * - Automatically migrates legacy `localStorage` single-JSON datasets on first load.
 * - Falls back gracefully to `localStorage` if IndexedDB is unavailable in restricted environments.
 */

const IDB_NAME = 'webdav_notes_idb_v1';
const IDB_VERSION = 1;
const STORE_META = 'meta';
const STORE_BODIES = 'bodies';
const INDEX_KEY = 'index';

let cachedDbPromise = null;

function isIndexedDBAvailable() {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

function openDatabase() {
  if (!isIndexedDBAvailable()) {
    return Promise.resolve(null);
  }
  if (cachedDbPromise) return cachedDbPromise;

  cachedDbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META);
        }
        if (!db.objectStoreNames.contains(STORE_BODIES)) {
          db.createObjectStore(STORE_BODIES, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          cachedDbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        cachedDbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        cachedDbPromise = null;
        resolve(null);
      };
    } catch {
      cachedDbPromise = null;
      resolve(null);
    }
  });

  return cachedDbPromise;
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

/**
 * Load dataset from IndexedDB; transparently migrates legacy localStorage if present.
 */
export async function loadDatasetFromStore({
  legacyStorageKey,
  normalizeDataset,
  buildSplitIndex,
  hydrateDatasetFromIndex,
  createStarterDataset,
}) {
  const db = await openDatabase();
  if (db) {
    try {
      const tx = db.transaction([STORE_META, STORE_BODIES], 'readonly');
      const indexData = await reqToPromise(tx.objectStore(STORE_META).get(INDEX_KEY));
      const bodyRows = await reqToPromise(tx.objectStore(STORE_BODIES).getAll());
      await txDone(tx);

      if (indexData && Array.isArray(indexData.groups) && Array.isArray(indexData.items)) {
        const bodyMap = new Map();
        for (const row of bodyRows || []) {
          if (row && row.id) bodyMap.set(String(row.id), row);
        }
        return {
          dataset: hydrateDatasetFromIndex(indexData, bodyMap),
          backend: 'idb',
          migratedFromLegacy: false,
        };
      }
    } catch (err) {
      console.warn('IndexedDB read failed, checking fallback:', err);
    }
  }

  // Check legacy localStorage dataset
  let legacyDataset = null;
  try {
    const raw = localStorage.getItem(legacyStorageKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.groups) && Array.isArray(parsed.items)) {
        legacyDataset = normalizeDataset(parsed);
      }
    }
  } catch (err) {
    console.warn('Legacy localStorage read failed:', err);
  }

  const initial = legacyDataset || createStarterDataset();

  if (db) {
    try {
      await saveDatasetToStore(initial, {
        buildSplitIndex,
        legacyStorageKey,
        dirtyBodyIds: null,
        clearLegacyAfterIdb: Boolean(legacyDataset),
      });
      return {
        dataset: initial,
        backend: 'idb',
        migratedFromLegacy: Boolean(legacyDataset),
      };
    } catch (err) {
      console.warn('IndexedDB initial save failed, keeping localStorage:', err);
    }
  }

  try {
    localStorage.setItem(legacyStorageKey, JSON.stringify(initial));
  } catch {}

  return {
    dataset: initial,
    backend: 'localStorage',
    migratedFromLegacy: false,
  };
}

/**
 * Persist index metadata and updated bodies atomically into IndexedDB.
 * - Pass `dirtyBodyIds: null` to persist all currently loaded bodies.
 * - Pass `dirtyBodyIds: []` when only metadata (title/order/group/tags) changed.
 * - Pass `dirtyBodyIds: [id1, ...]` when specific note bodies changed.
 */
export async function saveDatasetToStore(
  dataset,
  {
    buildSplitIndex,
    legacyStorageKey = null,
    dirtyBodyIds = null,
    deletedBodyIds = [],
    clearLegacyAfterIdb = false,
  } = {}
) {
  const db = await openDatabase();
  if (!db) {
    if (legacyStorageKey) {
      try {
        localStorage.setItem(legacyStorageKey, JSON.stringify(dataset));
      } catch {}
    }
    return false;
  }

  const indexPayload = buildSplitIndex(dataset, Date.now(), { preserveStarterSeed: true });
  const itemsById = new Map(dataset.items.map((it) => [it.id, it]));
  const idsToWrite =
    dirtyBodyIds === null
      ? dataset.items.filter((it) => it.contentLoaded !== false && !it.deleted).map((it) => it.id)
      : Array.from(new Set(dirtyBodyIds));

  const tx = db.transaction([STORE_META, STORE_BODIES], 'readwrite');
  const metaStore = tx.objectStore(STORE_META);
  const bodyStore = tx.objectStore(STORE_BODIES);

  metaStore.put(indexPayload, INDEX_KEY);

  const now = Date.now();
  for (const id of idsToWrite) {
    const it = itemsById.get(id);
    if (!it || it.contentLoaded === false) continue;
    if (it.deleted && it.bodyCleaned) {
      bodyStore.delete(id);
      continue;
    }
    bodyStore.put({
      id: it.id,
      content: String(it.content ?? ''),
      contentHash: it.contentHash || '',
      contentUpdatedAt: it.contentUpdatedAt || it.updatedAt || now,
      savedAt: now,
    });
  }

  for (const delId of deletedBodyIds || []) {
    bodyStore.delete(delId);
  }

  await txDone(tx);

  if (clearLegacyAfterIdb && legacyStorageKey) {
    try {
      localStorage.removeItem(legacyStorageKey);
    } catch {}
  }

  return true;
}

/**
 * Fast single-body cache write (used by on-demand loading & background warmup).
 */
export async function saveSingleBodyToStore(item) {
  if (!item || !item.id || item.contentLoaded === false) return false;
  const db = await openDatabase();
  if (!db) return false;
  const tx = db.transaction([STORE_BODIES], 'readwrite');
  tx.objectStore(STORE_BODIES).put({
    id: item.id,
    content: String(item.content ?? ''),
    contentHash: item.contentHash || '',
    contentUpdatedAt: item.contentUpdatedAt || item.updatedAt || Date.now(),
    savedAt: Date.now(),
  });
  await txDone(tx);
  return true;
}
