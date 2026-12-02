import {describe, expect, it} from 'vitest';
import {buildJ3g, j3nRecord} from '../../test/fixtures/build.ts';
import {decodeBoundary, decodeControlledAirspace, decodeFir, decodeLimit, decodeSpecialUseAirspace, limitsText, openJ3g, outline, type BoundarySegment} from './airspace.ts';

const D = 2 ** 23;
const deg = (d: number) => Math.round(d * D);

/** An airspace record's bounds (north, south, east, west) and geometry (start, count). */
const common = (start: number, count: number): Parameters<typeof j3nRecord>[1] => [
  [48, 'i32', deg(41)],
  [52, 'i32', deg(40)],
  [56, 'i32', deg(-73)],
  [60, 'i32', deg(-74.5)],
  [64, 'u32', start],
  [68, 'u32', count],
];

describe('airspace records', () => {
  it('controlled airspace (table 13): name, class, bounds and where its boundary is', () => {
    const r = j3nRecord(208, [[16, 'u32', 1], [35, 'u8', 4], [177, 'u8', 'B'.charCodeAt(0)], ...common(120, 7)]);
    expect(decodeControlledAirspace(r, ['X', 'NEW YORK'])).toMatchObject({
      name: 'NEW YORK',
      kind: 'B',
      bounds: {north: 41, south: 40, east: -73, west: -74.5},
      start: 120,
      count: 7,
    });
  });

  it('only classes B, C and D are kept from controlled airspace', () => {
    const cls = (c: string) => decodeControlledAirspace(j3nRecord(208, [[16, 'u32', 0], [177, 'u8', c.charCodeAt(0)], ...common(0, 1)]), ['A'])?.kind;
    expect(['B', 'C', 'D', 'A', 'E', 'G', ' '].map(cls)).toEqual(['B', 'C', 'D', undefined, undefined, undefined, undefined]);
  });

  it('special use airspace (table 14): name and type; restricted, prohibited, warning, danger, alert and MOA are kept', () => {
    const sua = (type: number) => decodeSpecialUseAirspace(j3nRecord(176, [[16, 'u32', 0], [35, 'u8', type], ...common(5, 8)]), ['W-105A']);
    expect(sua(14)).toMatchObject({name: 'W-105A', kind: 'warning', bounds: {north: 41, south: 40, east: -73, west: -74.5}, start: 5, count: 8});
    expect([10, 9, 7, 3, 8].map((t) => sua(t)?.kind)).toEqual(['restricted', 'prohibited', 'danger', 'alert', 'moa']);
    // The ADIZ (2) and special flight rules areas (34: the DC SFRA and FRZ, the Hudson River Exclusion) are drawn too.
    expect([2, 34].map((t) => sua(t)?.kind)).toEqual(['adiz', 'sfr']);
    // Nature reserves (32) and parachute areas (33) are not.
    expect([32, 33].map((t) => sua(t))).toEqual([undefined, undefined]);
  });
});

describe('FIRs (FIROnly, 168-byte records)', () => {
  it('a FIR, or a combined FIR and UIR, is kept; a UIR alone is not (the low digit of byte 36: 1 FIR, 2 UIR, 3 both)', () => {
    const fir = (kind: number) => decodeFir(j3nRecord(168, [[16, 'u32', 0], [36, 'u8', kind], ...common(17515, 62)]), ['NEW YORK']);
    expect(fir(0x21)).toMatchObject({name: 'NEW YORK', kind: 'fir', start: 17515, count: 62, bounds: {north: 41}});
    expect(fir(0x23)?.kind).toBe('fir');
    expect(fir(0x41)?.kind).toBe('fir');
    expect(fir(0x22)).toBeUndefined();
  });
});

