// Folder picking. Chrome and Edge get showDirectoryPicker, and the handle is
// kept in IndexedDB so the folder can be reopened on later visits. Safari and
// Firefox get a one-shot <input type="file" webkitdirectory>.
import type {PickedFile} from './resolve.ts';

// Minimal shapes of the File System Access API we use, so tests can supply fakes.
export interface FileHandle {
  kind: 'file';
  name: string;
  getFile(): Promise<File>;
}

export interface DirHandle {
  kind: 'directory';
  name: string;
  values(): AsyncIterable<DirHandle | FileHandle>;
  getDirectoryHandle?(name: string): Promise<DirHandle>;
  getFileHandle?(name: string): Promise<FileHandle>;
  queryPermission?(descriptor: {mode: 'read'}): Promise<PermissionState>;
  requestPermission?(descriptor: {mode: 'read'}): Promise<PermissionState>;
}

export interface HandleStore {
  get(): Promise<DirHandle | undefined>;
  set(handle: DirHandle): Promise<void>;
  /** Forgets this folder only; the other kind's handle is untouched. */
  clear(): Promise<void>;
}

export type FolderKind = 'jeppesen' | 'xplane';

/** Only these subfolders are walked; everything else under Jeppesen/ is irrelevant and can be large. */
// The charts, their fonts, and the navigation database (C2E4/Data1|Data2/J3N, J3N4).
const DESCEND_INTO = new Set(['common', 'terminalcharts', 'fonts', 'c2e4', 'data1', 'data2', 'j3n', 'j3n4']);

// X-Plane: Custom Data and the default data it falls back to, airspaces and ATC data. Never CIFP (about 17,000 files, unread here).
const XPLANE_DESCEND_INTO = new Set(['custom data', 'resources', 'default data', 'airspaces', '1200 atc data', 'earth nav data']);

// apt.dat sits in one place only, found by path: the X-Plane 12 Global Scenery beside it (tens of thousands of files) is never entered.
const XPLANE_PATHS = new Set(['global scenery', 'global scenery/global airports', 'global scenery/global airports/earth nav data']);

export async function walkDirectory(root: DirHandle, kind: FolderKind = 'jeppesen'): Promise<PickedFile[]> {
  const descendInto = kind === 'xplane' ? XPLANE_DESCEND_INTO : DESCEND_INTO;
  const out: PickedFile[] = [];
  async function walk(dir: DirHandle, prefix: string): Promise<void> {
    for await (const entry of dir.values()) {
      if (entry.kind === 'file') {
        out.push({path: prefix + entry.name, file: await entry.getFile()});
      } else if (descendInto.has(entry.name.toLowerCase()) || (kind === 'xplane' && XPLANE_PATHS.has(`${prefix}${entry.name}`.toLowerCase()))) {
        await walk(entry, `${prefix}${entry.name}/`);
      }
    }
  }
  await walk(root, '');
  return out;
}

/** Files from <input webkitdirectory>; their webkitRelativePath starts with the picked folder's name. */
export function filesFromFileList(list: ArrayLike<File>): PickedFile[] {
  return Array.from(list, (file) => {
    const relative = file.webkitRelativePath || file.name;
    const slash = relative.indexOf('/');
    return {path: slash === -1 ? relative : relative.slice(slash + 1), file};
  });
}

const DB_NAME = 'koukuuzu';
const STORE = 'handles';
const KEYS: Record<FolderKind, string> = {jeppesen: 'jeppesen', xplane: 'xplane'};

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

export function idbHandleStoreFor(kind: FolderKind): HandleStore {
  const key = KEYS[kind];
  return {
    get: () => withStore<DirHandle | undefined>('readonly', (s) => s.get(key) as IDBRequest<DirHandle | undefined>),
    set: async (handle) => {
      await withStore('readwrite', (s) => s.put(handle, key));
    },
    clear: async () => {
      await withStore('readwrite', (s) => s.delete(key));
    },
  };
}

export const idbHandleStore: HandleStore = idbHandleStoreFor('jeppesen');

type DirectoryPicker = (options?: {id?: string; mode?: 'read'}) => Promise<DirHandle>;

function directoryPicker(): DirectoryPicker | undefined {
  return (globalThis as {showDirectoryPicker?: DirectoryPicker}).showDirectoryPicker;
}

export function canRememberFolder(): boolean {
  return directoryPicker() !== undefined;
}

function pickWithInput(): Promise<PickedFile[]> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.webkitdirectory = true;
    input.multiple = true;
    input.style.display = 'none';
    input.addEventListener('change', () => {
      input.remove();
      resolve(filesFromFileList(input.files ?? []));
    });
    input.addEventListener('cancel', () => {
      input.remove();
      reject(new DOMException('No folder was picked', 'AbortError'));
    });
    document.body.append(input);
    input.click();
  });
}

const PICKER_IDS: Record<FolderKind, string> = {jeppesen: 'koukuuzu-jeppesen', xplane: 'koukuuzu-xplane'};

/**
 * Asks the user for the Jeppesen (or X-Plane) folder: its files, and the picked directory handle too (absent where the
 * browser gives only a file list). Rejects with an AbortError if they cancel.
 */
export async function pickFolderWithHandle(store?: HandleStore, kind: FolderKind = 'jeppesen'): Promise<{files: PickedFile[]; handle?: DirHandle}> {
  const picker = directoryPicker();
  if (!picker) return {files: await pickWithInput()};
  const handle = await picker({id: PICKER_IDS[kind], mode: 'read'});
  try {
    await (store ?? idbHandleStoreFor(kind)).set(handle);
  } catch {
    // Remembering the folder is a convenience; picking still succeeded.
  }
  return {files: await walkDirectory(handle, kind), handle};
}

/**
 * Reopens the folder picked on an earlier visit. Returns null when there is
 * none, when read permission is not granted, or when it can no longer be read.
 * Pass `prompt: true` only from a user gesture; browsers require one to ask.
 */
export async function reopenSavedFolderWithHandle(options: {store?: HandleStore; prompt?: boolean; kind?: FolderKind} = {}): Promise<{files: PickedFile[]; handle?: DirHandle} | null> {
  const store = options.store ?? idbHandleStoreFor(options.kind ?? 'jeppesen');
  try {
    const handle = await store.get();
    if (!handle) return null;
    let permission = (await handle.queryPermission?.({mode: 'read'})) ?? 'granted';
    if (permission === 'prompt' && options.prompt) {
      permission = (await handle.requestPermission?.({mode: 'read'})) ?? 'denied';
    }
    if (permission !== 'granted') return null;
    return {files: await walkDirectory(handle, options.kind), handle};
  } catch {
    return null;
  }
}
