import {describe, expect, it} from 'vitest';
import {Catalog, rankAirports} from './catalog.ts';

const airports = [
  {F5_6: 'KJFK', ARPT_NAME: 'JOHN F KENNEDY INTL', CITY: 'NEW YORK', ST_PR: 'NY'},
  {F5_6: 'KJFX', ARPT_NAME: 'SOMEWHERE', CITY: 'ELSEWHERE', ST_PR: 'TX'},
  {F5_6: 'EGLL', ARPT_NAME: 'HEATHROW', CITY: 'LONDON', ST_PR: ''},
  {F5_6: 'XKJF', ARPT_NAME: 'KJF MEMORIAL', CITY: 'TOWN', ST_PR: ''},
];
const ctypes = [
  {CHART_TYPE: 'AP', CATEGORY: 'AIRPORT', TYPE: 'AIRPORT DIAGRAM'},
  {CHART_TYPE: '01', CATEGORY: 'APPROACH', TYPE: 'ILS'},
];
const chart = (over: Record<string, string>) => ({
  F5_6: 'KJFK',
  FILENAM_BA: 'X',
  CHART_TYPE: '01',
  INDEX_NO: '11-1',
  PROC_ID: 'ILS RWY 4L',
  DATE_EFF: '20261106',
  TRIM_SIZE: 'STD',
  GEOREF: 'N',
  ...over,
});
const charts = [
  chart({FILENAM_BA: 'b.tcl', INDEX_NO: '10-10'}),
  chart({FILENAM_BA: 'A', CHART_TYPE: 'AP', INDEX_NO: '10-9', GEOREF: 'Y'}),
  chart({FILENAM_BA: 'C', INDEX_NO: '10-9A'}),
  chart({FILENAM_BA: 'D', CHART_TYPE: 'ZZ', INDEX_NO: '60-1'}),
  chart({FILENAM_BA: 'E', INDEX_NO: '11-2'}),
  chart({FILENAM_BA: 'F', INDEX_NO: '10-9', F5_6: 'EGLL'}),
];
const available = new Set(['A', 'B', 'C', 'D', 'F']);

const catalog = () => Catalog.build(airports, charts, ctypes, available);

describe('Catalog.searchAirports', () => {
  it('ranks exact ICAO first, then ICAO prefix, then name/city contains', () => {
    expect(catalog().searchAirports('kjf').map((a) => a.icao)).toEqual(['KJFK', 'KJFX', 'XKJF']);
    expect(catalog().searchAirports('KJFK').map((a) => a.icao)[0]).toBe('KJFK');
  });

  it('matches name and city case-insensitively', () => {
    expect(catalog().searchAirports('london').map((a) => a.icao)).toEqual(['EGLL']);
    expect(catalog().searchAirports('heath').map((a) => a.icao)).toEqual(['EGLL']);
  });

  it('is limited to 50 results by default', () => {
    const many = Array.from({length: 80}, (_, i) => ({F5_6: `K${String(i).padStart(3, '0')}`, ARPT_NAME: 'X', CITY: 'Y', ST_PR: ''}));
    expect(Catalog.build(many, [], ctypes, new Set()).searchAirports('k')).toHaveLength(50);
  });

  it('returns nothing for an empty query', () => {
    expect(catalog().searchAirports('  ')).toEqual([]);
  });

  it('maps airport fields', () => {
    expect(catalog().searchAirports('KJFK')[0]).toEqual({icao: 'KJFK', name: 'JOHN F KENNEDY INTL', city: 'NEW YORK', region: 'NY'});
  });
});

describe('Catalog.chartsFor', () => {
  it('groups by ctypes CATEGORY, with charts sorted by indexNo numerically', () => {
    const groups = catalog().chartsFor('kjfk');
    expect(groups.map((g) => g.category)).toEqual(['AIRPORT', 'APPROACH', 'Other']);
    expect(groups[1]!.charts.map((c) => c.indexNo)).toEqual(['10-9A', '10-10', '11-2']);
  });

  it('puts unknown chart types in group "Other"', () => {
    expect(catalog().chartsFor('KJFK').at(-1)!.charts.map((c) => c.fileName)).toEqual(['D']);
  });

  it('marks charts missing from Charts.bin as unavailable', () => {
    const approach = catalog().chartsFor('KJFK')[1]!.charts;
    expect(approach.find((c) => c.fileName === 'E')!.available).toBe(false);
    expect(approach.find((c) => c.fileName === 'B')!.available).toBe(true);
  });

  it('maps chart fields, normalising the file name', () => {
    const [airport] = catalog().chartsFor('KJFK');
    expect(airport!.charts[0]).toEqual({
      icao: 'KJFK',
      fileName: 'A',
      chartType: 'AP',
      indexNo: '10-9',
      procId: 'ILS RWY 4L',
      dateEff: '20261106',
      trimSize: 'STD',
      georef: true,
      available: true,
      source: 'terminal',
    });
  });

  it('returns no groups for an unknown airport', () => {
    expect(catalog().chartsFor('ZZZZ')).toEqual([]);
  });
});

