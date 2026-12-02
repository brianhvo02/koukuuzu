import {describe, expect, it} from 'vitest';
import {bearingDeg, CAPTURE_NM, eteSeconds, ETE_MIN_GS_KT, formatBearing, formatDistanceNm, formatEte, nextWaypointIndex} from './next-waypoint.ts';

describe('bearingDeg', () => {
  it('due east is ~90', () => expect(bearingDeg({lat: 0, lon: 0}, {lat: 0, lon: 1})).toBeCloseTo(90, 0));
  it('due north is ~0', () => {
    const b = bearingDeg({lat: 0, lon: 0}, {lat: 1, lon: 0});
    expect(Math.min(b, 360 - b)).toBeLessThan(1);
  });
  it('SW target is in (180,270)', () => {
    const b = bearingDeg({lat: 10, lon: 10}, {lat: 9, lon: 9});
    expect(b).toBeGreaterThan(180);
    expect(b).toBeLessThan(270);
  });
  it('crossing the antimeridian stays in [0,360) and heads east', () => {
    const b = bearingDeg({lat: 0, lon: 179.5}, {lat: 0, lon: -179.5});
    expect(b).toBeGreaterThanOrEqual(0);
    expect(b).toBeLessThan(360);
    expect(b).toBeCloseTo(90, 0);
  });
});

describe('nextWaypointIndex', () => {
  const A = {lat: 0, lon: 0};
  const B = {lat: 0, lon: 1};
  const C = {lat: 0, lon: 2};
  const route = [A, B, C];
  it('advances past B when within capture radius', () => {
    const own = {lat: 0, lon: 1 - (CAPTURE_NM * 0.5) / 60};
    expect(nextWaypointIndex(route, own, 1)).toBe(2);
  });
  it('advances from 0 through captured B', () => {
    const own = {lat: 0, lon: 1 - (CAPTURE_NM * 0.5) / 60};
    expect(nextWaypointIndex(route, own, 0)).toBeGreaterThanOrEqual(2);
  });
  it('advances when closer to C than B', () => {
    expect(nextWaypointIndex(route, {lat: 0, lon: 1.8}, 1)).toBe(2);
  });
  it('never regresses (prevIndex 1, ownship back at A)', () => expect(nextWaypointIndex(route, A, 1)).toBe(1));
  it('never regresses on a 4-point route (prevIndex 2, ownship near point 0)', () => {
    const D = {lat: 0, lon: 3};
    expect(nextWaypointIndex([A, B, C, D], {lat: 0, lon: -0.5}, 2)).toBe(2);
  });
  it('clamps an out-of-range prevIndex', () => {
    expect(nextWaypointIndex(route, A, 99)).toBe(2);
    expect(nextWaypointIndex(route, {lat: 0, lon: -5}, -5)).toBe(0);
  });
  it('1-point route returns 0', () => expect(nextWaypointIndex([A], B, 0)).toBe(0));
  it('stays put when far from the next leg point', () => expect(nextWaypointIndex(route, {lat: 0, lon: -0.5}, 0)).toBe(0));
});

describe('eteSeconds', () => {
  it('null at gs 0', () => expect(eteSeconds(10, 0)).toBeNull());
  it('null below floor', () => expect(eteSeconds(10, ETE_MIN_GS_KT - 15)).toBeNull());
  it('null for NaN gs', () => expect(eteSeconds(10, NaN)).toBeNull());
  it('120kt 60nm = 1800s', () => expect(eteSeconds(60, 120)).toBeCloseTo(1800, 0));
});

describe('formatters', () => {
  it('bearing', () => {
    expect(formatBearing(5)).toBe('005');
    expect(formatBearing(360)).toBe('000');
    expect(formatBearing(359.7)).toBe('000');
    expect(formatBearing(273.4)).toBe('273');
  });
  it('distance', () => expect(formatDistanceNm(12.34)).toBe('12.3'));
  it('ete', () => {
    expect(formatEte(432)).toBe('7:12');
    expect(formatEte(5)).toBe('0:05');
    expect(formatEte(null)).toBe('—');
  });
});
