import {describe, expect, it} from 'vitest';
import type {Navaid} from 'kyouyuu/xplane/nav';
import type {AptMeta} from 'kyouyuu/xplane/aptmeta';
import {mergeRunways, xplaneAirportInfo, xplaneIls, xplaneMapRunways} from './airport-details.ts';
import type {IndexAirport, IndexRunway} from './airport-index.ts';

// Synthetic airport: 09L/27R runs east along latitude 10, about 3 km long.
const W = {lat: 10, lon: 20};
const E = {lat: 10, lon: 20.0275};
const aptRunway = (a: string, b: string): IndexRunway => ({widthFt: 150, surface: 'asphalt', ends: [{ident: a, ...W, displacedFt: 0}, {ident: b, ...E, displacedFt: 0}]});
const cifp = (ident: string, p: {lat: number; lon: number}) => ({ident, ...p, elevationFt: 5});

describe('mergeRunways', () => {
  it('takes width, surface and length from the matching apt.dat runway', () => {
    // CIFP thresholds sit inside apt.dat's ends (displaced), so only apt.dat's end-to-end distance fits the length.
    const out = mergeRunways([cifp('09L', {lat: 10, lon: 20.002}), cifp('27R', {lat: 10, lon: 20.0255})], [aptRunway('09L', '27R')]);
    expect(out).toHaveLength(1);
    expect(out[0]!.idents).toBe('09L/27R');
    const aptFt = 2 * 6371008.8 * Math.asin(Math.sin((0.0275 * Math.PI) / 360) * Math.cos((10 * Math.PI) / 180)) * 3.28084;
    expect(Math.abs(out[0]!.lengthFt - aptFt)).toBeLessThanOrEqual(1);
    expect(out[0]!.widthFt).toBe(150);
    expect(out[0]!.surface).toBe('asphalt');
    expect(out[0]!.ends[0]!.trueBearing).toBeCloseTo(90, 0);
    expect(out[0]!.ends[1]!.trueBearing).toBeCloseTo(270, 0);
  });
  it('matches a renumbered runway by position and keeps the CIFP idents', () => {
    const out = mergeRunways([cifp('10L', W), cifp('28R', E)], [aptRunway('09L', '27R')]);
    expect(out).toHaveLength(1);
    expect(out[0]!.idents).toBe('10L/28R');
    expect(out[0]!.widthFt).toBe(150);
  });
  it('matches a lone CIFP end to its apt.dat runway', () => {
    const out = mergeRunways([cifp('28R', E)], [aptRunway('10L', '28R')]);
    expect(out).toHaveLength(1);
    expect(out[0]!.idents).toBe('28R');
    expect(out[0]!.widthFt).toBe(150);
    expect(out[0]!.lengthFt).toBeGreaterThan(9000);
    expect(out[0]!.ends[0]!.trueBearing).toBeCloseTo(270, 0);
  });
  it('matches a half-renumbered runway by the ident they share', () => {
    const out = mergeRunways([cifp('10L', W), cifp('28R', E)], [aptRunway('10L', '27R')]);
    expect(out).toHaveLength(1);
    expect(out[0]!.idents).toBe('10L/28R');
    expect(out[0]!.widthFt).toBe(150);
  });
  it('drops apt.dat runways CIFP does not have', () => {
    const other = {...aptRunway('04', '22'), ends: [{ident: '04', lat: 10.05, lon: 20, displacedFt: 0}, {ident: '22', lat: 10.05, lon: 20.02, displacedFt: 0}]} as IndexRunway;
    const out = mergeRunways([cifp('09L', W), cifp('27R', E)], [aptRunway('09L', '27R'), other]);
    expect(out).toHaveLength(1);
  });
  it('leaves width unknown when nothing matches', () => {
    const far = {lat: 10.01, lon: 20};
    const out = mergeRunways([cifp('09L', W), cifp('27R', E)], [{...aptRunway('04', '22'), ends: [{ident: '04', ...far, displacedFt: 0}, {ident: '22', lat: 10.01, lon: 20.02, displacedFt: 0}]}]);
    expect(out).toHaveLength(1);
    expect(out[0]!.widthFt).toBeUndefined();
    expect(out[0]!.lengthFt).toBeGreaterThan(0);
  });
  it('uses apt.dat as it is without CIFP ends', () => {
    const out = mergeRunways([], [aptRunway('09L', '27R'), {...aptRunway('04', '22'), widthFt: 0}]);
    expect(out.map((r) => r.idents)).toEqual(['09L/27R', '04/22']);
    expect(out[1]!.widthFt).toBeUndefined();
  });
});

