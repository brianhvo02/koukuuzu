import {describe, expect, it} from 'vitest';
import {j3nRecord} from '../../test/fixtures/build.ts';
import {decodeAirport, decodeLowUseAirport, decodeRunway, runwayPairs} from './airport.ts';

const D = 2 ** 23;

describe('decodeAirport', () => {
  it('reads ident, position, elevation, magnetic variation, codes and its name and city from the strings', () => {
    const record = j3nRecord(120, [
      [0, 'u32', 9058], [16, 'i32', Math.round(40.6398 * D)], [20, 'i32', Math.round(-73.7789 * D)],
      [24, 'ascii', 'KJFK'], [33, 'ascii', 'K6'], [36, 'i16', 13], [38, 'i16', -130],
      [56, 'ascii', 'JFK'], [60, 'ascii', 'NY'], [64, 'ascii', 'USA'], [72, 'u32', 1], [80, 'u32', 2],
    ]);
    expect(decodeAirport(record, ['X', 'JOHN F KENNEDY INTL', 'NEW YORK'])).toEqual({
      key: 9058, ident: 'KJFK', region: 'K6', lat: expect.closeTo(40.6398, 6), lon: expect.closeTo(-73.7789, 6),
      elevationFt: 13, magneticVariation: -13, iata: 'JFK', state: 'NY', country: 'USA', name: 'JOHN F KENNEDY INTL', city: 'NEW YORK',
    });
  });
});

describe('decodeRunway', () => {
  it('reads its airport, ident, threshold, length, width, bearings, elevation and displaced threshold', () => {
    const record = j3nRecord(104, [
      [0, 'u32', 21446], [16, 'i32', Math.round(40.6227 * D)], [20, 'i32', Math.round(-73.7856 * D)], [24, 'ascii', '04L'],
      [56, 'u32', 9058], [64, 'ascii', 'KJFK'], [70, 'u16', 12079], [72, 'u16', 200], [74, 'u16', 437], [76, 'u16', 307], [82, 'u16', 13], [84, 'u16', 460],
    ]);
    expect(decodeRunway(record)).toEqual({
      key: 21446,
      airportKey: 9058, airport: 'KJFK', ident: '04L', lat: expect.closeTo(40.6227, 6), lon: expect.closeTo(-73.7856, 6),
      lengthFt: 12079, widthFt: 200, magneticBearing: 43.7, trueBearing: 30.7, touchdownZoneElevationFt: 13, displacedThresholdFt: 460,
    });
  });
});

describe('runwayPairs', () => {
  const end = (ident: string, lengthFt = 1000, widthFt = 100) => ({key: 0, airportKey: 1, airport: 'X', ident, lat: 0, lon: 0, lengthFt, widthFt, magneticBearing: 0, trueBearing: 0, touchdownZoneElevationFt: 0, displacedThresholdFt: 0});

  it('pairs each end with its reciprocal, L with R and C with C, lower number first', () => {
    const pairs = runwayPairs([end('22R', 12079, 200), end('04L', 12079, 200), end('13L'), end('31R'), end('18C'), end('36C')]);
    expect(pairs.map((p) => [p.idents, p.lengthFt, p.widthFt])).toEqual([['04L/22R', 12079, 200], ['13L/31R', 1000, 100], ['18C/36C', 1000, 100]]);
  });

  it('an end without its reciprocal is listed on its own', () => {
    expect(runwayPairs([end('09'), end('H1')]).map((p) => p.idents)).toEqual(['09', 'H1']);
  });
});

describe('decodeLowUseAirport', () => {
  it('reads ident, position, elevation, state, and name and city from the strings; no variation or IATA', () => {
    const record = j3nRecord(128, [[0, 'u32', 7], [16, 'i32', Math.round(28.362 * D)], [20, 'i32', Math.round(-82.688 * D)], [24, 'ascii', 'FL32'], [36, 'i16', 10], [56, 'ascii', 'FL'], [88, 'u32', 1], [96, 'u32', 0]]);
    expect(decodeLowUseAirport(record, ['NEW PORT RICHEY', 'HCA FLORIDA BAYONET POINT HOSPITAL'])).toEqual({
      key: 7, ident: 'FL32', region: '', lat: expect.closeTo(28.362, 6), lon: expect.closeTo(-82.688, 6), elevationFt: 10, magneticVariation: undefined,
      iata: '', state: 'FL', country: '', name: 'HCA FLORIDA BAYONET POINT HOSPITAL', city: 'NEW PORT RICHEY',
    });
  });

  it('a string number out of range reads as an empty name', () => {
    expect(decodeLowUseAirport(j3nRecord(128, [[24, 'ascii', 'X1'], [88, 'u32', 0xffffffff], [96, 'u32', 0xffffffff]]), []).name).toBe('');
  });
});
