// Font list file (jeppesen.tfl): maps the font ids used by text records to face names.
//
//   magic "YO", u8 version, u8 count, then count × (u16 id, u16 offset of a NUL-terminated
//   name from the start of the file), the names, and a 4-byte checksum.

import {Reader, TclFormatError} from './reader.ts';

export function parseTfl(bytes: Uint8Array): Map<number, string> {
  const r = new Reader(bytes);
  if (bytes.length < 4 || r.u8() !== 0x59 || r.u8() !== 0x4f) throw new TclFormatError('Not a font list file (no YO magic)', 0);
  r.u8(); // version
  const count = r.u8();
  const fonts = new Map<number, string>();
  for (let k = 0; k < count; k++) {
    const id = r.u16();
    const offset = r.u16();
    if (offset >= bytes.length) throw new TclFormatError(`Font ${id} name offset ${offset} is past the end`, r.offset - 2);
    fonts.set(id, new Reader(bytes, offset).cstring());
  }
  return fonts;
}
