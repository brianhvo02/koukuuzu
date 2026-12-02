import {deflateSync} from 'node:zlib';
import {describe, expect, it} from 'vitest';
import {inflate} from './inflate.ts';
import {TclFormatError} from './reader.ts';

function sample(n: number): Uint8Array {
  // Compressible but not trivial: a slow pseudo-random walk.
  const out = new Uint8Array(n);
  let x = 12345;
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) >>> 0;
    out[i] = i > 0 && x % 5 !== 0 ? out[i - 1]! : x >>> 24;
  }
  return out;
}

describe('inflate', () => {
  it('inflates a zlib stream with dynamic Huffman blocks', () => {
    const data = sample(70_000);
    expect(inflate(new Uint8Array(deflateSync(data)), data.length)).toEqual(data);
  });

  it('inflates fixed Huffman blocks', () => {
    const data = new TextEncoder().encode('abcabcabcabc hello hello');
    expect(inflate(new Uint8Array(deflateSync(data, {strategy: 4})), data.length)).toEqual(data);
  });

  it('inflates stored blocks', () => {
    const data = sample(1000);
    expect(inflate(new Uint8Array(deflateSync(data, {level: 0})), data.length)).toEqual(data);
  });

  it('stops when the expected size is reached, even if the stream has no end', () => {
    const data = sample(20_000);
    const z = new Uint8Array(deflateSync(data));
    // Drop the Adler-32 and the last few compressed bytes' worth of trailer.
    expect(inflate(z.subarray(0, z.length - 4), data.length)).toEqual(data);
  });

  it('throws TclFormatError when the data ends before the expected size', () => {
    const z = new Uint8Array(deflateSync(sample(20_000)));
    expect(() => inflate(z.subarray(0, 200), 20_000)).toThrow(TclFormatError);
  });

  it('throws TclFormatError on a bad zlib header', () => {
    expect(() => inflate(new Uint8Array([0x12, 0x34, 0, 0]), 4)).toThrow(TclFormatError);
  });
});
