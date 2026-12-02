import {describe, expect, it} from 'vitest';
import {hazardLimits, hazardsNow, parseHazards, unwrapRing} from './hazards.ts';

// Synthetic features in the shape of aviationweather.gov's GeoJSON (field names only; made-up values and text).
const square = {type: 'Polygon', coordinates: [[[-122.4, 37.4], [-122.4, 37.6], [-122.1, 37.6], [-122.1, 37.4], [-122.4, 37.4]]]};
const T0 = Date.parse('2030-01-01T12:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const H = 3600_000;
const fc = (...features: unknown[]) => ({type: 'FeatureCollection', features});
const feature = (properties: Record<string, unknown>, geometry: unknown = square) => ({type: 'Feature', properties, geometry});

describe('hazardLimits', () => {
  it('writes feet below 18,000 ft in hundreds, flight levels from there, and SFC or UNL when a limit is missing', () => {
    expect(hazardLimits(null, 45000)).toBe('SFC–FL450');
    expect(hazardLimits(8000, 18000)).toBe('080–FL180');
    expect(hazardLimits(3000, null)).toBe('030–UNL');
    expect(hazardLimits(35000, 45000)).toBe('FL350–FL450');
  });
});

describe('parseHazards', () => {
  it('reads a US SIGMET with its limits, validity and text', () => {
    const [h] = parseHazards('sigmet', fc(feature({airSigmetType: 'SIGMET', hazard: 'TURB', altitudeLow1: 35000, altitudeHi2: 45000, validTimeFrom: iso(T0), validTimeTo: iso(T0 + 4 * H), rawAirSigmet: 'TEST SIGMET TEXT'})));
    expect(h).toMatchObject({source: 'sigmet', kind: 'sigmet', label: 'SIGMET TURB FL350–FL450', text: 'TEST SIGMET TEXT', lowFt: 35000, highFt: 45000, validFrom: T0, validTo: T0 + 4 * H});
    expect(h!.rings).toEqual([[{lat: 37.4, lon: -122.4}, {lat: 37.6, lon: -122.4}, {lat: 37.6, lon: -122.1}, {lat: 37.4, lon: -122.1}]]);
  });
  it('tells a convective SIGMET apart', () => {
    const [h] = parseHazards('sigmet', fc(feature({airSigmetType: 'SIGMET', hazard: 'CONVECTIVE', validTimeFrom: iso(T0), validTimeTo: iso(T0 + 2 * H), rawAirSigmet: 'X'})));
    expect(h).toMatchObject({kind: 'convective', label: 'CONVECTIVE SIGMET SFC–UNL'});
  });
  it('reads an international SIGMET with its top and base', () => {
    const [h] = parseHazards('isigmet', fc(feature({hazard: 'TS', base: 3000, top: 45000, validTimeFrom: iso(T0), validTimeTo: iso(T0 + 4 * H), rawSigmet: 'TEST INTL'})));
    expect(h).toMatchObject({source: 'isigmet', kind: 'sigmet', label: 'SIGMET TS 030–FL450', text: 'TEST INTL'});
  });
  it('reads G-AIRMETs: limits in hundreds of feet or SFC, a kind by hazard, valid for three hours from their snapshot', () => {
    const list = parseHazards('gairmet', fc(
      feature({hazard: 'ICE', base: '080', top: '180', validTime: iso(T0), forecast: 0}),
      feature({hazard: 'TURB-HI', base: '200', top: '350', validTime: iso(T0), forecast: 0}),
      feature({hazard: 'IFR', validTime: iso(T0), forecast: 0, dueTo: 'TEST VIS'}),
      feature({hazard: 'MT_OBSC', validTime: iso(T0), forecast: 0}),
      feature({hazard: 'LLWS', base: 'SFC', top: '020', validTime: iso(T0), forecast: 0}),
    ));
    expect(list.map((h) => [h.kind, h.label])).toEqual([
      ['ice', 'G-AIRMET ICE 080–FL180'],
      ['turb', 'G-AIRMET TURB FL200–FL350'],
      ['ifr', 'G-AIRMET IFR SFC–UNL'],
      ['mtn', 'G-AIRMET MT OBSC SFC–UNL'],
      ['other', 'G-AIRMET LLWS SFC–020'],
    ]);
    expect(list[0]).toMatchObject({validFrom: T0, validTo: T0 + 3 * H});
    expect(list[2]!.text).toContain('TEST VIS');
  });
  it('skips features without an area (a freezing-level line) and never throws on garbage', () => {
    expect(parseHazards('gairmet', fc(feature({hazard: 'FZLVL', validTime: iso(T0)}, {type: 'LineString', coordinates: [[0, 0], [1, 1]]})))).toEqual([]);
    expect(parseHazards('sigmet', null)).toEqual([]);
    expect(parseHazards('sigmet', {})).toEqual([]);
    expect(parseHazards('sigmet', fc(feature({hazard: 'TURB'}, null)))).toEqual([]);
  });
});

describe('hazardsNow', () => {
  it('keeps what is valid now, and of the G-AIRMETs only the latest snapshot at or before now', () => {
    const sig = parseHazards('sigmet', fc(
      feature({airSigmetType: 'SIGMET', hazard: 'TURB', validTimeFrom: iso(T0 - H), validTimeTo: iso(T0 + H), rawAirSigmet: 'now'}),
      feature({airSigmetType: 'SIGMET', hazard: 'TURB', validTimeFrom: iso(T0 - 5 * H), validTimeTo: iso(T0 - H), rawAirSigmet: 'ended'}),
      feature({airSigmetType: 'SIGMET', hazard: 'TURB', validTimeFrom: iso(T0 + H), validTimeTo: iso(T0 + 3 * H), rawAirSigmet: 'later'}),
    ));
    const gair = parseHazards('gairmet', fc(
      feature({hazard: 'ICE', base: '080', top: '180', validTime: iso(T0 - H), forecast: 0}),
      feature({hazard: 'ICE', base: '090', top: '190', validTime: iso(T0 + 2 * H), forecast: 3}),
      feature({hazard: 'ICE', base: '100', top: '200', validTime: iso(T0 + 5 * H), forecast: 6}),
    ));
    const now = hazardsNow([...sig, ...gair], T0);
    expect(now.map((h) => h.text || h.label)).toEqual(['now', 'G-AIRMET ICE 080–FL180']);
  });
});

describe('unwrapRing', () => {
  it('keeps a ring across 180° whole: each longitude within 180° of the one before', () => {
    expect(unwrapRing([{lat: 0, lon: 170}, {lat: 1, lon: 179}, {lat: 1, lon: -179}, {lat: 0, lon: -170}]).map((p) => p.lon)).toEqual([170, 179, 181, 190]);
    expect(unwrapRing([{lat: 0, lon: -10}, {lat: 1, lon: 10}]).map((p) => p.lon)).toEqual([-10, 10]);
  });
});
