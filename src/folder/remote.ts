// Folders the Kuukou server holds, read over HTTP. A RemoteFile stands in for a picked File: the
// readers use only its size, name, slice() and the reads, so resolveDataFolder and
// resolveXplaneFolder take these unchanged. A slice is read with a Range request, so a chart is
// fetched without its whole container.

import type {FolderKind} from './pick.ts';
import type {PickedFile} from './resolve.ts';

// slice() is left out of the implements clause: it gives a RemoteFile, which is not a whole Blob.
export class RemoteFile implements Pick<Blob, 'size' | 'arrayBuffer' | 'text'> {
  readonly url: string;
  /** The base name of the URL's path, as File.name gives it. */
  readonly name: string;
  readonly size: number;
  /** Where this file (or slice) starts in the whole file, and the whole file's size. */
  readonly #start: number;
  readonly #total: number;

  constructor(url: string, size: number, start = 0, total = size) {
    this.url = url;
    this.size = size;
    this.#start = start;
    this.#total = total;
    this.name = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
  }

  /** As Blob.slice: offsets within this file, negative ones counted from its end; nothing is fetched until it is read. */
  slice(start = 0, end = this.size): RemoteFile {
    const at = (n: number) => Math.min(this.size, Math.max(0, n < 0 ? this.size + n : n));
    const from = at(start);
    const to = Math.max(from, at(end));
    return new RemoteFile(this.url, to - from, this.#start + from, this.#total);
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    if (this.size === 0) return new ArrayBuffer(0);
    const whole = this.#start === 0 && this.size === this.#total;
    const res = await fetch(this.url, whole ? undefined : {headers: {Range: `bytes=${this.#start}-${this.#start + this.size - 1}`}});
    if (!res.ok) throw new Error(`${this.name}: the server answered ${res.status}`);
    const bytes = await res.arrayBuffer();
    // A server that ignores Range sends the whole file.
    return !whole && res.status === 200 ? bytes.slice(this.#start, this.#start + this.size) : bytes;
  }

  async text(): Promise<string> {
    return new TextDecoder().decode(await this.arrayBuffer());
  }
}

/** The Kuukou server holds no folder of that kind (its manifest answered 404). */
export class NoRemoteFolderError extends Error {
  override name = 'NoRemoteFolderError';
  constructor(kind: FolderKind) {
    super(`The server has no ${kind} folder`);
  }
}

/**
 * The files of the folder of that kind the Kuukou server holds (its paths relative to the folder's base), as picked files.
 * `appRoot` is the app's own folder URL; a worker, whose location is under assets/, passes the page's.
 */
export async function remoteFolder(kind: FolderKind, appRoot: string = globalThis.location.href): Promise<PickedFile[]> {
  const base = new URL(`../kuukou/api/files/${kind}/`, appRoot).href;
  const res = await fetch(`${base}?manifest`);
  if (res.status === 404) throw new NoRemoteFolderError(kind);
  if (!res.ok) throw new Error(`The server could not list its ${kind} folder (it answered ${res.status})`);
  const manifest = (await res.json()) as {path: string; size: number}[];
  return manifest.map(({path, size}) => ({path, file: new RemoteFile(base + path.split('/').map(encodeURIComponent).join('/'), size) as unknown as File}));
}
