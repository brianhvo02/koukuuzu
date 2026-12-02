import {describe, expect, it} from 'vitest';
import {coversAirport, parseBoundaries, polygonContains, parseVatspyDat, placeStations, ringContains, vatspyAirport, type PlacedStation, type VatspyData} from './vatspy.ts';
import type {OnlineStation} from './model.ts';

const dat = [
  '; comment', '[Countries]', 'Testland|TST|', '', '[Airports]',
  'KTST|Test Combined|37.0|-122.0|TST|KZTS|1',
  'KTST|Test Intl|37.5|-122.25|TST|KZTS|0',
  'KPSU|Pseudo Only|10.5|20.5|PSU|KZTS|1',
  '[FIRs]',
  'KZTS|Test Center|ZTS|KZTS',
  'KZTS|Test Center East|ZTS_E|KZTS-E',
  'KZTO|Test Oceanic||KZTO',
  '[UIRs]',
  'TSU|Test Oceanic|KZTS,KZTO',
  '[IDL]', '180|90',
].join('\r\n');

const square = (x: number, y: number) => ({type: 'MultiPolygon', coordinates: [[[[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1], [x, y]]]]});
const geo = {type: 'FeatureCollection', features: [
  {type: 'Feature', properties: {id: 'KZTS'}, geometry: square(0, 0)},
  {type: 'Feature', properties: {id: 'KZTS-E'}, geometry: square(5, 5)},
  {type: 'Feature', properties: {id: 'KZTO'}, geometry: square(9, 9)},
  {type: 'Feature', properties: {}, geometry: null},
]};

const data = (): VatspyData => ({...parseVatspyDat(dat), boundaries: parseBoundaries(geo)});
const st = (callsign: string, kind: OnlineStation['kind']): OnlineStation => ({callsign, kind, frequency: '118.000'});

describe('parseVatspyDat', () => {
  it('reads the sections, ignoring comments, blanks and CRLF', () => {
    const d = parseVatspyDat(dat);
    expect(d.airports).toHaveLength(3);
    expect(d.airports[0]).toEqual({icao: 'KTST', name: 'Test Intl', lat: 37.5, lon: -122.25, prefix: 'TST', fir: 'KZTS'});
    expect(d.firs).toHaveLength(3);
    expect(d.firs[1]).toEqual({icao: 'KZTS', name: 'Test Center East', prefix: 'ZTS_E', boundary: 'KZTS-E'});
    expect(d.uirs).toEqual([{prefix: 'TSU', firs: ['KZTS', 'KZTO']}]);
  });
});

describe('parseBoundaries', () => {
  it('drops the closing point and the features without an id', () => {
    const b = parseBoundaries(geo);
    expect([...b.keys()]).toEqual(['KZTS', 'KZTS-E', 'KZTO']);
    expect(b.get('KZTS')).toEqual([[[{lat: 0, lon: 0}, {lat: 0, lon: 1}, {lat: 1, lon: 1}, {lat: 1, lon: 0}]]]);
  });
  it('tolerates junk', () => {
    expect(parseBoundaries(null).size).toBe(0);
  });
  it('reads a plain Polygon geometry', () => {
    const b = parseBoundaries({features: [{properties: {id: 'P'}, geometry: {type: 'Polygon', coordinates: [[[0, 0], [2, 0], [2, 2], [0, 0]]]}}]});
    expect(b.get('P')).toEqual([[[{lat: 0, lon: 0}, {lat: 0, lon: 2}, {lat: 2, lon: 2}]]]);
  });
  it('keeps a polygon\'s holes with it, and each polygon of a multipolygon apart', () => {
    const outer = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]];
    const hole = [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]];
    const b = parseBoundaries({features: [{properties: {id: 'H'}, geometry: {type: 'MultiPolygon', coordinates: [[outer, hole], [[[20, 20], [21, 20], [21, 21], [20, 20]]]]}}]});
    const polys = b.get('H')!;
    expect(polys).toHaveLength(2);
    expect(polys[0]).toHaveLength(2);
    expect(polys[1]).toHaveLength(1);
  });
});