describe('Catalog.chartType', () => {
  it('looks up category and type by code', () => {
    expect(catalog().chartType('01')).toEqual({category: 'APPROACH', type: 'ILS'});
    expect(catalog().chartType('QQ')).toBeUndefined();
  });
});

describe('VFR charts', () => {
  const vfrAirports = [
    {F5_6: 'KJFK', ARPT_NAM_N: 'KENNEDY VFR NAME', CITY_NAM_N: 'NEW YORK', ST_PR: 'NY'},
    {F5_6: 'BKPR', ARPT_NAM_N: 'ADEM JASHARI', CITY_NAM_N: 'PRISTINA', ST_PR: ''},
  ];
  const vfrCharts = [
    chart({F5_6: 'BKPR', FILENAM_BA: 'BKPR191', CHART_TYPE: '6J', INDEX_NO: '19-1', PROC_ID: 'VFR APPROACH CHART'}),
    chart({F5_6: 'KJFK', FILENAM_BA: 'KJFK191', CHART_TYPE: '6P', INDEX_NO: '19-1', PROC_ID: 'VFR AERODROME CHART'}),
    chart({F5_6: 'BKPR', FILENAM_BA: 'BKPR199', CHART_TYPE: '6Q', INDEX_NO: '19-9', PROC_ID: 'NOT IN THE BIN'}),
  ];
  const withVfr = () => Catalog.build(airports, charts, ctypes, available, {airports: vfrAirports, charts: vfrCharts, available: new Set(['BKPR191', 'KJFK191'])});

  it('airports that only have VFR charts can be found, by code, name or city', () => {
    expect(withVfr().searchAirports('BKPR').map((a) => a.icao)).toEqual(['BKPR']);
    expect(withVfr().searchAirports('pristina')).toEqual([{icao: 'BKPR', name: 'ADEM JASHARI', city: 'PRISTINA', region: ''}]);
  });

  it('an airport in both lists appears once, with its terminal-chart name', () => {
    expect(withVfr().searchAirports('KJFK').filter((a) => a.icao === 'KJFK')).toEqual([{icao: 'KJFK', name: 'JOHN F KENNEDY INTL', city: 'NEW YORK', region: 'NY'}]);
  });

  it('VFR charts are listed in their own VFR group, after the terminal charts, and say where they come from', () => {
    const groups = withVfr().chartsFor('KJFK');
    expect(groups.at(-1)?.category).toBe('VFR');
    expect(groups.at(-1)?.charts.map((c) => [c.fileName, c.source, c.available])).toEqual([['KJFK191', 'vfr', true]]);
    expect(groups.slice(0, -1).flatMap((g) => g.charts).every((c) => c.source === 'terminal')).toBe(true);
    expect(withVfr().chartsFor('BKPR')).toEqual([
      expect.objectContaining({category: 'VFR', charts: [expect.objectContaining({fileName: 'BKPR191', available: true}), expect.objectContaining({fileName: 'BKPR199', available: false})]}),
    ]);
  });

  it('without VFR data nothing changes', () => {
    expect(catalog().searchAirports('BKPR')).toEqual([]);
    expect(catalog().chartsFor('KJFK').some((g) => g.category === 'VFR')).toBe(false);
  });
});

describe('rankAirports', () => {
  const list = [
    {icao: 'KJFK', name: 'JOHN F KENNEDY INTL', city: 'NEW YORK', region: 'NY', iata: 'JFK'},
    {icao: 'EGLL', name: 'HEATHROW', city: 'LONDON', region: '', iata: 'LHR'},
    {icao: 'LHRX', name: 'SOMEWHERE', city: 'ELSEWHERE', region: ''},
    {icao: 'XLHR', name: 'LHR MEMORIAL', city: 'TOWN', region: ''},
  ];

  it('ranks exact ICAO, then exact IATA, then ICAO prefix, then name or city', () => {
    expect(rankAirports(list, 'lhr').map((a) => a.icao)).toEqual(['EGLL', 'LHRX', 'XLHR']);
    expect(rankAirports(list, 'JFK').map((a) => a.icao)).toEqual(['KJFK']);
    expect(rankAirports(list, 'new york').map((a) => a.icao)).toEqual(['KJFK']);
  });

  it('an empty query finds nothing, and the limit applies', () => {
    expect(rankAirports(list, ' ')).toEqual([]);
    expect(rankAirports(list, 'l', 1)).toHaveLength(1);
  });
});
