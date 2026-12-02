import {describe, expect, it} from 'vitest';
import {ageText, parseAirportWx, runwayWind, runwayWinds, tafLines} from './airport-wx.ts';

const KSFO = [
  {
    icaoId: 'KSFO',
    obsTime: 1794992160,
    wdir: 130,
    wspd: 13,
    fltCat: 'VFR',
    rawOb: 'METAR KSFO 180856Z 13013KT 10SM FEW035 BKN050 12/08 A3001',
    rawTaf: 'TAF KSFO 180527Z 1806/1912 19010KT P6SM SCT250 FM180900 17025G35KT P6SM BKN050 OVC100 TEMPO 1810/1812 4SM RA PROB30 TEMPO 1812/1814 2SM BECMG 1816/1818 18016KT',
  },
];

describe('parseAirportWx', () => {
  it("reads NOAA's row: the raw reports, when observed, the category and the wind", () => {
    expect(parseAirportWx(KSFO)).toEqual({
      metar: KSFO[0]!.rawOb,
      observedMs: 1794992160000,
      taf: KSFO[0]!.rawTaf,
      category: 'VFR',
      wind: {dirDeg: 130, speedKt: 13},
    });
  });

  it('keeps a gust and a variable direction', () => {
    expect(parseAirportWx([{rawOb: 'X', obsTime: 1, wdir: 'VRB', wspd: 4, wgst: 15}])?.wind).toEqual({dirDeg: 'VRB', speedKt: 4, gustKt: 15});
  });

  it('is null for no report, and never throws on junk', () => {
    for (const junk of [[], null, undefined, 'x', {}, [{}], [{rawOb: 'M'}], [{obsTime: 1}], [null]]) expect(parseAirportWx(junk)).toBeNull();
  });

  it('leaves out what NOAA leaves out', () => {
    expect(parseAirportWx([{rawOb: 'METAR XXXX', obsTime: 10}])).toEqual({metar: 'METAR XXXX', observedMs: 10000});
  });

  it('reads the altimeter setting in hPa, and leaves out an implausible one', () => {
    expect(parseAirportWx([{rawOb: 'X', obsTime: 1, altim: 1013.2}])?.qnhHpa).toBe(1013.2);
    expect(parseAirportWx([{rawOb: 'X', obsTime: 1, altim: 29.92}])?.qnhHpa).toBeUndefined();
    expect(parseAirportWx([{rawOb: 'X', obsTime: 1, altim: '1013'}])?.qnhHpa).toBeUndefined();
  });
});

describe('tafLines', () => {
  it('puts each change group on its own line, keeping PROB with its TEMPO', () => {
    expect(tafLines(KSFO[0]!.rawTaf)).toEqual([
      'TAF KSFO 180527Z 1806/1912 19010KT P6SM SCT250',
      'FM180900 17025G35KT P6SM BKN050 OVC100',
      'TEMPO 1810/1812 4SM RA',
      'PROB30 TEMPO 1812/1814 2SM',
      'BECMG 1816/1818 18016KT',
    ]);
  });
});

describe('runway wind', () => {
  it('a wind straight down the runway is all headwind', () => {
    const w = runwayWind('28', 280, 280, 20);
    expect(w.headKt).toBeCloseTo(20);
    expect(w.crossKt).toBeCloseTo(0);
    expect(w.from).toBe('none');
  });

  it('a wind from behind is a tailwind (negative)', () => {
    expect(runwayWind('10', 100, 280, 20).headKt).toBeCloseTo(-20);
  });

  it('a wind 90° off is all crosswind, from the side it comes from', () => {
    const right = runwayWind('36', 360, 90, 15);
    expect(right.headKt).toBeCloseTo(0);
    expect(right.crossKt).toBeCloseTo(15);
    expect(right.from).toBe('right');
    expect(runwayWind('36', 360, 270, 15).from).toBe('left');
  });

  it('splits a quartering wind (30° off: 87% head, 50% cross) and wraps through north', () => {
    const w = runwayWind('01', 10, 340, 20);
    expect(w.headKt).toBeCloseTo(17.32, 1);
    expect(w.crossKt).toBeCloseTo(10, 1);
    expect(w.from).toBe('left');
  });

  it('lists every end, best headwind first; nothing for a variable or calm wind', () => {
    const ends = [
      {ident: '10', trueBearing: 100},
      {ident: '28', trueBearing: 280},
    ];
    expect(runwayWinds(ends, {dirDeg: 270, speedKt: 10}).map((r) => r.ident)).toEqual(['28', '10']);
    expect(runwayWinds(ends, {dirDeg: 'VRB', speedKt: 3})).toEqual([]);
    expect(runwayWinds(ends, {dirDeg: 0, speedKt: 0})).toEqual([]);
    expect(runwayWinds(ends, undefined)).toEqual([]);
  });
});

describe('ageText', () => {
  it('says how old an observation is', () => {
    expect(ageText(0, 14 * 60000)).toBe('14 min ago');
    expect(ageText(0, 125 * 60000)).toBe('2 h 5 min ago');
    expect(ageText(1000, 0)).toBe('0 min ago');
  });
});