describe('placeStations', () => {
  it('places airport facilities by prefix or ICAO, preferring the real airport', () => {
    const [a, b, c, d] = placeStations([st('TST_TWR', 'twr'), st('KTST_GND', 'gnd'), st('TST_ATIS', 'atis'), st('TST_APP', 'app')], data());
    for (const p of [a, b, c, d]) expect(p).toMatchObject({airport: 'KTST', lat: 37.5, lon: -122.25});
    expect(a.callsign).toBe('TST_TWR');
  });
  it('resolves a pseudo airport when nothing real shares the prefix', () => {
    expect(placeStations([st('PSU_TWR', 'twr')], data())[0].airport).toBe('KPSU');
  });
  it('places a centre in its FIR, the longest prefix first', () => {
    const [a, b, c] = placeStations([st('ZTS_CTR', 'ctr'), st('ZTS_E_CTR', 'ctr'), st('ZTS_30_CTR', 'ctr')], data());
    expect(a.sectors).toEqual([{name: 'Test Center', polygons: data().boundaries.get('KZTS')}]);
    expect(b.sectors?.[0]).toEqual({name: 'Test Center East', polygons: data().boundaries.get('KZTS-E')});
    expect(c.sectors?.[0].name).toBe('Test Center');
  });
  it('names the FIR ICAOs a centre or FSS resolved to', () => {
    const [a, b, c] = placeStations([st('ZTS_30_CTR', 'ctr'), st('ZTS_E_CTR', 'ctr'), st('TSU_FSS', 'fss')], data());
    expect(a.firs).toEqual(['KZTS']);
    expect(b.firs).toEqual(['KZTS']);
    expect(c.firs).toEqual(['KZTS', 'KZTO']);
  });
  it('uses the ICAO when the FIR row has no prefix', () => {
    expect(placeStations([st('KZTO_CTR', 'ctr')], data())[0].sectors?.[0].name).toBe('Test Oceanic');
  });
  it('places a FSS in every FIR of its UIR', () => {
    const p = placeStations([st('TSU_FSS', 'fss')], data())[0];
    expect(p.sectors?.map(s => s.name)).toEqual(['Test Center', 'Test Oceanic']);
  });
  it('drops what it cannot place', () => {
    expect(placeStations([st('XYZ_CTR', 'ctr'), st('FOO_TWR', 'twr'), st('TST_TWR', 'twr')], data()).map(p => p.callsign)).toEqual(['TST_TWR']);
  });
});

describe('placing edge cases', () => {
  it('skips an empty callsign part, which would match an airport with no prefix', () => {
    const d: VatspyData = {...parseVatspyDat(['[Airports]', 'XNOP|No Prefix|1.0|2.0||XFIR|0', '[FIRs]', '[UIRs]'].join('\n')), boundaries: new Map()};
    expect(placeStations([st('_TWR', 'twr'), st('_X_TWR', 'twr')], d)).toEqual([]);
  });
  it('rejects an airport row whose latitude or longitude is empty', () => {
    const d = parseVatspyDat(['[Airports]', 'XEMP|Empty Lat||2.0|EMP|XFIR|0', 'XEMQ|Empty Lon|1.0||EMQ|XFIR|0', 'XOKA|Fine|1.0|2.0|OKA|XFIR|0'].join('\n'));
    expect(d.airports.map(a => a.icao)).toEqual(['XOKA']);
  });
  it('gives a centre every FIR row sharing its prefix', () => {
    const d = parseVatspyDat(['[Airports]', '[FIRs]', 'XSHA|Shared A|XSH|XSHA', 'XSHB|Shared B|XSH|XSHB', '[UIRs]'].join('\n'));
    const full: VatspyData = {...d, boundaries: parseBoundaries({features: [{properties: {id: 'XSHA'}, geometry: square(0, 0)}, {properties: {id: 'XSHB'}, geometry: square(3, 3)}]})};
    const p = placeStations([st('XSH_CTR', 'ctr')], full)[0];
    expect(p.sectors?.map(s => s.name)).toEqual(['Shared A', 'Shared B']);
    expect(p.firs).toEqual(['XSHA', 'XSHB']);
  });
  it('falls back to a FIR when an FSS has no UIR', () => {
    expect(placeStations([st('ZTS_FSS', 'fss')], data())[0].sectors?.[0].name).toBe('Test Center');
  });
});

describe('vatspyAirport', () => {
  it('finds the real airport by ICAO before a combined-facility row', () => {
    expect(vatspyAirport(data(), 'KTST')).toMatchObject({name: 'Test Intl', lat: 37.5, lon: -122.25, fir: 'KZTS'});
    expect(vatspyAirport(data(), 'KNOP')).toBeUndefined();
  });
});

