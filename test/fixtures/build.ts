// Builders for synthetic Jeppesen-format files used in tests and e2e.
// These produce our own bytes; no Jeppesen data is ever committed.
import {mkdirSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {deflateSync} from 'node:zlib';

export interface FixtureChart {
  name: string;
  bytes: Uint8Array;
  compress?: boolean;
}

const HEADER_SIZE = 16;
const ENTRY_SIZE = 40;
const NAME_SIZE = 26;

/** Charts.bin layout: header (num_files @8, records_start @12), chart blobs, then 40-byte index entries. */
export function buildChartsBin(charts: FixtureChart[]): Uint8Array<ArrayBuffer> {
  const blobs = charts.map((c) => (c.compress ? new Uint8Array(deflateSync(c.bytes)) : c.bytes));
  const dataSize = blobs.reduce((n, b) => n + b.length, 0);
  const recordsStart = HEADER_SIZE + dataSize;
  const out = new Uint8Array(recordsStart + charts.length * ENTRY_SIZE);
  const view = new DataView(out.buffer);
  view.setUint32(8, charts.length, true);
  view.setUint32(12, recordsStart, true);

  let offset = HEADER_SIZE;
  charts.forEach((chart, i) => {
    const blob = blobs[i]!;
    out.set(blob, offset);
    const entry = recordsStart + i * ENTRY_SIZE;
    const name = new TextEncoder().encode(chart.name);
    out.set(name.subarray(0, NAME_SIZE), entry);
    view.setUint32(entry + 26, offset, true);
    view.setUint32(entry + 30, blob.length, true);
    view.setUint32(entry + 34, chart.bytes.length, true);
    offset += blob.length;
  });
  return out;
}

export interface FixtureField {
  name: string;
  type?: string;
  length: number;
}

/** dBASE III table. Rows map field name to value; a row with `_deleted: true` is written with the `*` flag. */
export function buildDbf(fields: FixtureField[], rows: Record<string, string | boolean>[]): Uint8Array<ArrayBuffer> {
  const headerLength = 32 + fields.length * 32 + 1;
  const recordLength = 1 + fields.reduce((n, f) => n + f.length, 0);
  const out = new Uint8Array(headerLength + rows.length * recordLength + 1);
  const view = new DataView(out.buffer);
  out[0] = 0x03;
  view.setUint32(4, rows.length, true);
  view.setUint16(8, headerLength, true);
  view.setUint16(10, recordLength, true);
  const enc = new TextEncoder();
  fields.forEach((f, i) => {
    const at = 32 + i * 32;
    out.set(enc.encode(f.name).subarray(0, 10), at);
    out[at + 11] = (f.type ?? 'C').charCodeAt(0);
    out[at + 16] = f.length;
  });
  out[32 + fields.length * 32] = 0x0d;
  rows.forEach((row, r) => {
    let at = headerLength + r * recordLength;
    out[at++] = row['_deleted'] === true ? 0x2a : 0x20;
    for (const f of fields) {
      const value = String(row[f.name] ?? '').padEnd(f.length, ' ').slice(0, f.length);
      for (let k = 0; k < f.length; k++) out[at + k] = value.charCodeAt(k) & 0xff;
      at += f.length;
    }
  });
  out[out.length - 1] = 0x1a;
  return out;
}

/**
 * A dBASE IV memo file (.dbt) holding `texts`, one per block run from block 1: the header
 * (next free block at 0, block size at 20), then each text as ff ff 08 00, a u32 length
 * counting those 8 bytes, and the Windows-1252 bytes. Text i starts at the block returned in `blocks[i]`.
 */
export function buildDbt(texts: string[], blockSize = 512): {bytes: Uint8Array<ArrayBuffer>; blocks: number[]} {
  const blocks: number[] = [];
  let next = 1;
  for (const t of texts) {
    blocks.push(next);
    next += Math.ceil((t.length + 8) / blockSize);
  }
  const out = new Uint8Array(next * blockSize);
  const view = new DataView(out.buffer);
  view.setUint32(0, next, true);
  view.setUint16(20, blockSize, true);
  texts.forEach((t, i) => {
    const at = blocks[i]! * blockSize;
    view.setUint32(at, 0x0008ffff, true);
    view.setUint32(at + 4, t.length + 8, true);
    for (let k = 0; k < t.length; k++) out[at + 8 + k] = t.charCodeAt(k) & 0xff;
  });
  return {bytes: out, blocks};
}

// ---- TCL ----

/**
 * One TCL record. `prefix` is the mask byte plus attribute block that follows the tag
 * when tag bit 0x40 is set; leave it out for no prefix. `body` is everything after.
 */
export interface FixtureRecord {
  type: number;
  prefix?: number[];
  body: number[];
  /** Tag bit 0x80. */
  hidden?: boolean;
}

export interface FixturePicture {
  name: string;
  /** Stored picture rectangle (left, top, right, bottom), written when given. */
  rect?: [number, number, number, number];
  /** Palette entries as file bytes (blue, green, red); they follow black and white unless paletteMode is 2. */
  palette?: [number, number, number][];
  paletteMode?: number;
  /** Unit scale (f32) in the picture header; line-style lengths are measured against it. */
  unitScale?: number;
  /** Picture-level shape attributes: mask byte followed by the attribute block. */
  shape?: number[];
  /** Picture-level text attributes: mask byte followed by the attribute block. */
  text?: number[];
  /** The picture's info list: item ids and their bytes. */
  info?: [number, number[]][];
  records: FixtureRecord[];
}

export interface FixtureTclOptions {
  version?: number;
  /** Format revision (low nibble of the flags byte); the corpus uses 6. */
  rev?: number;
}

/** Little-endian i16 bytes for each value. */
export function i16(...values: number[]): number[] {
  return values.flatMap((v) => [v & 0xff, (v >> 8) & 0xff]);
}

export const tclRecord = {
  line: (x1: number, y1: number, x2: number, y2: number): FixtureRecord => ({type: 0x02, body: i16(x1, y1, x2, y2)}),
  polyline: (points: number[]): FixtureRecord => ({type: 0x03, body: [...i16(points.length / 2), ...i16(...points)]}),
  polygon: (points: number[]): FixtureRecord => ({type: 0x04, body: [...i16(points.length / 2), ...i16(...points)]}),
  /** Two corner points (type 0x06). */
  rectangle: (x1: number, y1: number, x2: number, y2: number): FixtureRecord => ({type: 0x06, body: i16(x1, y1, x2, y2)}),
  text: (x: number, y: number, s: string): FixtureRecord => ({
    type: 0x0d,
    body: [...i16(x, y), s.length, ...[...s].map((c) => c.charCodeAt(0))],
  }),
  circle: (x: number, y: number, size: number): FixtureRecord => ({type: 0x08, body: i16(x, y, size)}),
  ellipse: (x1: number, y1: number, x2: number, y2: number): FixtureRecord => ({type: 0x09, body: i16(x1, y1, x2, y2)}),
  /** Arc in the box (x1,y1)–(x2,y2) from the radial through (sx,sy) to the one through (ex,ey). */
  arc: (box: [number, number, number, number], sx: number, sy: number, ex: number, ey: number): FixtureRecord => ({
    type: 0x0a,
    body: i16(...box, sx, sy, ex, ey),
  }),
  /** Adds a text-attribute prefix (mask byte + block) to a text record. */
  withText: (record: FixtureRecord, mask: number, block: number[]): FixtureRecord => ({...record, prefix: [mask, ...block]}),
  /** Sets tag bit 0x80: the record is hidden by default. */
  hidden: (record: FixtureRecord): FixtureRecord => ({...record, hidden: true}),
  /** Adds a shape-attribute prefix (mask byte + block) to a record. */
  withShape: (record: FixtureRecord, mask: number, block: number[]): FixtureRecord => ({...record, prefix: [mask, ...block]}),
  /** A named group with `children` direct children; both attribute masks are reset to 0. */
  group: (name: string, children: number): FixtureRecord => ({
    type: 0x0f,
    prefix: [0x10, name.length, ...[...name].map((c) => c.charCodeAt(0))],
    body: i16(children),
  }),
};

function crc32q(bytes: Uint8Array): number {
  let crc = 0;
  for (const b of bytes) {
    crc ^= b << 24;
    for (let k = 0; k < 8; k++) crc = crc & 0x80000000 ? (crc << 1) ^ 0x814141ab : crc << 1;
    crc >>>= 0;
  }
  return crc;
}

/** A whole .TCL file: header, picture directory, pictures, trailer with CRC-32Q. */
export function buildTcl(pictures: FixturePicture[], options: FixtureTclOptions = {}): Uint8Array<ArrayBuffer> {
  const rev = options.rev ?? 6;
  const tagWidth = rev < 4 ? 1 : 2;
  const bodies = pictures.map((p) => {
    const out: number[] = [];
    const p1 = 0x80 | (p.unitScale !== undefined ? 0x04 : 0) | (p.paletteMode !== undefined ? 0x02 : 0) | (p.palette ? 0x01 : 0);
    const p2 = (p.shape ? 0x80 : 0) | (p.text ? 0x40 : 0) | (p.rect ? 0x20 : 0) | (p.info ? 0x08 : 0);
    out.push(p1, p2);
    if (p.shape) out.push(p.shape[0]!);
    if (p.text) out.push(p.text[0]!);
    if (p.unitScale !== undefined) out.push(...new Uint8Array(new Float32Array([p.unitScale]).buffer));
    if (p.paletteMode !== undefined) out.push(p.paletteMode);
    if (p.palette) out.push(p.palette.length, ...p.palette.flat());
    if (p.rect) out.push(...i16(...p.rect));
    if (p.info) {
      out.push(...i16(p.info.length));
      for (const [id, bytes] of p.info) out.push(...i16(id, bytes.length), ...bytes);
    }
    if (p.shape) out.push(...p.shape.slice(1));
    if (p.text) out.push(...p.text.slice(1));
    out.push(...i16(p.records.length)); // child count
    for (const r of p.records) {
      out.push(r.type | (r.prefix ? 0x40 : 0) | (r.hidden ? 0x80 : 0));
      if (tagWidth === 2) out.push(0);
      if (r.prefix) out.push(...r.prefix);
      out.push(...r.body);
    }
    return out;
  });
  const n = pictures.length;
  const dirEnd = 14 + 12 * (n - 1);
  const total = dirEnd + bodies.reduce((s, b) => s + b.length, 0) + 6;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  out.set([0x58, 0x4f, options.version ?? 4, 0x80 | rev]);
  view.setUint16(4, n, true);
  const enc = new TextEncoder();
  let at = dirEnd;
  pictures.forEach((p, i) => {
    const entry = i === 0 ? 6 : 14 + 12 * (i - 1);
    out.set(enc.encode(p.name).subarray(0, 8), entry);
    if (i > 0) view.setUint32(entry + 8, at, true);
    out.set(bodies[i]!, at);
    at += bodies[i]!.length;
  });
  view.setUint32(total - 4, crc32q(out.subarray(0, total - 6)), true);
  return out;
}

// ---- A synthetic Jeppesen folder (for the worker API test and e2e) ----

export const FIXTURE = {
  goodChart: 'GOOD0001',
  missingChart: 'MISSING01',
  truncatedChart: 'TRUNC0001',
  /** A chart whose one line uses line style 19 from the fixture's jeppesen.tls, plus one hidden scale note. */
  dashedChart: 'DASH0001',
  /** A chart whose one line uses symbol line style 70, which places the fixture lssdef.tcl's ARROW picture. */
  symbolChart: 'SYMB0001',
  /** Two approach charts at KTST (same picture as goodChart, own files so the chart keys are distinct). */
  approachA: 'APPR0001',
  approachB: 'APPR0002',
  /** A file with two pictures. */
  multiChart: 'MULTI0001',
  /** A VFR chart in VFRCharts.bin, at the VFR-only airfield KVFR: one rectangle. */
  vfrChart: 'KVFR191',
  /** Byte offset of the record that runs past the end in the truncated chart. */
  truncatedOffset: 26 + 10, // directory 14, header 2 + rect 8 + child count 2, then a 10-byte line
} as const;

/** Files of a Jeppesen tree: 2 airports, 6 charts (one absent from Charts.bin, one truncated, one dashed, one with symbols along a line, one with two pictures). No fonts. */
/** An angle as chart info items store it: i16 degrees, then minutes, seconds and ten-thousandths of a second, signed like the degrees. */
export function angleBytes(value: number): number[] {
  const tenThousandths = Math.round(Math.abs(value) * 36_000_000);
  const sign = value < 0 ? -1 : 1;
  const deg = Math.floor(tenThousandths / 36_000_000);
  const min = Math.floor((tenThousandths % 36_000_000) / 600_000);
  const sec = Math.floor((tenThousandths % 600_000) / 10_000);
  const frac = tenThousandths % 10_000;
  // Under a degree west or south: −1 degrees and the rest counted back from it, signed.
  if (sign < 0 && deg === 0) {
    const rest = 36_000_000 - tenThousandths;
    const [m, s, f] = [Math.floor(rest / 600_000), Math.floor((rest % 600_000) / 10_000), rest % 10_000];
    return [0xff, 0xff, -m & 0xff, -s & 0xff, -f & 0xff, (-f >> 8) & 0xff];
  }
  const d = sign * deg;
  return [d & 0xff, (d >> 8) & 0xff, min, sec, frac & 0xff, frac >> 8];
}

/**
 * Info items that place a picture's top 2,000 × 2,000 units as a plan view `nm` miles square
 * centred on `centre`, the picture tangent there (item 150: unit scale 1, top at y 3000).
 */
export function georefInfo(centre: {lat: number; lon: number}, nm: number): [number, number[]][] {
  const f32 = (...v: number[]) => [...new Uint8Array(new Float32Array(v).buffer)];
  const i32 = (...v: number[]) => [...new Uint8Array(new Int32Array(v).buffer)];
  const dLat = nm / 120;
  const dLon = nm / (120 * Math.cos((centre.lat * Math.PI) / 180));
  return [
    [150, f32(1, 0, 3000)],
    [102, [0x11, 0x01, ...angleBytes(centre.lat), ...angleBytes(centre.lat), ...angleBytes(centre.lon), ...new Array(12).fill(0), ...f32(5)]],
    [103, [...i32(0, 1000, 2000, 3000), ...angleBytes(centre.lat - dLat), ...angleBytes(centre.lon - dLon), ...angleBytes(centre.lat + dLat), ...angleBytes(centre.lon + dLon)]],
  ];
}

export function buildFixtureFiles(): {path: string; bytes: Uint8Array<ArrayBuffer>}[] {
  const good = buildTcl([
    {
      name: 'GOOD',
      rect: [0, 0, 2000, 3000],
      // Its top 2,000 units are a plan view 10 NM square around KTST.
      info: georefInfo({lat: 37.5, lon: -122.25}, 10),
      records: [tclRecord.line(100, 100, 1900, 2900), tclRecord.polyline([100, 2900, 1000, 1500, 1900, 100]), tclRecord.text(200, 68, 'JEPPESEN')],
    },
  ]);
  const full = buildTcl([{name: 'TRUNC', rect: [0, 0, 2000, 3000], records: [tclRecord.line(0, 0, 9, 9), tclRecord.polyline([0, 0, 5, 5, 9, 9, 3, 3])]}]);
  const truncated = full.slice(0, full.length - 10);
  const dashed = buildTcl([
    {name: 'DASH', rect: [0, 0, 2000, 3000], unitScale: 2, records: [tclRecord.withShape(tclRecord.line(100, 100, 1900, 100), 0x20, [19]), tclRecord.hidden(tclRecord.text(200, 2800, '1 in=7.5 NM'))]},
  ]);
  const symbolLine = buildTcl([
    {name: 'SYMB', rect: [0, 0, 2000, 3000], unitScale: 2, records: [tclRecord.withShape(tclRecord.line(100, 1500, 1900, 1500), 0x20, [70])]},
  ]);
  const symbols = buildTcl([{name: 'ARROW', records: [tclRecord.polygon([0, 0, 200, 100, 0, 200])]}]);
  const multi = buildTcl([
    {name: 'ONE', rect: [0, 0, 2000, 3000], records: [tclRecord.line(100, 100, 1900, 2900)]},
    {name: 'TWO', rect: [0, 0, 1000, 1000], records: [tclRecord.line(100, 900, 900, 100), tclRecord.line(100, 100, 900, 900)]},
  ]);
  const chartsBin = buildChartsBin([
    {name: `${FIXTURE.goodChart}.TCL`, bytes: good, compress: true},
    {name: `${FIXTURE.approachA}.TCL`, bytes: good, compress: true},
    {name: `${FIXTURE.approachB}.TCL`, bytes: good, compress: true},
    {name: `${FIXTURE.truncatedChart}.TCL`, bytes: truncated},
    {name: `${FIXTURE.dashedChart}.TCL`, bytes: dashed},
    {name: `${FIXTURE.multiChart}.TCL`, bytes: multi},
    {name: `${FIXTURE.symbolChart}.TCL`, bytes: symbolLine},
  ]);
  const airports = buildDbf(
    [{name: 'F5_6', length: 4}, {name: 'ARPT_NAME', length: 30}, {name: 'CITY', length: 20}, {name: 'ST_PR', length: 2}, {name: 'J5_3', length: 3}],
    [
      {F5_6: 'KTST', ARPT_NAME: 'TEST FIELD', CITY: 'TESTVILLE', ST_PR: 'CA', J5_3: 'USA'},
      {F5_6: 'KOTH', ARPT_NAME: 'OTHER FIELD', CITY: 'ELSEWHERE', ST_PR: 'NV', J5_3: 'USA'},
    ],
  );
  // Chart NOTAMs: one on KTST's airport chart, one at KTST that ended in 2020, one country-wide.
  const notamText = buildDbt(['(10-9) TWY B CLSD for resurfacing.', 'Old work, now done.', 'FIS frequencies changed across the country.']);
  const notamFields = ['J5_3', 'F5_14', 'F5_6', 'TEXT', 'CNT_TYPE', 'TEMPO', 'END_DATE', 'UFN', 'WIE', 'EFF_DATE'].map((name) => ({name, length: 10}));
  const notamRow = (fields: Record<string, string>) => ({J5_3: 'USA', F5_14: 'K2', F5_6: 'KTST', CNT_TYPE: 'Terminal', TEMPO: 'F', UFN: 'F', WIE: 'F', ...fields});
  const notams = buildDbf(notamFields, [
    notamRow({TEXT: String(notamText.blocks[0]), TEMPO: 'T', UFN: 'T', EFF_DATE: '20260628'}),
    notamRow({TEXT: String(notamText.blocks[1]), END_DATE: '20201030'}),
    notamRow({TEXT: String(notamText.blocks[2]), CNT_TYPE: 'Gen Tmnl', F5_6: '', WIE: 'T'}),
  ]);
  const countries = buildDbf([{name: 'J5_3', length: 3}, {name: 'CNTRY_NAME', length: 30}], [{J5_3: 'USA', CNTRY_NAME: 'United States'}]);
  const chartFields = ['F5_6', 'FILENAM_BA', 'CHART_TYPE', 'INDEX_NO', 'PROC_ID', 'DATE_EFF', 'TRIM_SIZE', 'GEOREF'].map((name) => ({name, length: 20}));
  const chart = (file: string, indexNo: string, procId: string) => ({F5_6: 'KTST', FILENAM_BA: file, CHART_TYPE: 'AP', INDEX_NO: indexNo, PROC_ID: procId, DATE_EFF: '20261106', TRIM_SIZE: 'STD', GEOREF: 'N'});
  const charts = buildDbf(chartFields, [
    chart(FIXTURE.goodChart, '10-9', 'AIRPORT'),
    chart(FIXTURE.missingChart, '10-9A', 'PARKING'),
    chart(FIXTURE.truncatedChart, '10-9B', 'TRUNCATED'),
    chart(FIXTURE.dashedChart, '10-9C', 'DASHED'),
    chart(FIXTURE.multiChart, '10-9D', 'MULTI'),
    chart(FIXTURE.symbolChart, '10-9E', 'SYMBOLS'),
    // Two approach charts (an available picture each) for the destination-approaches e2e.
    {...chart(FIXTURE.approachA, '11-1', 'RNAV RWY 28'), CHART_TYPE: '01'},
    {...chart(FIXTURE.approachB, '11-2', 'ILS RWY 10'), CHART_TYPE: '01'},
    // An arrival chart whose index sorts before the airport's own, so the catalog lists its category first (the tabs go in flight order, not catalog order). Not in Charts.bin.
    {...chart('ARRIVAL0001', '10-0', 'FIXTURE ONE ARRIVAL'), CHART_TYPE: '02'},
  ]);
  const ctypes = buildDbf(
    [{name: 'CHART_TYPE', length: 4}, {name: 'CATEGORY', length: 20}, {name: 'TYPE', length: 30}],
    [{CHART_TYPE: 'AP', CATEGORY: 'AIRPORT', TYPE: 'AIRPORT DIAGRAM'}, {CHART_TYPE: '01', CATEGORY: 'APPROACH', TYPE: 'ILS'}, {CHART_TYPE: '02', CATEGORY: 'ARRIVAL', TYPE: 'STAR'}],
  );
  const dir = 'Jeppesen/Common/TerminalCharts';
  return [
    {path: `${dir}/Charts.bin`, bytes: chartsBin},
    {path: `${dir}/charts.dbf`, bytes: charts},
    {path: `${dir}/ctypes.dbf`, bytes: ctypes},
    {path: `${dir}/Airports.dbf`, bytes: airports},
    {path: `${dir}/notams.dbf`, bytes: notams},
    {path: `${dir}/notams.dbt`, bytes: notamText.bytes},
    {path: `${dir}/country.dbf`, bytes: countries},
    {path: `${dir}/jeppesen.tfl`, bytes: buildTfl([[19, 'Font15'], [31, 'Font65']])},
    {
      path: `${dir}/jeppesen.tls`,
      bytes: buildTls([
        {id: 19, name: '130', type: 1, units: 1, lead: 150, segments: [[300, 150, 300]]},
        {id: 70, name: 'rvectk', type: 3, units: 2, lead: 100, symbol: {period: 600, picture: 'ARROW', align: 0x01}},
      ]),
    },
    {path: `${dir}/lssdef.tcl`, bytes: symbols},
    // A navigation-database cycle: KTST and its one runway (both ends).
    {path: 'Jeppesen/Common/C2E4/Data1/J3N/J3N.xml', bytes: new TextEncoder().encode('<J3N><Effective>20261029</Effective><Expiration>20261125</Expiration><DataCycle>11</DataCycle><DataCycleYear>2026</DataCycleYear></J3N>')},
    {
      path: 'Jeppesen/Common/C2E4/Data1/J3N/Airport.J3N',
      bytes: buildJ3n({table: 5, recordSize: 120, key: 'Lat', strings: ['TEST FIELD INTL', 'TESTVILLE', 'NO CHARTS FIELD', 'QUIETVILLE'], records: [
        j3nRecord(120, [[0, 'u32', 0], [16, 'i32', Math.round(37.5 * 2 ** 23)], [20, 'i32', Math.round(-122.25 * 2 ** 23)], [24, 'ascii', 'KTST'], [33, 'ascii', 'K2'], [36, 'i16', 412], [38, 'i16', 135], [56, 'ascii', 'TST'], [60, 'ascii', 'CA'], [64, 'ascii', 'USA'], [72, 'u32', 0], [80, 'u32', 1]]),
        // An airport with no charts in the folder, about 13 NM east-north-east of KTST.
        j3nRecord(120, [[0, 'u32', 1], [16, 'i32', deg(37.6)], [20, 'i32', deg(-122.0)], [24, 'ascii', 'KNOC'], [36, 'i16', 50], [56, 'ascii', 'NOC'], [60, 'ascii', 'CA'], [64, 'ascii', 'USA'], [72, 'u32', 2], [80, 'u32', 3]]),
      ]}),
    },
    {
      path: 'Jeppesen/Common/C2E4/Data1/J3N/Runway.J3N',
      bytes: buildJ3n({table: 6, recordSize: 104, key: 'Airport Key', records: ['10', '28'].map((ident) =>
        j3nRecord(104, [[0, 'u32', ident === '10' ? 0 : 1], [16, 'i32', Math.round(37.5 * 2 ** 23)], [20, 'i32', Math.round(-122.25 * 2 ** 23)], [24, 'ascii', ident], [56, 'u32', 0], [60, 'u32', 5], [64, 'ascii', 'KTST'], [70, 'u16', 7001], [72, 'u16', 150], [76, 'u16', ident === '10' ? 900 : 2700]]),
      )}),
    },
    {
      path: 'Jeppesen/Common/C2E4/Data1/J3N/LowUseApt.J3N',
      bytes: buildJ3n({table: 20, recordSize: 128, key: 'Lat', strings: ['FARM STRIP', 'MEADOWTOWN'], records: [
        j3nRecord(128, [[0, 'u32', 0], [24, 'ascii', 'XX99'], [36, 'i16', 900], [56, 'ascii', 'CA'], [88, 'u32', 0], [96, 'u32', 1]]),
      ]}),
    },
    {
      path: 'Jeppesen/Common/C2E4/Data1/J3N/AirportComm.J3N',
      bytes: buildJ3n({table: 11, recordSize: 80, key: 'Airport Key', strings: ['TEST'], records: ([[39, 118300], [7, 127650], [21, 121800], [39, 120100]] as const).map(([service, khz]) =>
        j3nRecord(80, [[16, 'u32', 0], [20, 'u32', 5], [24, 'i32', service === 7 ? -1 : 0], [32, 'ascii', 'KTST'], [38, 'u16', service], [44, 'u32', khz]]),
      )}),
    },
    {
      path: 'Jeppesen/Common/C2E4/Data1/J3N/ILS.J3N',
      bytes: buildJ3n({table: 7, recordSize: 112, key: 'Lat', records: [
        j3nRecord(112, [[24, 'ascii', 'ITST'], [56, 'u32', 0], [60, 'u32', 5], [64, 'u32', 0], [68, 'u32', 6], [72, 'u32', 10950], [84, 'u16', 1000], [86, 'u16', 1135], [96, 'u16', 300], [98, 'u16', 55]]),
      ]}),
    },
    // Navaids, waypoints and airways: one near KTST and one at 0°N 0°E in each. GridMORA: KTST's
    // square (37°N 123°W) at 4,500 ft and the one east of it at 3,200; every other square is missing.
    // A SID from KTST runway 10: a heading leg, then TERMI, ENRUT and the TST VOR (and another
    // airport's leg before it, as the table is sorted by airport).
    ...navTables([
      ['SIDPathTerm', 24, 120, [], [
        [[16, 'ascii', 'KAAA'], [32, 'i32', -1], [36, 'i32', -1], [40, 'i32', 0], [44, 'i32', 4], [96, 'ascii', 'OTHER1']],
        ...([[-1, -1], [0, 3], [0, 4], [0, 0]] as const).map(([key, table]): Parameters<typeof j3nRecord>[1] => [[16, 'ascii', 'KTST'], [32, 'i32', 0], [36, 'i32', 6], [40, 'i32', key], [44, 'i32', table], [86, 'u32', key < 0 ? 1000 : 0], [90, 'ascii', 'TST'], [96, 'ascii', 'TEST1'], [103, 'ascii', 'RW10']]),
      ]],
    ]),
    // A holding pattern south-east of KTST: inbound 360°, right turns, 4 NM legs.
    ...navTables([
      ['HoldPat', 17, 96, [], [[[4, 'u32', 17], [32, 'u8', 0x42], [36, 'u16', 3600], [38, 'u16', 3600], [40, 'u16', 40], [48, 'u32', 8388607], [52, 'u32', 8388607], [56, 'i32', deg(37.3)], [60, 'i32', deg(-122.05)]]]],
    ]),
    // Obstacles: a lit 1,200 ft mast north-east of KTST, sorted by latitude as the real tables are.
    ...navTables([
      ['ObstacleGE1000', 95, 40, [], [
        [[4, 'u32', 95], [8, 'i32', -1], [16, 'i32', deg(-20)], [20, 'i32', deg(10)], [24, 'u16', 1500], [26, 'u16', 1100], [29, 'ascii', 'N']],
        [[4, 'u32', 95], [8, 'i32', -1], [16, 'i32', deg(37.6)], [20, 'i32', deg(-122.12)], [24, 'u16', 1260], [26, 'u16', 1200], [29, 'ascii', 'R']],
      ]],
    ]),
    ...navTables([
      ['GridMORA', 18, 32, [], [
        [[16, 'i16', 37 * 60], [18, 'i16', -123 * 60], [20, 'i16', 45]],
        [[16, 'i16', 37 * 60], [18, 'i16', -122 * 60], [20, 'i16', 32]],
      ]],
      ['VHFNavaid', 0, 104, ['TESTER', 'FARAWAY'], [
        [[16, 'i32', deg(37.6)], [20, 'i32', deg(-122.3)], [24, 'ascii', 'TST'], [72, 'u32', 0], [88, 'u32', 11350], [96, 'u32', 0x13]],
        [[24, 'ascii', 'FAR'], [72, 'u32', 1], [88, 'u32', 11000]],
        // The DME of an ILS, on a localizer channel: not drawn as a VOR.
        [[16, 'i32', deg(37.5)], [20, 'i32', deg(-122.2)], [24, 'ascii', 'ITST'], [72, 'u32', 0], [88, 'u32', 10950], [96, 'u32', 0x04]],
      ]],
      ['NDBTerm', 1, 104, ['TEST NDB'], [[[16, 'i32', deg(37.45)], [20, 'i32', deg(-122.2)], [24, 'ascii', 'TS'], [68, 'u32', 3500], [80, 'u32', 0]]]],
      ['NDBEnrt', 2, 104, ['OTHER NDB'], [
        [[16, 'i32', deg(37.4)], [20, 'i32', deg(-122.1)], [24, 'ascii', 'OT'], [68, 'u32', 4000], [80, 'u32', 0]],
        [[24, 'ascii', 'NN'], [68, 'u32', 2000], [80, 'u32', 0]],
      ]],
      ['WaypointTerm', 3, 88, [], [[[16, 'i32', deg(37.55)], [20, 'i32', deg(-122.25)], [24, 'ascii', 'TERMI']]]],
      ['WaypointEnrt', 4, 88, [], [
        [[16, 'i32', deg(37.7)], [20, 'i32', deg(-122.0)], [24, 'ascii', 'ENRUT']],
        [[24, 'ascii', 'ZEROS']],
      ]],
      ['AirwaySegHi', 9, 184, [], [
        [[16, 'ascii', 'J1'], [40, 'i32', deg(37.6)], [44, 'i32', deg(-122.3)], [48, 'i32', deg(37.7)], [52, 'i32', deg(-122.0)]],
        [[16, 'ascii', 'J9']],
      ]],
      ['AirwaySegLo', 10, 184, [], [[[16, 'ascii', 'V27'], [40, 'i32', deg(37.6)], [44, 'i32', deg(-122.3)]]]],
    ]),
    // Airspace: each record's bounds (north, south, east, west) and its run of boundary records.
    ...airspaceTables('CtrlArsp', 13, 208, ['TEST FIELD', 'FAR CITY'], [
      // KTST's class D: a 4.3 NM circle (boundary 0), surface to 2,500.
      [[177, 'u8', 68], ...bounds(37.58, 37.42, -122.15, -122.35), [64, 'u32', 0], [68, 'u32', 1], [104, 'u32', 0x7ffffe], [108, 'u32', 2500]],
      // Class E around it, not drawn (boundary 0 again).
      [[177, 'u8', 69], ...bounds(37.58, 37.42, -122.15, -122.35), [64, 'u32', 0], [68, 'u32', 1]],
      // A class B at 0°N 0°E (boundaries 1–2).
      [[16, 'u32', 1], [177, 'u8', 66], ...bounds(0.1, -0.1, 0.1, -0.1), [64, 'u32', 1], [68, 'u32', 2]],
    ], [
      [[16, 'u16', 66], [18, 'u16', 43], [28, 'i32', deg(37.5)], [32, 'i32', deg(-122.25)]],
      [[16, 'u16', 4]],
      [[16, 'u16', 68], [20, 'i32', deg(0.1)]],
    ]),
    // A FIR 2° either side of KTST (FIROnly, 168-byte records; byte 36 0x21, a FIR).
    ...airspaceTables('FIROnly', 23, 168, ['OAKLAND'], [[[36, 'u8', 0x21], ...bounds(39.5, 35.5, -120.25, -124.25), [64, 'u32', 0], [68, 'u32', 4]]], [
      [[16, 'u16', 4], [20, 'i32', deg(39.5)], [24, 'i32', deg(-124.25)]],
      [[16, 'u16', 4], [20, 'i32', deg(39.5)], [24, 'i32', deg(-120.25)]],
      [[16, 'u16', 4], [20, 'i32', deg(35.5)], [24, 'i32', deg(-120.25)]],
      [[16, 'u16', 68], [20, 'i32', deg(35.5)], [24, 'i32', deg(-124.25)]],
    ]),
    ...airspaceTables('SUArsp', 14, 176, ['R-2501', 'W-999'], [
      // A restricted area north-west of KTST, surface to FL180 (boundaries 0–3), then a warning area at 0°N 0°E (4–5).
      [[35, 'u8', 10], ...bounds(37.7, 37.6, -122.3, -122.4), [64, 'u32', 0], [68, 'u32', 4], [96, 'u32', 0x7ffffe], [100, 'u32', 18000 | (2 << 24)]],
      [[16, 'u32', 1], [35, 'u8', 14], ...bounds(0.1, -0.1, 0.1, -0.1), [64, 'u32', 4], [68, 'u32', 2]],
    ], [
      [[16, 'u16', 4], [20, 'i32', deg(37.7)], [24, 'i32', deg(-122.4)]],
      [[16, 'u16', 8], [20, 'i32', deg(37.7)], [24, 'i32', deg(-122.3)]],
      [[16, 'u16', 4], [20, 'i32', deg(37.6)], [24, 'i32', deg(-122.3)]],
      [[16, 'u16', 68], [20, 'i32', deg(37.6)], [24, 'i32', deg(-122.4)]],
      [[16, 'u16', 4]],
      [[16, 'u16', 68], [20, 'i32', deg(0.1)]],
    ]),
    // VFR charts: a VFR-only airfield with one chart, in the same formats as the terminal charts.
    {path: `${dir}/VFRCharts.bin`, bytes: buildChartsBin([{name: FIXTURE.vfrChart, bytes: buildTcl([{name: 'VFR', rect: [0, 0, 2000, 3000], records: [tclRecord.rectangle(200, 300, 1800, 2700)]}])}])},
    {
      path: `${dir}/vfrchrts.dbf`,
      bytes: buildDbf(chartFields, [{F5_6: 'KVFR', FILENAM_BA: FIXTURE.vfrChart, CHART_TYPE: '6P', INDEX_NO: '19-1', PROC_ID: 'VFR AERODROME CHART', DATE_EFF: '', TRIM_SIZE: '01S', GEOREF: 'Y'}]),
    },
    {
      path: `${dir}/vfrapts.dbf`,
      bytes: buildDbf([{name: 'F5_6', length: 4}, {name: 'ARPT_NAM_N', length: 30}, {name: 'CITY_NAM_N', length: 20}, {name: 'ST_PR', length: 2}], [{F5_6: 'KVFR', ARPT_NAM_N: 'GRASS STRIP', CITY_NAM_N: 'FIELDTOWN', ST_PR: ''}]),
    },
  ];
}

/** Writes the synthetic tree under `dir` and returns the path of its Jeppesen folder. */
export function buildFixtureFolder(dir: string): string {
  for (const {path, bytes} of buildFixtureFiles()) {
    const target = join(dir, path);
    mkdirSync(dirname(target), {recursive: true});
    writeFileSync(target, bytes);
  }
  return join(dir, 'Jeppesen');
}

/** A font list file (.tfl): magic YO, version, count, (u16 id, u16 name offset) pairs, NUL-terminated names, CRC. */
export function buildTfl(fonts: [number, string][]): Uint8Array<ArrayBuffer> {
  const out: number[] = [0x59, 0x4f, 1, fonts.length];
  let at = 4 + fonts.length * 4;
  for (const [id, name] of fonts) {
    out.push(...i16(id), ...i16(at));
    at += name.length + 1;
  }
  for (const [, name] of fonts) out.push(...[...name].map((c) => c.charCodeAt(0)), 0);
  const body = new Uint8Array(out);
  const crc = crc32q(body);
  return new Uint8Array([...body, crc & 0xff, (crc >> 8) & 0xff, (crc >> 16) & 0xff, crc >>> 24]);
}

export interface FixtureLineStyle {
  id: number;
  name: string;
  /** 1 dash pattern, 2 dotted line, 3 symbol line. */
  type: number;
  /** Unit mode: 0 multiples of the pen width, 1 tenths of a unit, 2 units, 3 tens of units. */
  units: number;
  lead?: number;
  round?: boolean;
  /** Dash pattern segments: on length, off length, thickness. */
  segments?: [number, number, number][];
  /** Dotted line: dot diameter and the gap between dots. */
  dot?: [number, number];
  /** Symbol line: the symbol-file picture and how it is placed. */
  symbol?: {period: number; picture: string; angle?: number; align?: number; place?: number; flags?: number; lineWidth?: number};
}

/** A line-style file (.tls): magic ZO, version, count, (u32 id, u32 offset) pairs, style records, CRC. */
export function buildTls(styles: FixtureLineStyle[]): Uint8Array<ArrayBuffer> {
  const u32 = (v: number) => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24];
  const records = styles.map((st) => {
    const name = [...st.name.padEnd(8, '\0').slice(0, 8)].map((c) => c.charCodeAt(0));
    const head = [...name, 0, st.type, st.units, 0, ...u32(st.lead ?? 0)];
    if (st.type === 3 && st.symbol) {
      const sy = st.symbol;
      const picture = [...sy.picture.padEnd(12, '\0').slice(0, 12)].map((c) => c.charCodeAt(0));
      const angle = [...new Uint8Array(new Float32Array([sy.angle ?? 0]).buffer)];
      return [...head, ...u32(sy.period), ...picture, ...angle, sy.align ?? 0, sy.place ?? 0, sy.flags ?? 0, 0, ...u32(sy.lineWidth ?? 0)];
    }
    if (st.type !== 1) return [...head, ...u32(st.dot?.[0] ?? 100), ...u32(st.dot?.[1] ?? 50), ...u32(0)];
    const segs = st.segments ?? [];
    const data = [segs.length, st.round ? 1 : 0, 0, 0];
    for (let k = 0; k < 6; k++) {
      const [on, off, width] = segs[k] ?? [0, 0, 0];
      data.push(...u32(on), ...u32(off), ...u32(width), ...u32(segs[k] ? 1 : 0), ...u32(0));
    }
    return [...head, ...data];
  });
  const out: number[] = [0x5a, 0x4f, 1, styles.length];
  let at = 4 + styles.length * 8;
  styles.forEach((st, i) => {
    out.push(...u32(st.id), ...u32(at));
    at += records[i]!.length;
  });
  for (const rec of records) out.push(...rec);
  const body = new Uint8Array(out);
  return new Uint8Array([...body, ...u32(crc32q(body))]);
}

