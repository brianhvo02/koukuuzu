import {describe, expect, it} from 'vitest';
import type {Bounds} from './bounds.ts';
import {boxOverlap, limitsKey, mergeAirports, mergeAirspaces} from './merge.ts';

const box = (south: number, north: number, west: number, east: number): Bounds => ({south, north, west, east});

describe('boxOverlap', () => {
  it('is 1 for the same box and 0 for disjoint boxes', () => {
    expect(boxOverlap(box(0, 2, 0, 2), box(0, 2, 0, 2))).toBe(1);
    expect(boxOverlap(box(0, 1, 0, 1), box(5, 6, 5, 6))).toBe(0);
  });
  it('is the shared area over the area of both together, so a small box inside a big one scores low', () => {
    expect(boxOverlap(box(0, 2, 0, 2), box(1, 3, 1, 3))).toBeCloseTo(1 / 7);
    expect(boxOverlap(box(0, 10, 0, 10), box(2, 3, 2, 3))).toBeCloseTo(0.01);
  });
  it('copes with boxes across the date line', () => {
    expect(boxOverlap(box(0, 2, 179, -179), box(0, 2, 179.2, -179))).toBeGreaterThan(0.5);
    expect(boxOverlap(box(0, 2, 179, -179), box(0, 2, 10, 20))).toBe(0);
  });
});

describe('limitsKey', () => {
  it('reads both sources\' texts as the same figures', () => {
    expect(limitsKey('SFC–1,500')).toBe(limitsKey('SFC–1,499'));
    expect(limitsKey('SFC–9,500?')).toBe(limitsKey('SFC–FL95'));
    expect(limitsKey('SFC–9,500?')).toBe(limitsKey('SFC–9,500'));
    expect(limitsKey('1,500–2,100')).toBe(limitsKey('1,501–2,099'));
    expect(limitsKey('FL115–FL195')).toBe(limitsKey('11,500–FL195'));
    expect(limitsKey('1,500 AGL–3,500 AGL')).toBe(limitsKey('1,500–3,500'));
    expect(limitsKey('GND–UNL')).toBe(limitsKey('SFC–FL600'));
    expect(limitsKey('SFC–NOTAM')).toBe(limitsKey('SFC–0'));
  });
  it('tells different figures apart', () => {
    expect(limitsKey('SFC–2,500')).not.toBe(limitsKey('SFC–3,000'));
    expect(limitsKey('1,500–FL600')).not.toBe(limitsKey('1,500–9,500'));
  });
});

describe('mergeAirspaces', () => {
  const xplane = [{kind: 'D' as const, limits: 'SFC–2,500', bounds: box(40, 41, -74, -73)}];
  const d = (over: object) => ({kind: 'D' as const, limits: 'SFC–2,500', bounds: box(40.02, 41, -74, -73.02), ...over});
  it('drops a Jeppesen area matching an X-Plane one', () => {
    expect(mergeAirspaces([d({})], xplane).add).toEqual([]);
  });
  it('drops one whose limits differ only in how they are written', () => {
    expect(mergeAirspaces([d({limits: 'SFC–2,501'})], [{...xplane[0]!, limits: 'SFC–2,499'}]).add).toEqual([]);
  });
  it('keeps a shared kind with no X-Plane area of that kind nearby', () => {
    const c = d({kind: 'C'});
    expect(mergeAirspaces([c], xplane).add).toEqual([c]);
  });
  it('matches an X-Plane control zone with a Jeppesen class C or D, and X-Plane danger with warning, alert and MOA', () => {
    const ctr = [{...xplane[0]!, kind: 'ctr' as const}];
    expect(mergeAirspaces([d({}), d({kind: 'C'})], ctr).add).toEqual([]);
    const danger = [{...xplane[0]!, kind: 'danger' as const}];
    expect(mergeAirspaces(['danger', 'warning', 'alert', 'moa'].map((kind) => d({kind})), danger).add).toEqual([]);
  });
  it('always keeps kinds X-Plane never has', () => {
    const every = (['A', 'B', 'C', 'D', 'ctr', 'restricted', 'prohibited', 'danger'] as const).map((kind) => ({...xplane[0]!, kind}));
    const kept = (['adiz', 'sfr', 'fir'] as const).map((kind) => d({kind}));
    expect(mergeAirspaces(kept, every).add).toEqual(kept);
  });
  it('keeps the same box with different limits, or a kind that does not match', () => {
    const limits = d({limits: 'SFC–3,000'});
    const ctr = d({kind: 'ctr'});
    const b = d({kind: 'B'});
    expect(mergeAirspaces([limits, ctr, b], xplane).add).toEqual([limits, ctr, b]);
  });
  it('keeps a small area inside an X-Plane one with the same limits (a traffic zone inside a control zone)', () => {
    const atz = d({bounds: box(40.4, 40.6, -73.6, -73.4)});
    expect(mergeAirspaces([atz], xplane).add).toEqual([atz]);
  });
});

describe('mergeAirspaces limitsFor', () => {
  const area = (over: object) => ({kind: 'ctr' as const, limits: '0–9,500', bounds: box(40, 41, -74, -73), ...over});
  const jep = (over: object) => ({kind: 'D' as const, limits: 'SFC–FL95', bounds: box(40, 41, -74, -73), ...over});
  it('gives Jeppesen\'s text for an X-Plane area it matches (a flight level written in feet)', () => {
    const x = area({});
    expect(mergeAirspaces([jep({})], [x]).limitsFor.get(x)).toBe('SFC–FL95');
  });
  it('leaves an X-Plane area with no match out', () => {
    const near = area({});
    const other = area({limits: '0–3,000'});
    const far = area({bounds: box(10, 11, 10, 11)});
    const kind = area({kind: 'restricted'});
    const {limitsFor} = mergeAirspaces([jep({})], [near, other, far, kind]);
    expect([...limitsFor.keys()]).toEqual([near]);
  });
  it('takes the Jeppesen area with the larger overlap when several match', () => {
    const x = area({});
    const worse = jep({limits: 'SFC–9,501', bounds: box(40.2, 41, -74, -73.2)});
    const better = jep({bounds: box(40.02, 41, -74, -73.02)});
    expect(mergeAirspaces([worse, better], [x]).limitsFor.get(x)).toBe('SFC–FL95');
    expect(mergeAirspaces([better, worse], [x]).limitsFor.get(x)).toBe('SFC–FL95');
  });
  it('adds the Jeppesen areas that matched nothing, and none of the matched', () => {
    const x = area({});
    const matched = jep({});
    const lone = jep({kind: 'adiz'});
    expect(mergeAirspaces([matched, lone], [x]).add).toEqual([lone]);
  });
});

describe('mergeAirports', () => {
  const jeppesen = [{ident: 'KAAA', name: 'Alpha', lat: 1, lon: 1, hasCharts: true}, {ident: 'KCCC', name: 'Gamma', lat: 3, lon: 3, hasCharts: true}];
  const xplane = new Map([['KAAA', {lat: 1.5, lon: 1.5}], ['KBBB', {lat: 2, lon: 2}]]);
  it('unions by ident with X-Plane position and Jeppesen name and charts', () => {
    expect(mergeAirports(xplane, jeppesen)).toEqual([
      {ident: 'KAAA', name: 'Alpha', lat: 1.5, lon: 1.5, hasCharts: true},
      {ident: 'KBBB', name: '', lat: 2, lon: 2, hasCharts: false},
      {ident: 'KCCC', name: 'Gamma', lat: 3, lon: 3, hasCharts: true},
    ]);
  });
});
