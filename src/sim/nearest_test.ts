import {describe, expect, it} from 'vitest';
import {distanceNm, nearestOf} from './nearest.ts';

const KSFO = {icao: 'KSFO', lat: 37.6188, lon: -122.375};
const KOAK = {icao: 'KOAK', lat: 37.7213, lon: -122.2208};
const KSJC = {icao: 'KSJC', lat: 37.3626, lon: -121.9291};

describe('nearestOf', () => {
  it('returns the nearest airport within maxNm, with its distance in NM', () => {
    const r = nearestOf([KSFO, KSJC], {lat: 37.65, lon: -122.4}, 10);
    expect(r?.icao).toBe('KSFO');
    expect(r?.distNm).toBeGreaterThan(1.5);
    expect(r?.distNm).toBeLessThan(2.5);
  });

  it('is null when every airport is beyond maxNm', () => {
    expect(nearestOf([KSJC], {lat: 37.65, lon: -122.4}, 10)).toBeNull();
    expect(nearestOf([], {lat: 0, lon: 0}, 10)).toBeNull();
  });

  it('prefers the closer of two nearby airports', () => {
    expect(nearestOf([KOAK, KSFO], {lat: 37.62, lon: -122.36}, 30)?.icao).toBe('KSFO');
    expect(nearestOf([KSFO, KOAK], {lat: 37.72, lon: -122.23}, 30)?.icao).toBe('KOAK');
  });

  it('a point exactly at an airport gives that airport at about zero distance', () => {
    const r = nearestOf([KSFO, KOAK], {lat: KOAK.lat, lon: KOAK.lon}, 10);
    expect(r?.icao).toBe('KOAK');
    expect(r?.distNm).toBeCloseTo(0, 5);
  });

  it('measures east-west distance shrunk by cos(latitude)', () => {
    const r = nearestOf([{icao: 'A', lat: 60, lon: 1}], {lat: 60, lon: 0}, 100);
    expect(r?.distNm).toBeCloseTo(30, 1);
  });
});

describe('distanceNm over long ranges', () => {
  const JFK = {lat: 40.6413, lon: -73.7781};
  const LHR = {lat: 51.47, lon: -0.4543};
  it('is the great-circle distance across an ocean, not a flat-map one', () => {
    // New York to London is about 2,990 NM; a flat-map shortcut reads about 3,120.
    const nm = distanceNm(JFK, LHR);
    expect(nm).toBeGreaterThan(2980);
    expect(nm).toBeLessThan(3000);
    expect(distanceNm(LHR, JFK)).toBeCloseTo(nm, 6);
  });
  it('takes the short way across the antimeridian', () => {
    expect(distanceNm({lat: 0, lon: 179.5}, {lat: 0, lon: -179.5})).toBeCloseTo(60.04, 1);
  });
  it('is a quarter of the way round the world from the equator to the pole', () => {
    expect(distanceNm({lat: 0, lon: 10}, {lat: 90, lon: -120})).toBeCloseTo((Math.PI / 2) * 3440.065, 3);
  });
  it('is zero for the same point', () => {
    expect(distanceNm(JFK, JFK)).toBe(0);
  });
});
