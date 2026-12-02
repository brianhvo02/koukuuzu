// Reader for Jeppesen's Charts.bin container.
//
// Layout:
//   header: u32 LE num_files @8, u32 LE records_start @12
//   index at records_start: num_files × 40-byte entries
//     name (26 bytes, NUL-padded ASCII), u32 offset @26,
//     u32 compressed size @30, u32 uncompressed size @34, 2 bytes unknown
//   each chart blob is zlib-wrapped deflate (78 01 / 78 9C) or stored raw.
//
// Only the header, the index and the requested chart are ever read, so a
// 1.3 GB file never has to be loaded into memory.

export interface ChartEntry {
  /** Upper-case chart name with any `.TCL` suffix removed. */
  name: string;
  offset: number;
  compressedSize: number;
  size: number;
}

export class ContainerError extends Error {
  override name = 'ContainerError';
}

const HEADER_SIZE = 16;
const ENTRY_SIZE = 40;
const NAME_SIZE = 26;

export function normaliseChartName(raw: string): string {
  return raw.trim().toUpperCase().replace(/\.TCL$/, '');
}

async function readRange(file: Blob, start: number, end: number): Promise<Uint8Array> {
  if (start < 0 || end > file.size || start > end) {
    throw new ContainerError(`Range ${start}–${end} is outside the file (${file.size} bytes)`);
  }
  return new Uint8Array(await file.slice(start, end).arrayBuffer());
}

export async function readChartsIndex(file: Blob): Promise<Map<string, ChartEntry>> {
  if (file.size < HEADER_SIZE) {
    throw new ContainerError(`File is too small to be Charts.bin (${file.size} bytes)`);
  }
  const header = new DataView((await readRange(file, 0, HEADER_SIZE)).buffer);
  const count = header.getUint32(8, true);
  const recordsStart = header.getUint32(12, true);
  const indexEnd = recordsStart + count * ENTRY_SIZE;
  if (indexEnd > file.size) {
    throw new ContainerError(`Index (${count} entries at ${recordsStart}) runs past the end of the file`);
  }

  const index = await readRange(file, recordsStart, indexEnd);
  const view = new DataView(index.buffer);
  const decoder = new TextDecoder('latin1');
  const entries = new Map<string, ChartEntry>();
  for (let i = 0; i < count; i++) {
    const at = i * ENTRY_SIZE;
    const nameBytes = index.subarray(at, at + NAME_SIZE);
    const nul = nameBytes.indexOf(0);
    const name = normaliseChartName(decoder.decode(nul === -1 ? nameBytes : nameBytes.subarray(0, nul)));
    if (name === '') continue;
    entries.set(name, {
      name,
      offset: view.getUint32(at + 26, true),
      compressedSize: view.getUint32(at + 30, true),
      size: view.getUint32(at + 34, true),
    });
  }
  return entries;
}

function isZlib(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x78 && (bytes[1] === 0x01 || bytes[1] === 0x9c);
}

async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function readChartBytes(file: Blob, entry: ChartEntry): Promise<Uint8Array> {
  const raw = await readRange(file, entry.offset, entry.offset + entry.compressedSize);
  if (!isZlib(raw)) return raw;
  try {
    return await inflate(raw);
  } catch (err) {
    throw new ContainerError(`Chart ${entry.name} could not be decompressed: ${String(err)}`);
  }
}
