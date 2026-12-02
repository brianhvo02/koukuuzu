// The container of Jeppesen's navigation database (.J3N files in Common/C2E4/DataN/J3N).
// Every table has the same layout:
//
//   u32 version (1), u32 table number, u32 record size, u32 record count, u32 records offset
//   u16 length + the index key's name (NUL-terminated)
//   u32 (index entries, not used here), u32 size of the string bytes
//   the key index (variable)
//   the strings, NUL-terminated, filling the last string-size bytes before the records
//   record count × record size bytes of fixed-size records
//
// All integers are little-endian.

export interface J3nTable {
  table: number;
  recordSize: number;
  count: number;
  /** Name of the key the table is indexed on, e.g. "Lat" or "Airport Key". */
  key: string;
  /** The table's strings (names, cities…), referred to by number from its records. */
  strings: string[];
  /** Where the records start in the file. */
  recordsOffset: number;
  /** Every record, each a view of `recordSize` bytes. Reads the whole record area. */
  records(): Promise<Uint8Array[]>;
}

const HEADER = 20;

export async function openJ3n(file: Blob): Promise<J3nTable> {
  const head = new Uint8Array(await file.slice(0, Math.min(file.size, 4096)).arrayBuffer());
  if (head.length < HEADER + 2) throw new Error('Not a navigation table: too short');
  const v = new DataView(head.buffer);
  const table = v.getUint32(4, true);
  const recordSize = v.getUint32(8, true);
  const count = v.getUint32(12, true);
  const recordsOffset = v.getUint32(16, true);
  if (v.getUint32(0, true) !== 1 || recordSize === 0 || recordsOffset + recordSize * count !== file.size) {
    throw new Error('Not a navigation table: its records do not fill the file');
  }
  const keyLength = v.getUint16(HEADER, true);
  const key = latin1(head.subarray(HEADER + 2, HEADER + 2 + keyLength)).replace(/\0.*$/, '');
  const stringBytes = v.getUint32(HEADER + 2 + keyLength + 4, true);

  // The strings are the last `stringBytes` bytes before the records, NUL-terminated. (The
  // u32 before them is their count in some tables and 0 in others, so it isn't used.)
  const strings: string[] = [];
  if (stringBytes > 0) {
    const area = new Uint8Array(await file.slice(recordsOffset - stringBytes, recordsOffset).arrayBuffer());
    let start = 0;
    while (start < area.length) {
      const end = area.indexOf(0, start);
      const stop = end === -1 ? area.length : end;
      strings.push(latin1(area.subarray(start, stop)));
      start = stop + 1;
    }
  }

  return {
    table,
    recordSize,
    count,
    key,
    strings,
    recordsOffset,
    async records() {
      const bytes = new Uint8Array(await file.slice(recordsOffset, recordsOffset + recordSize * count).arrayBuffer());
      return Array.from({length: count}, (_, i) => bytes.subarray(i * recordSize, (i + 1) * recordSize));
    },
  };
}

const decoder = new TextDecoder('latin1');
function latin1(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}

/** A NUL-padded ASCII field. */
export function text(record: Uint8Array, at: number, length: number): string {
  const slice = record.subarray(at, at + length);
  const end = slice.indexOf(0);
  return latin1(end === -1 ? slice : slice.subarray(0, end)).trim();
}

/** Latitude and longitude are int32 in units of 2⁻²³ degree. */
export const DEGREE = 2 ** 23;