describe('ringContains', () => {
  it('tells inside from outside', () => {
    const sq = [{lat: 0, lon: 0}, {lat: 0, lon: 1}, {lat: 1, lon: 1}, {lat: 1, lon: 0}];
    expect(ringContains(sq, 0.5, 0.5)).toBe(true);
    expect(ringContains(sq, 1.5, 0.5)).toBe(false);
  });
  it('holds a point across 180° on either side', () => {
    const ring = [{lat: 50, lon: 170}, {lat: 50, lon: -170}, {lat: 40, lon: -170}, {lat: 40, lon: 170}];
    expect(ringContains(ring, 45, 179)).toBe(true);
    expect(ringContains(ring, 45, -179)).toBe(true);
    expect(ringContains(ring, 45, 0)).toBe(false);
  });
});

describe('polygons with holes', () => {
  const outer = [{lat: 0, lon: 0}, {lat: 0, lon: 10}, {lat: 10, lon: 10}, {lat: 10, lon: 0}];
  const hole = [{lat: 4, lon: 4}, {lat: 4, lon: 6}, {lat: 6, lon: 6}, {lat: 6, lon: 4}];
  const ctr: PlacedStation = {callsign: 'ZTS_CTR', kind: 'ctr', frequency: '132.150', sectors: [{name: 'T', polygons: [[outer, hole]]}]};
  it('treats a hole as outside', () => {
    expect(polygonContains([outer, hole], 5, 5)).toBe(false);
    expect(polygonContains([outer, hole], 2, 2)).toBe(true);
    expect(coversAirport(ctr, {lat: 5, lon: 5, fir: ''})).toBe(false);
    expect(coversAirport(ctr, {lat: 2, lon: 2, fir: ''})).toBe(true);
  });
});

describe('coversAirport', () => {
  // A FIR split into dashed sub-sectors (as London or Bremen), and a US centre's numbered sector.
  const subDat = ['[Airports]', 'XTSA|Test South Field|0.5|0.5|TSA|XTST|0', 'XTNA|Test North Field|2.5|0.5|TNA|XTST|0', 'KTSB|Test US Field|10.5|10.5|TSB|KZTB|0', '[FIRs]',
    'XTST|Test|TSX|XTST', 'XTST-S|Test South|TSX_S|XTST-S', 'XTST-N|Test North|TSX_N|XTST-N', 'KZTB|Test US Center|ZTB|KZTB', 'KZTB|Test US Center 30|ZTB_30|KZTB-30', '[UIRs]'].join('\n');
  const subGeo = {type: 'FeatureCollection', features: [
    {type: 'Feature', properties: {id: 'XTST'}, geometry: square(0, 0)},
    {type: 'Feature', properties: {id: 'XTST-S'}, geometry: square(0, 0)},
    {type: 'Feature', properties: {id: 'XTST-N'}, geometry: square(0, 2)},
    {type: 'Feature', properties: {id: 'KZTB'}, geometry: square(10, 10)},
    {type: 'Feature', properties: {id: 'KZTB-30'}, geometry: square(10, 10)},
  ]};
  const sub = (): VatspyData => ({...parseVatspyDat(subDat), boundaries: parseBoundaries(subGeo)});
  const at = (icao: string) => vatspyAirport(sub(), icao)!;

  it('lists a dashed sub-sector whose ring holds the airport, and not its sibling', () => {
    const [south, north] = placeStations([st('TSX_S_CTR', 'ctr'), st('TSX_N_CTR', 'ctr')], sub());
    expect(south.firs).toEqual(['XTST-S']);
    expect(coversAirport(south, at('XTSA'))).toBe(true);
    expect(coversAirport(north, at('XTSA'))).toBe(false);
    expect(coversAirport(north, at('XTNA'))).toBe(true);
  });
  it('lists a US numbered sector when its ring holds the airport', () => {
    const [s30] = placeStations([st('ZTB_30_CTR', 'ctr')], sub());
    expect(coversAirport(s30, at('KTSB'))).toBe(true);
    expect(coversAirport(s30, at('XTSA'))).toBe(false);
  });
  it('falls back to the base ICAO of its FIRs when a station has no rings', () => {
    const bare = {callsign: 'TSX_S_CTR', kind: 'ctr' as const, frequency: '130.000', firs: ['XTST-S']};
    expect(coversAirport(bare, {lat: 50, lon: 50, fir: 'XTST'})).toBe(true);
    expect(coversAirport(bare, {lat: 50, lon: 50, fir: 'XQQQ'})).toBe(false);
  });
  it('never counts an airport facility', () => {
    expect(coversAirport({callsign: 'TSA_TWR', kind: 'twr', frequency: '118.000'}, at('XTSA'))).toBe(false);
  });
});
