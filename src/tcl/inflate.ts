// Minimal zlib/deflate decoder. Raster data in TCL files is a zlib stream that is cut off
// before its end marker and checksum, which the browser's DecompressionStream rejects, so
// the output size from the record header decides when to stop.

import {TclFormatError} from './reader.ts';

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** Canonical Huffman table: symbols sorted by code, and the count of codes per length. */
interface Huffman {
  counts: Uint16Array;
  symbols: Uint16Array;
}

function huffman(lengths: ArrayLike<number>): Huffman {
  const counts = new Uint16Array(16);
  for (let i = 0; i < lengths.length; i++) counts[lengths[i]!]!++;
  counts[0] = 0;
  const offsets = new Uint16Array(16);
  for (let i = 1; i < 16; i++) offsets[i] = offsets[i - 1]! + counts[i - 1]!;
  const symbols = new Uint16Array(lengths.length);
  for (let i = 0; i < lengths.length; i++) if (lengths[i]! !== 0) symbols[offsets[lengths[i]!]!++] = i;
  return {counts, symbols};
}

const FIXED_LITERALS = huffman(Array.from({length: 288}, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8)));
const FIXED_DISTANCES = huffman(new Array(30).fill(5));

/** Inflates a zlib stream to exactly `size` bytes. */
export function inflate(data: Uint8Array, size: number): Uint8Array {
  if (data.length < 2 || (data[0]! & 0x0f) !== 8 || ((data[0]! << 8) | data[1]!) % 31 !== 0 || data[1]! & 0x20) {
    throw new TclFormatError('Raster data is not a zlib stream', 0);
  }
  const out = new Uint8Array(size);
  let pos = 2;
  let bitBuffer = 0;
  let bitCount = 0;
  let written = 0;

  const short = () => new TclFormatError(`Compressed data ends after ${written} of ${size} bytes`, pos);
  const bits = (n: number): number => {
    while (bitCount < n) {
      if (pos >= data.length) throw short();
      bitBuffer |= data[pos++]! << bitCount;
      bitCount += 8;
    }
    const v = bitBuffer & ((1 << n) - 1);
    bitBuffer >>>= n;
    bitCount -= n;
    return v;
  };
  const decode = (h: Huffman): number => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len < 16; len++) {
      code |= bits(1);
      const count = h.counts[len]!;
      if (code - count < first) return h.symbols[index + (code - first)]!;
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    throw new TclFormatError('Bad Huffman code in raster data', pos);
  };

  while (written < size) {
    const final = bits(1);
    const type = bits(2);
    if (type === 0) {
      bitBuffer = 0;
      bitCount = 0;
      if (pos + 4 > data.length) throw short();
      const len = data[pos]! | (data[pos + 1]! << 8);
      pos += 4;
      if (pos + len > data.length) throw short();
      const n = Math.min(len, size - written);
      out.set(data.subarray(pos, pos + n), written);
      written += n;
      pos += len;
    } else if (type === 1 || type === 2) {
      let literals = FIXED_LITERALS;
      let distances = FIXED_DISTANCES;
      if (type === 2) {
        const nl = bits(5) + 257;
        const nd = bits(5) + 1;
        const nc = bits(4) + 4;
        const codeLengths = new Uint8Array(19);
        for (let i = 0; i < nc; i++) codeLengths[CODE_ORDER[i]!] = bits(3);
        const codes = huffman(codeLengths);
        const lengths = new Uint8Array(nl + nd);
        for (let i = 0; i < nl + nd; ) {
          const sym = decode(codes);
          if (sym < 16) {
            lengths[i++] = sym;
          } else {
            const prev = sym === 16 ? (lengths[i - 1] ?? 0) : 0;
            let repeat = sym === 16 ? 3 + bits(2) : sym === 17 ? 3 + bits(3) : 11 + bits(7);
            if (i + repeat > nl + nd) throw new TclFormatError('Bad code lengths in raster data', pos);
            while (repeat-- > 0) lengths[i++] = prev;
          }
        }
        literals = huffman(lengths.subarray(0, nl));
        distances = huffman(lengths.subarray(nl));
      }
      for (;;) {
        const sym = decode(literals);
        if (sym < 256) {
          out[written++] = sym;
          if (written === size) return out;
        } else if (sym === 256) {
          break;
        } else {
          if (sym > 285) throw new TclFormatError('Bad length code in raster data', pos);
          let len = LENGTH_BASE[sym - 257]! + bits(LENGTH_EXTRA[sym - 257]!);
          const d = decode(distances);
          if (d > 29) throw new TclFormatError('Bad distance code in raster data', pos);
          const dist = DIST_BASE[d]! + bits(DIST_EXTRA[d]!);
          if (dist > written) throw new TclFormatError('Raster data refers before its start', pos);
          while (len-- > 0 && written < size) {
            out[written] = out[written - dist]!;
            written++;
          }
          if (written === size) return out;
        }
      }
    } else {
      throw new TclFormatError('Bad block type in raster data', pos);
    }
    if (final && written < size) throw short();
  }
  return out;
}