/**
 * A navigation-database table (.J3N): a 20-byte header (version 1, table number, record
 * size, record count, records offset), the index key's name, two u32 (an index number the
 * tests leave at 0, and the size of the string bytes), the string count and NUL-terminated
 * strings, then the fixed-size records.
 */
const deg = (d: number) => Math.round(d * 2 ** 23);

/** Navigation tables for the fixture folder's cycle: name, table number, record size, strings, record fields. */
function navTables(tables: [string, number, number, string[], Parameters<typeof j3nRecord>[1][]][]) {
  return tables.map(([name, table, recordSize, strings, records]) => ({
    path: `Jeppesen/Common/C2E4/Data1/J3N/${name}.J3N`,
    bytes: buildJ3n({table, recordSize, key: 'Lat', strings, records: records.map((fields, i) => j3nRecord(recordSize, [[0, 'u32', i], ...fields]))}),
  }));
}

/** An airspace record's bounds: north, south, east, west at 48, 52, 56, 60. */
function bounds(north: number, south: number, east: number, west: number): Parameters<typeof j3nRecord>[1] {
  return [[48, 'i32', deg(north)], [52, 'i32', deg(south)], [56, 'i32', deg(east)], [60, 'i32', deg(west)]];
}

/** An airspace table (.J3N) and its boundary file (.J3G). Names are string 0 unless a record sets 16. */
function airspaceTables(name: string, table: number, recordSize: number, strings: string[], records: Parameters<typeof j3nRecord>[1][], boundaries: Parameters<typeof j3nRecord>[1][]) {
  const dir = 'Jeppesen/Common/C2E4/Data1/J3N';
  return [
    {path: `${dir}/${name}.J3N`, bytes: buildJ3n({table, recordSize, key: 'South', strings, records: records.map((fields, i) => j3nRecord(recordSize, [[0, 'u32', i], [4, 'u32', table], ...fields]))})},
    {path: `${dir}/${name}.J3G`, bytes: buildJ3g(boundaries.map((fields, i) => j3nRecord(80, [[0, 'u32', i], [4, 'u32', 27], ...fields])))},
  ];
}

