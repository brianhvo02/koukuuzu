import {describe, expect, it} from 'vitest';
import type {Fix} from 'kyouyuu/xplane/fix';
import type {Navaid} from 'kyouyuu/xplane/nav';
import {pointIndex, xplaneNavaids, xplaneWaypoints} from './navaids.ts';

const KINDS: Record<number, Navaid['kind']> = {2: 'ndb', 3: 'vor', 12: 'dme-ils', 13: 'dme'};
const nav = (code: number, ident: string, name: string, extra: Partial<Navaid> = {}): Navaid => ({
  code, kind: KINDS[code], lat: 40, lon: -100, elevationFt: 0, frequency: 11500, range: 40, value: 0, ident, airport: null, region: 'K1', runway: null, name, ...extra,
});
const fix = (ident: string, region: string, lat: number, lon: number): Fix => ({ident, region, airport: null, lat, lon, type: null, name: null});

describe('xplaneNavaids', () => {
  it('makes one VOR/DME of a VOR row and its DME row', () => {
    const {vors} = xplaneNavaids([nav(3, 'ABC', 'Alpha VOR-DME'), nav(12, 'ABC', 'Alpha VOR-DME')]);
    expect(vors).toEqual([{ident: 'ABC', name: 'Alpha VOR-DME', lat: 40, lon: -100, mhz: 115, type: 'VOR/DME'}]);
  });

  it('reads a VORTAC, a TACAN, a plain VOR and a lone DME from the name', () => {
    const {vors} = xplaneNavaids([nav(3, 'AAA', 'Alpha VORTAC'), nav(3, 'BBB', 'Bravo VOR'), nav(13, 'CCC', 'Charlie TACAN', {lat: 41}), nav(13, 'DDD', 'Delta DME', {lat: 42})]);
    expect(vors.map((v) => v.type)).toEqual(['VORTAC', 'VOR', 'TACAN', 'DME']);
  });

  it('keeps a DME row that is not at a VOR', () => {
    const {vors} = xplaneNavaids([nav(3, 'ABC', 'Alpha VOR'), nav(12, 'ABC', 'Alpha DME', {lat: 45})]);
    expect(vors).toHaveLength(2);
  });

  it('gives an NDB at 362 as khz 362', () => {
    const {ndbs} = xplaneNavaids([nav(2, 'NDB', 'Echo NDB', {frequency: 362})]);
    expect(ndbs).toEqual([{ident: 'NDB', name: 'Echo NDB', lat: 40, lon: -100, khz: 362}]);
  });

  it('leaves out an ILS DME', () => {
    const {vors} = xplaneNavaids([nav(12, 'IXY', 'KXYZ 09 ILS DME', {airport: 'KXYZ'})]);
    expect(vors).toEqual([]);
  });
});

describe('xplaneWaypoints', () => {
  it('keeps ident and position', () => {
    expect(xplaneWaypoints([fix('FIXAA', 'K1', 1, 2)])).toEqual([{ident: 'FIXAA', lat: 1, lon: 2}]);
  });
});

describe('pointIndex', () => {
  it('gives a fix priority over a navaid of the same ident and region', () => {
    const index = pointIndex([fix('ABC', 'K1', 10, 20)], [nav(3, 'ABC', 'Alpha VOR'), nav(3, 'ABC', 'Other VOR', {region: 'K2', lat: 5})]);
    expect(index.get('ABC:K1')).toEqual({lat: 10, lon: 20});
    expect(index.get('ABC:K2')).toEqual({lat: 5, lon: -100});
  });

  it('gives an NDB priority over a VOR', () => {
    const index = pointIndex([], [nav(3, 'ABC', 'Alpha VOR', {lat: 1}), nav(2, 'ABC', 'Alpha NDB', {lat: 2})]);
    expect(index.get('ABC:K1')).toEqual({lat: 2, lon: -100});
  });

  it('places a lone DME, which procedures name as their arc centre, behind the VOR and NDB', () => {
    const index = pointIndex([], [nav(13, 'LONE', 'Lone DME', {lat: 3}), nav(13, 'ABC', 'Alpha DME', {lat: 4}), nav(3, 'ABC', 'Alpha VOR', {lat: 1})]);
    expect(index.get('LONE:K1')).toEqual({lat: 3, lon: -100});
    expect(index.get('ABC:K1')).toEqual({lat: 1, lon: -100});
  });
});
