// Where apt.dat's text comes from: a picked file, or the Kuukou server's copy over HTTP. The index build
// asks each for the text as a stream (with progress) and for the identity the stored index is kept under.
import {blobText} from './blob-text.ts';
import {fileIdentity, remoteIdentity} from './airport-store.ts';

export interface AptDatSource {
  /** What the stored index is keyed by; undefined when the file has none (the index is built but not stored). */
  identity(): Promise<string | undefined>;
  /**
   * The text in chunks; `onFraction` gets the share read so far, or is never called when the size is unknown.
   * `onIdentity` gets the identity of the copy actually read, before its first chunk: the index is stored under it, since the file may change after `identity()`.
   */
  text(onFraction: (fraction: number) => void, onIdentity?: (identity: string | undefined) => void): AsyncIterable<string>;
}

export function fileAptDat(file: File): AptDatSource {
  return {
    identity: async () => fileIdentity(file),
    text: (onFraction, onIdentity) => {
      onIdentity?.(fileIdentity(file));
      return blobText(file, (read) => onFraction(file.size > 0 ? read / file.size : 1));
    },
  };
}

/** The apt.dat the Kuukou server serves from its xplane-airports folder. */
export class RemoteAptDat implements AptDatSource {
  readonly url: string;
  constructor(url: string) {
    this.url = url;
  }

  async identity(): Promise<string | undefined> {
    try {
      const res = await fetch(this.url, {method: 'HEAD'});
      return res.ok ? remoteIdentity(res.headers) : undefined;
    } catch {
      return undefined;
    }
  }

  async *text(onFraction: (fraction: number) => void, onIdentity?: (identity: string | undefined) => void): AsyncIterable<string> {
    const res = await fetch(this.url);
    if (!res.ok || !res.body) throw new Error(`apt.dat: the server answered ${res.status}`);
    onIdentity?.(remoteIdentity(res.headers));
    const total = Number(res.headers.get('Content-Length'));
    let read = 0;
    const counted = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
      transform(chunk, controller) {
        read += chunk.byteLength;
        if (total > 0) onFraction(Math.min(1, read / total));
        controller.enqueue(chunk);
      },
    });
    const reader = res.body.pipeThrough(counted).pipeThrough(new TextDecoderStream()).getReader();
    try {
      for (;;) {
        const {done, value} = await reader.read();
        if (done) break;
        if (value) yield value;
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
}
