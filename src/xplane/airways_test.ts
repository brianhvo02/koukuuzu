import {describe, expect, it} from 'vitest';
import type {AirwaySegment} from 'kyouyuu/xplane/awy';
import type {Hold as XpHold} from 'kyouyuu/xplane/hold';
import type {LatLon} from '../map/projection.ts';
import {xplaneAirways, xplaneHolds} from './airways.ts';

const points = new Map<string, LatLon>([['AAA:K1', {lat: 40, lon: -100}], ['BBB:K1', {lat: 41, lon: -101}]]);
const end = (ident: string) => ({ident, region: 'K1', type: 11});
const segment = (to: string, names: string[]): AirwaySegment => ({from: end('AAA'), to: end(to), direction: 'N', high: false, baseFl: 50, topFl: 450, names});
const hold = (extra: Partial<XpHold> = {}): XpHold => ({ident: 'AAA', region: 'K1', airport: null, fixType: 11, inboundCourseDeg: 0, legTimeMin: 1, legDistanceNm: null, turn: 'R', minAltFt: null, maxAltFt: 12000, speedKt: null, ...extra});
const declinationAt = (p: LatLon): number => (p.lat === 40 ? 10 : -3);

describe('xplaneAirways', () => {
  it('gives a segment with two names two records', () => {
    expect(xplaneAirways([segment('BBB', ['V1', 'V2'])], points)).toEqual([
      {ident: 'V1', from: {lat: 40, lon: -100}, to: {lat: 41, lon: -101}, high: false},
      {ident: 'V2', from: {lat: 40, lon: -100}, to: {lat: 41, lon: -101}, high: false},
    ]);
  });

  it('keeps whether the airway is high or low', () => {
    expect(xplaneAirways([{...segment('BBB', ['J1']), high: true}], points)[0]?.high).toBe(true);
  });

  it('drops a segment with an unknown end', () => {
    expect(xplaneAirways([segment('ZZZ', ['V1'])], points)).toEqual([]);
  });
});

describe('xplaneHolds', () => {
  it('takes each hold\'s variation at its own fix', () => {
    const at41 = new Map<string, LatLon>([['AAA:K1', {lat: 40, lon: -100}], ['BBB:K1', {lat: 41, lon: -101}]]);
    expect(xplaneHolds([hold({inboundCourseDeg: 90}), hold({ident: 'BBB', inboundCourseDeg: 90})], at41, declinationAt).map((h) => h.inboundTrue)).toEqual([100, 87]);
  });

  it('defaults to the World Magnetic Model: some degrees east in the western US, with no stub', () => {
    const [h] = xplaneHolds([hold({inboundCourseDeg: 90})], new Map([['AAA:K1', {lat: 37, lon: -122}]]));
    expect(h!.inboundTrue).toBeGreaterThan(98);
    expect(h!.inboundTrue).toBeLessThan(106);
  });

  it('reads inbound 0 as 360 magnetic and turns it true with the declination at the fix', () => {
    expect(xplaneHolds([hold()], points, declinationAt)).toEqual([{lat: 40, lon: -100, inboundMagnetic: 360, inboundTrue: 10, turn: 'R', legNm: undefined, legMinutes: 1, minFt: undefined, maxFt: 12000}]);
  });

  it('collapses identical holds into one', () => {
    expect(xplaneHolds([hold(), hold({maxAltFt: 8000})], points, declinationAt)).toHaveLength(1);
  });

  it('drops a hold whose fix is not in the index', () => {
    expect(xplaneHolds([hold({ident: 'ZZZ'})], points, declinationAt)).toEqual([]);
  });
});
