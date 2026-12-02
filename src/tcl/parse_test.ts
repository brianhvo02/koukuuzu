import {describe, expect, it} from 'vitest';
import {buildTcl, i16, tclRecord} from '../../test/fixtures/build.ts';
import {parseTcl, TclFormatError} from './parse.ts';

function catchFormatError(fn: () => unknown): TclFormatError {
  try {
    fn();
  } catch (e) {
    if (e instanceof TclFormatError) return e;
    throw e;
  }
  throw new Error('expected a TclFormatError');
}

describe('parseTcl', () => {
  it("reads the picture's info list and gives its georeference, if it has one", () => {
    const f32 = (...v: number[]) => [...new Uint8Array(new Float32Array(v).buffer)];
    const i32 = (...v: number[]) => [...new Uint8Array(new Int32Array(v).buffer)];
    // 40°N 74°W to 41°N 72°41'W (60 NM each way), the picture tangent at 40°30'N 73°20'W.
    const angle = (d: number, m: number) => [d & 0xff, (d >> 8) & 0xff, m, 0, 0, 0];
    const info: [number, number[]][] = [
      [99, [...new TextEncoder().encode('test.app'), 0]],
      [150, f32(2, -1000, 1000)],
      [102, [0x11, 0x01, ...angle(40, 30), ...angle(40, 30), ...angle(-73, 20), ...new Array(12).fill(0), ...f32(5)]],
      [103, [...i32(-1000, -1000, 1000, 1000), ...angle(40, 0), ...angle(-74, 0), ...angle(41, 0), ...angle(-72, 41)]],
    ];
    const list = parseTcl(buildTcl([{name: 'P1', info, records: [tclRecord.line(0, 0, 10, 10)]}]));
    expect(list.georef?.plan).toEqual({x: 0, y: 0, width: 1000, height: 1000});
    expect(list.commands.some((c) => c.kind === 'polyline')).toBe(true);
    expect(parseTcl(buildTcl([{name: 'P1', records: []}])).georef).toBeUndefined();
  });

  it('rejects files without XO magic', () => {
    const bytes = buildTcl([{name: 'P1', records: []}]);
    bytes[0] = 0x4d;
    const err = catchFormatError(() => parseTcl(bytes));
    expect(err.offset).toBe(0);
  });

  it('reads pictureCount and the picture number', () => {
    const bytes = buildTcl([{name: 'P1', records: [tclRecord.line(0, 10, 10, 20)]}, {name: 'P2', records: []}]);
    const list = parseTcl(bytes);
    expect(list.pictureCount).toBe(2);
    expect(list.picture).toBe(1);
  });

  it('bounds are the box around the geometry, pen width included, whatever rectangle is stored', () => {
    // A picture's bounds are the bounding box of the content, not the stored rectangle.
    const bytes = buildTcl([{name: 'P1', rect: [0, 31, 2005, 3510], records: [tclRecord.line(5, 20, 40, 8), tclRecord.polyline([-3, 9, 7, 50])]}]);
    expect(parseTcl(bytes).bounds).toEqual({x: -3.5, y: 7.5, width: 44, height: 43});
  });

  it('bounds fall back to the stored rectangle when the picture draws nothing', () => {
    expect(parseTcl(buildTcl([{name: 'P1', rect: [-1, 6, 2300, 3517], records: []}])).bounds).toEqual({x: -1, y: 6, width: 2301, height: 3511});
  });

  it('emits one unknown command per undecoded record, with tag, offset and length', () => {
    const square = {type: 0x05, body: i16(1, 2, 3)};
    const curve = {type: 0x15, body: [...i16(4), ...i16(0, 0, 1, 1, 2, 2, 3, 3)]};
    const list = parseTcl(buildTcl([{name: 'P1', records: [square, curve]}]));
    const start = 6 + 8 + 2 + 2; // directory, p1+p2, empty blocks, child count
    expect(list.commands).toEqual([
      {kind: 'unknown', tag: 0x05, offset: start, length: 2 + 6},
      {kind: 'unknown', tag: 0x15, offset: start + 8, length: 2 + 2 + 16},
    ]);
    expect(list.unknownTags).toEqual(new Map([[0x05, 1], [0x15, 1]]));
  });

  it('throws TclFormatError with the offset of a record that runs past the end', () => {
    const bytes = buildTcl([{name: 'P1', records: [tclRecord.line(1, 2, 3, 4), tclRecord.polyline([0, 0, 5, 5])]}]);
    const polyStart = 18 + 10;
    bytes[polyStart + 2] = 50; // claim 50 points
    const err = catchFormatError(() => parseTcl(bytes));
    expect(err.offset).toBe(polyStart);
  });

  it('picture 2 selects the second picture', () => {
    const bytes = buildTcl([
      {name: 'P1', records: [tclRecord.line(1, 2, 3, 4)]},
      {name: 'P2', records: [tclRecord.text(0, 0, 'A'), tclRecord.text(0, 0, 'B')]},
    ]);
    const list = parseTcl(bytes, 2);
    expect(list.picture).toBe(2);
    expect(list.commands.map((c) => (c.kind === 'text' ? c.text : c.kind))).toEqual(['A', 'B']);
  });

  it('rejects a picture number outside the directory', () => {
    const bytes = buildTcl([{name: 'P1', records: []}]);
    expect(() => parseTcl(bytes, 2)).toThrow(TclFormatError);
    expect(() => parseTcl(bytes, 0)).toThrow(TclFormatError);
  });

  it('rejects an unknown record type at the record offset', () => {
    const bytes = buildTcl([{name: 'P1', records: [{type: 0x07, body: []}]}]);
    expect(catchFormatError(() => parseTcl(bytes)).offset).toBe(18);
  });

  it('carries the shape mask set by one record into the size of later records', () => {
    // Square 1's prefix sets mask A = 0xC0 (colour u8 + width u16), so it carries 3 attribute bytes.
    // Square 2 has no prefix, so no attribute bytes. Square 3's prefix sets A = 0, so none either.
    const square = {type: 0x05, body: i16(1, 2, 3)};
    const bytes = buildTcl([{name: 'P1', records: [{...square, prefix: [0xc0, 7, ...i16(3)]}, square, {...square, prefix: [0x00]}]}]);
    const lengths = parseTcl(bytes).commands.map((c) => (c.kind === 'unknown' ? c.length : -1));
    expect(lengths).toEqual([2 + 4 + 6, 2 + 6, 2 + 1 + 6]);
  });

  it('a group resets both masks, so its children carry no stale attribute bytes', () => {
    const square = {type: 0x05, body: i16(1, 2, 3)};
    const bytes = buildTcl([{name: 'P1', records: [{...square, prefix: [0x80, 7]}, tclRecord.group('RWY', 1), {...square, prefix: [0x00]}]}]);
    const cmds = parseTcl(bytes).commands;
    expect(cmds.map((c) => (c.kind === 'unknown' ? c.length : c.kind))).toEqual([2 + 2 + 6, 'group', 2 + 1 + 6, 'group']);
  });

  it('reads one-byte tags below revision 4', () => {
    const bytes = buildTcl([{name: 'P1', records: [{type: 0x05, body: i16(1, 2, 3)}]}], {rev: 3});
    expect(parseTcl(bytes).commands).toEqual([{kind: 'unknown', tag: 0x05, offset: 18, length: 1 + 6}]);
  });

  it('frames every record type in the format table', () => {
    const pts = (n: number) => [...i16(n), ...i16(...Array.from({length: n * 2}, (_, k) => k))];
    const records = [
      {type: 0x01, body: i16(1, 2)},
      {type: 0x05, body: i16(1, 2, 3)},
      {type: 0x06, body: i16(1, 2, 3, 4)},
      {type: 0x08, body: i16(1, 2, 3)},
      {type: 0x09, body: i16(1, 2, 3, 4)},
      {type: 0x0a, body: i16(0, 0, 9, 9, 1, 1, 2, 2)},
      {type: 0x0b, body: i16(0, 0, 9, 9, 1, 1, 2, 2)},
      {type: 0x0c, body: i16(0, 0, 9, 9, 1, 1, 2, 2)},
      {type: 0x0e, body: [...i16(0, 0, 3), 65, 66, 67]},
      {type: 0x11, body: [0x02, 3, ...i16(0, 0, 1, 0, 1, 1, 0, 1), 65, 66, 67]},
      {type: 0x14, body: [...i16(2), 0x80, ...i16(0, 0, 4, 4), 0x01, ...i16(3), ...i16(0, 0, 1, 1, 2, 2)]},
      {type: 0x15, body: pts(4)},
      {type: 0x16, body: pts(4)},
      {type: 0x1b, body: [...i16(0, 0, 4, 4, 2, 2), 3, 0, 0, 0, 3, 0, 0, 0, 8, 0, ...i16(0), 1, 2, 3]},
      // A sentinel after everything else: it only decodes if every record before it was framed exactly.
      {type: 0x05, body: i16(77, 88, 9)},
    ];
    const list = parseTcl(buildTcl([{name: 'P1', records}]));
    expect(list.commands.at(-1)).toMatchObject({kind: 'unknown', tag: 0x05, length: 2 + 6});
    const total = records.reduce((n, r) => n + 2 + r.body.length, 0);
    expect((list.commands.at(-1) as {offset: number}).offset).toBe(18 + total - 8);
  });
});
