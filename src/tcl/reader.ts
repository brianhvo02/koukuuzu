// Bounds-checked little-endian cursor over TCL bytes.

export class TclFormatError extends Error {
  override name = 'TclFormatError';
  /** Byte offset in the file where the problem was found. */
  readonly offset: number;
  constructor(message: string, offset: number) {
    super(`${message} (at byte ${offset})`);
    this.offset = offset;
  }
}

export class Reader {
  offset: number;
  private readonly data: Uint8Array;
  private readonly view: DataView;

  /** Reads stop at the end of `bytes`; pass a subarray to bound reads to one picture. */
  constructor(bytes: Uint8Array, offset = 0) {
    this.data = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.offset = offset;
  }

  remaining(): number {
    return this.data.length - this.offset;
  }

  private take(n: number): number {
    const at = this.offset;
    if (n < 0 || at + n > this.data.length) {
      throw new TclFormatError(`Read of ${n} bytes runs past the end (${this.data.length})`, at);
    }
    this.offset = at + n;
    return at;
  }

  u8(): number {
    return this.data[this.take(1)]!;
  }
  u16(): number {
    return this.view.getUint16(this.take(2), true);
  }
  i16(): number {
    return this.view.getInt16(this.take(2), true);
  }
  u32(): number {
    return this.view.getUint32(this.take(4), true);
  }
  i32(): number {
    return this.view.getInt32(this.take(4), true);
  }
  f32(): number {
    return this.view.getFloat32(this.take(4), true);
  }
  bytes(n: number): Uint8Array {
    const at = this.take(n);
    return this.data.subarray(at, at + n);
  }
  skip(n: number): void {
    this.take(n);
  }

  cstring(): string {
    const end = this.data.indexOf(0, this.offset);
    if (end < 0) throw new TclFormatError('String has no terminating NUL', this.offset);
    const s = latin1(this.data.subarray(this.offset, end));
    this.offset = end + 1;
    return s;
  }
}

export function latin1(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return s;
}
