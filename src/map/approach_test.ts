import {describe, expect, it} from 'vitest';
import {along, centreline, feather, featherLabel, FEATHER_NM} from './approach.ts';

const thr = {lat: 40, lon: -74};
const nmBetween = (a: {lat: number; lon: number}, b: {lat: number; lon: number}) => Math.hypot((b.lat - a.lat) * 60, (b.lon - a.lon) * 60 * Math.cos((a.lat * Math.PI) / 180));
const bearing = (a: {lat: number; lon: number}, b: {lat: number; lon: number}) => ((Math.atan2((b.lon - a.lon) * Math.cos((a.lat * Math.PI) / 180), b.lat - a.lat) * 180) / Math.PI + 360) % 360;

describe('approach geometry', () => {
  it('along: 60 NM north is one degree of latitude; east is scaled by the latitude', () => {
    expect(along(thr, 0, 60).lat).toBeCloseTo(41);
    expect(along(thr, 0, 60).lon).toBeCloseTo(-74);
    expect(nmBetween(thr, along(thr, 90, 10))).toBeCloseTo(10);
    expect(bearing(thr, along(thr, 90, 10))).toBeCloseTo(90);
  });

  it('a feather lies where the approach comes from: out along the reciprocal of the course', () => {
    // Flown on 270° (westbound) to the threshold, so the feather reaches out to the east.
    const f = feather(thr, 270);
    expect(f.tip).toEqual(thr);
    expect(bearing(thr, f.notch)).toBeCloseTo(90);
    expect(nmBetween(thr, f.notch)).toBeCloseTo(FEATHER_NM - 1);
    expect(nmBetween(thr, f.left)).toBeCloseTo(FEATHER_NM);
    expect(nmBetween(thr, f.right)).toBeCloseTo(FEATHER_NM);
  });

  it('its left and right are as flown, looking toward the runway', () => {
    // Flying west: left is south, right is north.
    const f = feather(thr, 270);
    expect(f.left.lat).toBeLessThan(thr.lat);
    expect(f.right.lat).toBeGreaterThan(thr.lat);
    // Flying north: left is west, right is east.
    const n = feather(thr, 360);
    expect(n.left.lon).toBeLessThan(thr.lon);
    expect(n.right.lon).toBeGreaterThan(thr.lon);
  });

  it('a centreline runs out from the threshold opposite to the runway bearing', () => {
    const c = centreline(thr, 40);
    expect(c.from).toEqual(thr);
    expect(bearing(thr, c.to)).toBeCloseTo(220);
    expect(nmBetween(thr, c.to)).toBeCloseTo(5);
  });

  it('labels a localizer with ident, frequency and three-digit magnetic course', () => {
    expect(featherLabel({ident: 'ISFO', mhz: 109.55, magneticCourse: 284})).toBe('ISFO 109.55 284°');
    expect(featherLabel({ident: 'ITST', mhz: 109.5, magneticCourse: 99.6})).toBe('ITST 109.5 100°');
    expect(featherLabel({ident: 'INOR', mhz: 110.3, magneticCourse: 359.8})).toBe('INOR 110.3 360°');
  });
});
