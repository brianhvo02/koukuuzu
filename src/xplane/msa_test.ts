import {describe, expect, it} from 'vitest';
import type {Msa} from 'kyouyuu/xplane/msa';
import {msaAround, msaFor, type MsaView} from './msa.ts';

const msa = (airport: string, bearings: number[], extra: Partial<Msa> = {}): Msa => ({
  pointType: 11, ident: 'ABCDE', region: 'K1', airport, bearingRef: 'M', sectors: bearings.map((b, i) => ({bearingDeg: b, altitudeFt: 3000 + 1000 * i, radiusNm: 25})), ...extra,
});
const points = new Map([['ABCDE:K1', {lat: 40, lon: -100}]]);
const declinationAt = (): number => 12;

describe('msaFor', () => {
  it('gives a 3-sector MSA three wedges that tile the 360 degrees', () => {
    const [v] = msaFor('KAAA', [msa('KAAA', [0, 120, 240])], points);
    expect(v!.sectors.map((s) => [s.fromDeg, s.toDeg])).toEqual([[240, 360], [0, 120], [120, 240]]);
    expect(v!.sectors.reduce((n, s) => n + s.toDeg - s.fromDeg, 0)).toBe(360);
    expect(v!.centre).toEqual({lat: 40, lon: -100});
    expect(v!.bearingRef).toBe('M');
  });

  it('applies each altitude from the previous sector\'s bearing to its own, the first wrapping from the last', () => {
    // Bearings 240, 010, 120 with altitudes A1, A2, A3 in file order.
    const m = msa('KAAA', [240, 10, 120]);
    m.sectors[0]!.altitudeFt = 2700;
    m.sectors[1]!.altitudeFt = 4200;
    m.sectors[2]!.altitudeFt = 7700;
    const [v] = msaFor('KAAA', [m], points);
    expect(v!.sectors[0]).toMatchObject({fromDeg: 120, toDeg: 240, altitudeFt: 2700});
    expect(v!.sectors[1]).toMatchObject({fromDeg: 240, toDeg: 370, altitudeFt: 4200});
    expect(v!.sectors[2]).toMatchObject({fromDeg: 10, toDeg: 120, altitudeFt: 7700});
  });

  it('draws a single sector as the full circle', () => {
    const [v] = msaFor('KAAA', [msa('KAAA', [0])], points);
    expect(v!.sectors).toEqual([{fromDeg: 0, toDeg: 360, altitudeFt: 3000, radiusNm: 25}]);
  });

  it('keeps only that airport, and only where the reference point is known; takes variation from declinationAt', () => {
    const list = [msa('KAAA', [0, 180]), msa('KBBB', [0, 180]), msa('KAAA', [0, 180], {ident: 'NOWHERE'})];
    const views = msaFor('KAAA', list, points, declinationAt);
    expect(views).toHaveLength(1);
    expect(views[0]!.variation).toBe(12);
  });
});

it('defaults the variation to the World Magnetic Model', () => {
  const [v] = msaFor('KAAA', [msa('KAAA', [0])], new Map([['ABCDE:K1', {lat: 37, lon: -122}]]));
  expect(v!.variation).toBeGreaterThan(10);
  expect(v!.variation).toBeLessThan(16);
});

describe('msaAround', () => {
  const view = (lat: number, sectors: MsaView['sectors']): MsaView => ({centre: {lat, lon: -100}, bearingRef: 'M', variation: 0, sectors});
  const sector = {fromDeg: 0, toDeg: 360, altitudeFt: 3000, radiusNm: 25};

  it('keeps the MSAs centred within the radius', () => {
    const near = view(40, [sector]);
    expect(msaAround([near, view(42, [sector])], {lat: 40.1, lon: -100}, 30)).toEqual([near]);
  });

  it('leaves out an MSA with no sectors', () => {
    expect(msaAround([view(40, [])], {lat: 40, lon: -100}, 30)).toEqual([]);
  });
});
