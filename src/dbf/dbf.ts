// Minimal dBASE III reader for Jeppesen's catalog tables (charts.dbf,
// ctypes.dbf, Airports.dbf). Values come back as trimmed strings; dates (D)
// stay as YYYYMMDD strings.
//
//   header: u32 LE record count @4, u16 LE header length @8, u16 LE record length @10
//   field descriptors: 32 bytes each from offset 32 until a 0x0D terminator
//     name (11 bytes, NUL-padded), type @11, length @16
//   records: deletion flag byte ('*' = deleted) followed by fixed-width fields

interface DbfField {
  name: string;
  type: string;
  length: number;
}

interface DbfTable {
  fields: DbfField[];
  rows: Record<string, string>[];
}

export class DbfError extends Error {
  override name = 'DbfError';
}

const latin1 = new TextDecoder('latin1');

export function parseDbf(bytes: Uint8Array): DbfTable {
  if (bytes.length < 32) throw new DbfError(`File is too small to be a DBF table (${bytes.length} bytes)`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(4, true);
  const headerLength = view.getUint16(8, true);
  const recordLength = view.getUint16(10, true);

  const fields: DbfField[] = [];
  for (let at = 32; at + 32 <= headerLength && bytes[at] !== 0x0d; at += 32) {
    const nameBytes = bytes.subarray(at, at + 11);
    const nul = nameBytes.indexOf(0);
    fields.push({
      name: latin1.decode(nul === -1 ? nameBytes : nameBytes.subarray(0, nul)).trim(),
      type: String.fromCharCode(bytes[at + 11]!),
      length: bytes[at + 16]!,
    });
  }

  const end = headerLength + count * recordLength;
  if (end > bytes.length) {
    throw new DbfError(`${count} records of ${recordLength} bytes run past the end of the file`);
  }

  const rows: Record<string, string>[] = [];
  for (let r = 0; r < count; r++) {
    let at = headerLength + r * recordLength;
    if (bytes[at] === 0x2a) continue;
    at += 1;
    const row: Record<string, string> = {};
    for (const field of fields) {
      row[field.name] = latin1.decode(bytes.subarray(at, at + field.length)).trim();
      at += field.length;
    }
    rows.push(row);
  }
  return {fields, rows};
}