export function buildJ3n(o: {table: number; recordSize: number; key: string; strings?: string[]; records: Uint8Array[]}): Uint8Array<ArrayBuffer> {
  const enc = (s: string) => [...s].map((c) => c.charCodeAt(0));
  const u32 = (v: number) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
  const strings = (o.strings ?? []).flatMap((s) => [...enc(s), 0]);
  const preamble = [...i16(o.key.length + 1), ...enc(o.key), 0, ...u32(0), ...u32(strings.length), ...u32(o.strings?.length ?? 0), ...strings];
  const recordsOffset = 20 + preamble.length;
  const out = new Uint8Array(recordsOffset + o.records.length * o.recordSize);
  out.set([...u32(1), ...u32(o.table), ...u32(o.recordSize), ...u32(o.records.length), ...u32(recordsOffset), ...preamble]);
  o.records.forEach((r, i) => out.set(r.subarray(0, o.recordSize), recordsOffset + i * o.recordSize));
  return out;
}

/** Airspace boundaries (.J3G): a 22-byte header (version 1, table 27, record size 80, count, records offset, u16 0), then the records. */
export function buildJ3g(records: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(22 + records.length * 80);
  const v = new DataView(out.buffer);
  [1, 27, 80, records.length, 22].forEach((n, i) => v.setUint32(i * 4, n, true));
  records.forEach((r, i) => out.set(r.subarray(0, 80), 22 + i * 80));
  return out;
}

/** Writes little-endian fields into a zeroed record of `size` bytes: [offset, kind, value]. */
export function j3nRecord(size: number, fields: [number, 'u8' | 'i16' | 'u16' | 'i32' | 'u32' | 'ascii', number | string][]): Uint8Array {
  const r = new Uint8Array(size);
  const v = new DataView(r.buffer);
  for (const [at, kind, value] of fields) {
    if (kind === 'ascii') r.set([...(value as string)].map((c) => c.charCodeAt(0)), at);
    else if (kind === 'u8') v.setUint8(at, value as number);
    else if (kind === 'i16') v.setInt16(at, value as number, true);
    else if (kind === 'u16') v.setUint16(at, value as number, true);
    else if (kind === 'i32') v.setInt32(at, value as number, true);
    else v.setUint32(at, value as number, true);
  }
  return r;
}