describe('vertical limits', () => {
  // 24 bits of feet and a reference byte above them: 0 MSL, 1 AGL, 2 flight level.
  const limit = (feet: number, ref = 0) => feet | (ref << 24);

  it('decodeLimit: feet with their reference, and the surface, ground and unlimited codes', () => {
    expect(decodeLimit(limit(1500))).toEqual({feet: 1500, ref: 'MSL'});
    expect(decodeLimit(limit(1000, 1))).toEqual({feet: 1000, ref: 'AGL'});
    expect(decodeLimit(limit(23000, 2))).toEqual({feet: 23000, ref: 'FL'});
    expect([0x7ffffe, 0x7ffffb, 0x7ffffd, 0x7ffffc].map((v) => decodeLimit(limit(v)))).toEqual(['SFC', 'GND', 'UNL', 'NOTAM']);
    // Not specified, and the two codes used by only three areas in the database.
    expect([0x7fffff, 0x7ffff6, 0x7ffff5, limit(100, 3)].map(decodeLimit)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('limitsText: floor to ceiling; "above 500" (501) and "below 14,000" (13,999) read as the round figure', () => {
    expect(limitsText('SFC', {feet: 7000, ref: 'MSL'})).toBe('SFC–7,000');
    expect(limitsText({feet: 501, ref: 'MSL'}, {feet: 13999, ref: 'MSL'})).toBe('500–14,000');
    expect(limitsText({feet: 20000, ref: 'FL'}, {feet: 23000, ref: 'FL'})).toBe('FL200–FL230');
    expect(limitsText('GND', {feet: 1000, ref: 'AGL'})).toBe('GND–1,000 AGL');
    expect(limitsText({feet: 18000, ref: 'MSL'}, 'UNL')).toBe('18,000–UNL');
    expect(limitsText({feet: 5000, ref: 'MSL'}, 'NOTAM')).toBe('5,000–NOTAM');
    expect(limitsText(undefined, 'UNL')).toBeUndefined();
  });

  it('the records carry their limits: controlled at 104 and 108, special use at 96 and 100', () => {
    const ctrl = decodeControlledAirspace(j3nRecord(208, [[16, 'u32', 0], [177, 'u8', 66], [104, 'u32', limit(501)], [108, 'u32', limit(7000)], ...common(0, 1)]), ['NEW YORK']);
    expect([ctrl?.floor, ctrl?.ceiling]).toEqual([{feet: 501, ref: 'MSL'}, {feet: 7000, ref: 'MSL'}]);
    const sua = decodeSpecialUseAirspace(j3nRecord(176, [[16, 'u32', 0], [35, 'u8', 9], [96, 'u32', limit(0x7ffffe)], [100, 'u32', limit(1000, 1)], ...common(0, 1)]), ['P-75']);
    expect([sua?.floor, sua?.ceiling]).toEqual(['SFC', {feet: 1000, ref: 'AGL'}]);
  });
});

describe('boundary segments (.J3G, 80-byte records)', () => {
  it('a point and how the boundary leaves it: great circle, rhumb line, arcs, circle; and the last one', () => {
    const seg = (via: number, more: Parameters<typeof j3nRecord>[1] = []) =>
      decodeBoundary(j3nRecord(80, [[16, 'u16', via], [20, 'i32', deg(40.62347)], [24, 'i32', deg(-73.59672)], ...more]));
    expect(seg(4)).toEqual({via: 'great-circle', last: false, lat: expect.closeTo(40.62347, 6), lon: expect.closeTo(-73.59672, 6)});
    expect(seg(8).via).toBe('rhumb');
    expect(seg(68)).toMatchObject({via: 'great-circle', last: true});
    expect(seg(32, [[28, 'i32', deg(40.6329)], [32, 'i32', deg(-73.7714)]])).toMatchObject({via: 'clockwise', centre: {lat: expect.closeTo(40.6329, 6), lon: expect.closeTo(-73.7714, 6)}});
    expect(seg(80).via).toBe('anticlockwise');
    expect(seg(80).last).toBe(true);
    // A circle: its centre and a radius in tenths of a nautical mile.
    const circle = decodeBoundary(j3nRecord(80, [[16, 'u16', 66], [18, 'u16', 42], [28, 'i32', deg(40.8501)], [32, 'i32', deg(-74.0608)]]));
    expect(circle).toMatchObject({via: 'circle', last: true, radiusNm: 4.2, centre: {lat: expect.closeTo(40.8501, 6)}});
  });

  it('openJ3g reads a range of segments without reading the rest', async () => {
    const records = [0, 1, 2, 3].map((i) => j3nRecord(80, [[0, 'u32', i], [4, 'u32', 27], [16, 'u16', 4], [20, 'i32', deg(i)]]));
    const g = await openJ3g(new Blob([buildJ3g(records)]));
    expect(g.count).toBe(4);
    expect((await g.read(1, 2)).map((s) => s.lat)).toEqual([1, 2]);
  });

  it('openJ3g refuses a file whose records do not fill it', async () => {
    const bytes = buildJ3g([j3nRecord(80, [])]);
    await expect(openJ3g(new Blob([bytes.subarray(0, bytes.length - 1)]))).rejects.toThrow(/fill/);
  });
});

describe('outline', () => {
  const at = (lat: number, lon: number, via: BoundarySegment['via'] = 'great-circle', more: Partial<BoundarySegment> = {}): BoundarySegment => ({via, last: false, lat, lon, ...more});
  const nm = (a: {lat: number; lon: number}, b: {lat: number; lon: number}) => Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((b.lat * Math.PI) / 180)) * 60;

  it('straight edges: one ring through the points', () => {
    const rings = outline([at(0, 0), at(0, 1), at(1, 1, 'rhumb', {last: true})]);
    expect(rings).toEqual([[{lat: 0, lon: 0}, {lat: 0, lon: 1}, {lat: 1, lon: 1}]]);
  });

  it('a circle: a ring at its radius around the centre', () => {
    const centre = {lat: 40.85, lon: -74.06};
    const [ring] = outline([{via: 'circle', last: true, lat: 0, lon: 0, centre, radiusNm: 4.2}]);
    expect(ring!.length).toBeGreaterThan(36);
    for (const p of ring!) expect(nm(p, centre)).toBeCloseTo(4.2, 2);
  });

  it('a clockwise arc goes the clockwise way round its centre to the next point', () => {
    // From due east of the centre, clockwise (through south) to due west.
    const centre = {lat: 0, lon: 0};
    const [ring] = outline([at(0, 0.1, 'clockwise', {centre}), at(0, -0.1, 'great-circle', {last: true})]);
    const middle = ring!.slice(1, -1);
    expect(middle.length).toBeGreaterThan(4);
    expect(middle.every((p) => p.lat < 0)).toBe(true);
    for (const p of ring!) expect(nm(p, centre)).toBeCloseTo(6, 2);
  });

  it('an anticlockwise arc goes through north instead, and the last segment closes the ring', () => {
    const centre = {lat: 0, lon: 0};
    const [ring] = outline([at(0, -0.1), at(0, 0.1, 'anticlockwise', {centre, last: true})]);
    // From due east, anticlockwise back to the first point, due west: through north.
    expect(ring!.slice(2).every((p) => p.lat > 0)).toBe(true);
  });

  it('a segment marked last ends a ring; what follows starts another', () => {
    const rings = outline([at(0, 0), at(0, 1, 'great-circle', {last: true}), at(5, 5), at(5, 6, 'great-circle', {last: true})]);
    expect(rings.map((r) => r.length)).toEqual([2, 2]);
  });
});