const loc = (extra: Partial<Navaid>): Navaid => ({code: 4, kind: 'loc-ils', lat: 0, lon: 0, elevationFt: 0, frequency: 10955, range: 18, value: 284 * 360 + 297.5, ident: 'ISFO', airport: 'KSFO', region: 'K2', runway: '28R', name: '', ...extra}) as Navaid;

describe('xplaneIls', () => {
  it('joins a localizer with its glideslope and decodes both', () => {
    const rows = [loc({}), loc({code: 6, kind: 'gs', value: 300000 + 297.5})];
    expect(xplaneIls(rows)).toEqual([{runway: '28R', ident: 'ISFO', mhz: 109.55, magneticCourse: 284, trueCourse: 297.5, glideslope: 3}]);
  });
  it('gives glideslope 0 without a gs row', () => {
    expect(xplaneIls([loc({})])[0]!.glideslope).toBe(0);
  });
});

const meta: AptMeta = {region: 'K2', lat: 10, lon: 20.01, elevationFt: 13, use: 'C', longestRunwayFt: 10000, transitionAltitudeFt: 18000, transitionLevelFt: null};
const indexed: IndexAirport = {
  icao: 'KTST', name: 'Test Intl', city: 'Testville', state: 'CA', country: 'US', runways: [],
  frequencies: [{service: 'Tower', name: 'TEST TOWER', mhz: 118.3}, {service: 'ATIS', name: 'TEST ATIS', mhz: 135.1}],
};

describe('xplaneAirportInfo', () => {
  const runways = mergeRunways([cifp('09L', W), cifp('27R', E)], [aptRunway('09L', '27R')]);
  it('fills from the index', () => {
    const info = xplaneAirportInfo('KTST', {meta, runways, ils: xplaneIls([loc({runway: '27R'})]), airport: indexed, cycle: '2611'});
    expect(info.airport).toMatchObject({key: -1, name: 'Test Intl', city: 'Testville', region: 'K2', iata: ''});
    expect(info.runways[0]).toMatchObject({idents: '09L/27R', widthFt: 150, surface: 'asphalt'});
    expect(info.frequencies.map((f) => f.service)).toEqual(['ATIS', 'Tower']);
    expect(info.ils).toHaveLength(1);
    expect(info.transition).toEqual({altitudeFt: 18000, levelFt: null});
    expect(info.fromAptDat).toBe(true);
    expect(info.source).toBe('xplane');
    expect(info.cycle.cycle).toBe('2611');
    expect(Math.round(info.airport.magneticVariation! * 10) / 10).toBe(info.airport.magneticVariation);
  });
  it('is bare without the index', () => {
    const info = xplaneAirportInfo('KTST', {meta, runways, ils: []});
    expect(info.airport.name).toBe('');
    expect(info.frequencies).toEqual([]);
    expect(info.fromAptDat).toBe(false);
  });
});

describe('xplaneMapRunways', () => {
  it('draws a line per runway and an approach per end', () => {
    const runways = mergeRunways([cifp('09L', W), cifp('27R', E)], [aptRunway('09L', '27R')]);
    const out = xplaneMapRunways(runways, xplaneIls([loc({runway: '27R', value: 270 * 360 + 271})]));
    expect(out.runways).toEqual([{from: W, to: E}]);
    expect(out.approaches).toHaveLength(2);
    expect(out.approaches[0]!.ils).toBeUndefined();
    expect(out.approaches[0]!.courseTrue).toBeCloseTo(90, 0);
    expect(out.approaches[1]).toMatchObject({courseTrue: 271, ils: 'ISFO 109.55 270°'});
  });
});
