import {describe, expect, it} from 'vitest';
import type {Airspace} from 'kyouyuu/xplane/airspace';
import type {AptMeta} from 'kyouyuu/xplane/aptmeta';
import type {Controller} from 'kyouyuu/xplane/atc';
import {mapScene} from '../map/scene.ts';
import type {MapData} from '../worker/api.ts';
import {memAirspacesNear, nearTransitionAltitudes, xplaneAirspaces, xplaneKind, xplaneLimits, xplaneSectors} from './airspace.ts';

const area = (cls: string, name: string, ring: {lat: number; lon: number}[]): Airspace => ({class: cls, name, floor: {ft: 0, ref: 'GND'}, ceiling: {ft: 2500, ref: 'MSL'}, ring});
const box = [{lat: 40, lon: -73}, {lat: 41, lon: -73}, {lat: 41, lon: -72}, {lat: 40, lon: -72}];

describe('xplaneKind', () => {
  it('maps the classes the map draws and drops the rest', () => {
    expect(xplaneKind('A')).toBe('A');
    expect(xplaneKind('C')).toBe('C');
    expect(xplaneKind('CTR')).toBe('ctr');
    expect(xplaneKind('R')).toBe('restricted');
    expect(xplaneKind('P')).toBe('prohibited');
    expect(xplaneKind('Q')).toBe('danger');
    expect(xplaneKind('E')).toBeUndefined();
    expect(xplaneKind('')).toBeUndefined();
    expect(xplaneKind('toString')).toBeUndefined();
  });
});

const meta = (lat: number, lon: number, ta: number | null): AptMeta => ({region: 'XX', lat, lon, elevationFt: 0, use: 'C', longestRunwayFt: 5000, transitionAltitudeFt: ta, transitionLevelFt: null});
const MSL = (ft: number) => ({ft, ref: 'MSL' as const});
const SFC = {ft: 0, ref: 'GND' as const};

describe('xplaneLimits', () => {
  it('writes the ground as SFC and, with no airport near, low MSL figures in feet marked unsure', () => {
    expect(xplaneLimits(SFC, MSL(2500))).toBe('SFC–2,500?');
    expect(xplaneLimits({ft: 1200, ref: 'GND'}, MSL(17999))).toBe('1,200 AGL–FL180');
  });
  it('rounds figures one foot off a hundred, as Jeppesen writes them', () => {
    expect(xplaneLimits(MSL(1501), MSL(2099))).toBe('1,500?–2,100?');
    expect(xplaneLimits(SFC, MSL(1499))).toBe('SFC–1,500?');
  });
  it('reads a figure above the highest nearby transition altitude as a flight level, below the lowest as feet, and marks the rest', () => {
    const near = {lowest: 5000, highest: 6000};
    const one = (ft: number) => xplaneLimits(SFC, MSL(ft), near).split('–')[1];
    expect([9500, 9499, 4500, 5500, 6000, 5000, 19500].map(one)).toEqual(['FL95', 'FL95', '4,500', '5,500?', '6,000?', '5,000?', 'FL195']);
    expect(xplaneLimits({ft: 1200, ref: 'GND'}, MSL(0), near)).toBe('1,200 AGL–NOTAM');
  });
  it('never marks sea level', () => {
    expect(xplaneLimits(MSL(0), MSL(9500))).toBe('0–9,500?');
  });
  it('decides the floor and the ceiling each on its own', () => {
    expect(xplaneLimits(MSL(4500), MSL(9500), {lowest: 5000, highest: 5000})).toBe('4,500–FL95');
  });
  it('writes a ceiling of 0 ft MSL as NOTAM', () => {
    expect(xplaneLimits({ft: 0, ref: 'GND'}, {ft: 0, ref: 'MSL'})).toBe('SFC–NOTAM');
  });
  it('writes MSL at 18,000 ft and above as a flight level', () => {
    expect(xplaneLimits({ft: 19500, ref: 'MSL'}, {ft: 66000, ref: 'MSL'})).toBe('FL195–FL660');
    expect(xplaneLimits({ft: 2500, ref: 'MSL'}, {ft: 18000, ref: 'MSL'})).toBe('2,500?–FL180');
  });
});

describe('nearTransitionAltitudes', () => {
  const square = [{lat: 50, lon: 10}, {lat: 51, lon: 10}, {lat: 51, lon: 11}, {lat: 50, lon: 11}];
  // 1° of longitude at 50.5N is about 38.2 nm.
  const eastBy = (nm: number) => 11 + nm / (60 * Math.cos(50.5 * Math.PI / 180));
  it('takes the airports inside the area or within 50 nm of its edge that have a transition altitude', () => {
    expect(nearTransitionAltitudes(square, [meta(50.5, 10.5, 5000), meta(50.5, eastBy(40), 6000), meta(50.5, eastBy(60), 9000), meta(50.6, 10.6, null)])).toEqual({lowest: 5000, highest: 6000});
  });
  it('counts an airport on a corner, and gives nothing with no airport near', () => {
    expect(nearTransitionAltitudes(square, [meta(51, 11, 7000)])).toEqual({lowest: 7000, highest: 7000});
    expect(nearTransitionAltitudes(square, [meta(30, 10, 5000)])).toBeUndefined();
  });
  it('finds airports on both sides of 180° for an area across it', () => {
    const ring = [{lat: -0.5, lon: 179}, {lat: 0.5, lon: 179}, {lat: 0.5, lon: -179}, {lat: -0.5, lon: -179}];
    expect(nearTransitionAltitudes(ring, [meta(0, 179.5, 3000), meta(0, -179.5, 4000)])).toEqual({lowest: 3000, highest: 4000});
  });
});

