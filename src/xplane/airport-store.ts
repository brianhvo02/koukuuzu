// Keeps the apt.dat airport index in IndexedDB so a big file is read once, not on every visit.
// One record only: a changed file replaces the old index.
import type {AirportIndex, IndexAirport} from './airport-index.ts';

/** Bump when the index's shape or contents change, so stored indexes are rebuilt. */
export const INDEX_FORMAT = 2;

const DB_NAME = 'koukuuzu-airports';
const STORE = 'index';
const KEY = 'current';

interface StoredIndex {identity: string; airports: IndexAirport[]; others: [string, IndexAirport[]][]}

/** "apt.dat:<size>:<lastModified>:f1"; a RemoteFile-like blob without lastModified gives undefined (not stored). */
export function fileIdentity(file: Blob & {name?: string; lastModified?: number}): string | undefined {
  if (typeof file.lastModified !== 'number') return undefined;
  return `apt.dat:${file.size}:${file.lastModified}:f${INDEX_FORMAT}`;
}

/** The server's file: "apt.dat:remote:<etag or last-modified>:f1", or undefined with neither. */
export function remoteIdentity(headers: Headers): string | undefined {
  const version = headers.get('ETag') || headers.get('Last-Modified');
  return version ? `apt.dat:remote:${version}:f${INDEX_FORMAT}` : undefined;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = run(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

export async function loadStoredIndex(identity: string): Promise<AirportIndex | undefined> {
  try {
    const record = await withStore<StoredIndex | undefined>('readonly', (s) => s.get(KEY) as IDBRequest<StoredIndex | undefined>);
    if (!record || record.identity !== identity) return undefined;
    return {airports: new Map(record.airports.map((a) => [a.icao, a])), others: new Map(record.others)};
  } catch {
    return undefined;
  }
}

export async function storeIndex(identity: string, index: AirportIndex): Promise<void> {
  try {
    const record: StoredIndex = {identity, airports: [...index.airports.values()], others: [...index.others]};
    await withStore('readwrite', (s) => s.put(record, KEY));
  } catch {
    // Keeping the index is a convenience; the next visit rebuilds it.
  }
}
