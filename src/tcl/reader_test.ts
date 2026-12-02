import {describe, expect, it} from 'vitest';
import {Reader, TclFormatError} from './reader.ts';

const bytes = new Uint8Array([0x01, 0xfe, 0xff, 0x78, 0x56, 0x34, 0x12, 0x00, 0x00, 0x80, 0x3f, 0x41, 0x42, 0x00, 0x43]);

describe('Reader', () => {
  it('reads little-endian integers and floats in sequence', () => {
    const r = new Reader(bytes);
    expect(r.u8()).toBe(1);
    expect(r.i16()).toBe(-2);
    r.offset = 1;
    expect(r.u16()).toBe(0xfffe);
    expect(r.u8()).toBe(0x78);
    r.offset = 3;
    expect(r.u32()).toBe(0x12345678);
    r.offset = 1;
    expect(r.i32()).toBe(0x5678fffe);
    r.offset = 7;
    expect(r.f32()).toBe(1);
  });

  it('reads a NUL-terminated string and skips the NUL', () => {
    const r = new Reader(bytes, 11);
    expect(r.cstring()).toBe('AB');
    expect(r.offset).toBe(14);
    expect(r.remaining()).toBe(1);
  });

  it('returns a copy-free view for bytes(n) and advances', () => {
    const r = new Reader(bytes, 11);
    expect([...r.bytes(2)]).toEqual([0x41, 0x42]);
    expect(r.offset).toBe(13);
  });

  it('throws TclFormatError with the offset of a read past the end', () => {
    const r = new Reader(bytes, 14);
    let caught: unknown;
    try {
      r.u16();
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(TclFormatError);
    expect((caught as TclFormatError).offset).toBe(14);
    expect(r.offset).toBe(14);
  });

  it('throws on a string without a terminating NUL', () => {
    expect(() => new Reader(bytes, 14).cstring()).toThrow(TclFormatError);
  });
});