describe('xplaneAirspaces', () => {
  it('reads limits against the airports near each area', () => {
    const d = (ceiling: number): Airspace => ({...area('D', 'NEAR', box), ceiling: MSL(ceiling)});
    expect(xplaneAirspaces([d(9500)], new Map([['XTST', meta(40.5, -72.5, 5000)]]))[0]!.limits).toBe('SFC–FL95');
    expect(xplaneAirspaces([d(9500)], new Map())[0]!.limits).toBe('SFC–9,500?');
    // With no airport near, the nearest one anywhere decides only when nothing below 18,000 ft can be a level there.
    expect(xplaneAirspaces([d(9500)], new Map([['KFAR', meta(45.5, -72.5, 18000)]]))[0]!.limits).toBe('SFC–9,500');
    expect(xplaneAirspaces([d(9500)], new Map([['XLOW', meta(45.5, -72.5, 5000)]]))[0]!.limits).toBe('SFC–9,500?');
    expect(xplaneAirspaces([d(9500)], new Map([['XLOW', meta(45.5, -72.5, 5000)], ['KFAR', meta(48.5, -72.5, 18000)]]))[0]!.limits).toBe('SFC–9,500?');
    // The nearest airport to an area across 180° is found from its true centre, not from 0° longitude.
    const fiji: Airspace = {...area('D', 'FIJI', [{lat: 0, lon: 179.5}, {lat: 1, lon: 179.5}, {lat: 1, lon: -179.5}, {lat: 0, lon: -179.5}]), ceiling: MSL(9500)};
    expect(xplaneAirspaces([fiji], new Map([['XDL', meta(5, 180, 18000)], ['XZERO', meta(0.5, 0, 5000)]]))[0]!.limits).toBe('SFC–9,500');
    // An airport across 180° from the area's cells is not near it.
    expect(xplaneAirspaces([d(9500)], new Map([['XFAR', meta(40.5, 107.5, 5000)]]))[0]!.limits).toBe('SFC–9,500?');
  });

  it('drops class E, keeps the order and computes bounds from the ring', () => {
    const list = xplaneAirspaces([area('B', 'ONE', box), area('E', 'SKIP', box), area('R', 'TWO', box)]);
    expect(list.map((a) => [a.name, a.kind, a.limits])).toEqual([['ONE', 'B', 'SFC–2,500?'], ['TWO', 'restricted', 'SFC–2,500?']]);
    expect(list[0]!.rings).toEqual([box]);
    expect(list[0]!.bounds).toEqual({north: 41, south: 40, east: -72, west: -73});
  });

  it('gives a ring across the date line a west above its east, and keeps it narrow on the map', () => {
    const ring = [{lat: 0, lon: 179.5}, {lat: 1, lon: 179.5}, {lat: 1, lon: -179.5}, {lat: 0, lon: -179.5}];
    const [a] = xplaneAirspaces([area('D', 'FIJI', ring)]);
    expect(a!.bounds).toEqual({north: 1, south: 0, east: -179.5, west: 179.5});
    const near = memAirspacesNear([a!], {lat: 0.5, lon: 180}, 20);
    expect(near).toHaveLength(1);
    expect(near[0]!.rings).toEqual([ring]);
    const data = {centre: {lat: 0.5, lon: 180}, airports: [], runways: [], ils: [], vors: [], ndbs: [], waypoints: [], airways: [], holds: [], msa: [], obstacles: [], airspaces: near} as unknown as MapData;
    const xs = mapScene(data).airspaces[0]!.rings[0]!.filter((_, i) => i % 2 === 0);
    // The ring is 1° wide: 60 chart units, not 359°.
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(60, 3);
  });

  it('leaves out areas beyond the radius', () => {
    const [a] = xplaneAirspaces([area('B', 'ONE', box)]);
    expect(memAirspacesNear([a!], {lat: 40.5, lon: -72.5}, 10)).toHaveLength(1);
    expect(memAirspacesNear([a!], {lat: 50, lon: -72.5}, 10)).toEqual([]);
  });
});

describe('xplaneSectors', () => {
  const ctr = (role: Controller['role'], khz: number[], rings: typeof box[]): Controller => ({name: 'OAKLAND', facilityId: 'ZOA', role, khz, areas: rings.map((ring) => ({floorFt: 0, ceilingFt: 60000, ring}))});
  it('keeps only ctr, writes at most 3 frequencies and gives each area its own ring', () => {
    const other = box.map((p) => ({lat: p.lat + 5, lon: p.lon}));
    const list = xplaneSectors([ctr('ctr', [127800, 133500, 120250, 118000], [box, other]), ctr('twr', [118300], [box]), ctr('tracon', [119000], [box]), ctr('ctr', [121500], [])]);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({name: 'OAKLAND 127.800 133.500 120.250', kind: 'sector', rings: [box, other], bounds: {north: 46, south: 40}});
    expect(list[0]!.limits).toBeUndefined();
  });
});
