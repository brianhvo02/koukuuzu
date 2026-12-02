import {describe, expect, it} from 'vitest';
import {asOfText, freshness, glide, levelText, withoutOwn} from './traffic.ts';
import {distanceNm} from '../sim/nearest.ts';
import type {OnlineAircraft} from './model.ts';

const ac = (o: Partial<OnlineAircraft> = {}): OnlineAircraft => ({callsign: 'TST1', lat: 0, lon: 0, altitudeFt: 5000, groundspeedKt: 360, headingDeg: 90, ...o});

describe('glide', () => {
  it('moves along the heading at groundspeed', () => {
    const g = glide(ac(), 10_000);
    expect(g.lon).toBeCloseTo(1 / 60, 4);
    expect(g.lat).toBeCloseTo(0, 6);
  });
  it('never glides past 30 s', () => {
    expect(glide(ac(), 120_000)).toEqual(glide(ac(), 30_000));
  });
  it('leaves the aircraft unchanged for negative elapsed', () => {
    expect(glide(ac(), -5000)).toEqual(ac());
  });
  it('leaves the aircraft unchanged when elapsed is not a number', () => {
    expect(glide(ac(), NaN)).toEqual(ac());
    expect(glide(ac(), Infinity)).toEqual(ac());
  });
  it('wraps longitude across the antimeridian', () => {
    const g = glide(ac({lon: 179.999, groundspeedKt: 3600}), 30_000);
    expect(g.lon).toBeGreaterThanOrEqual(-180);
    expect(g.lon).toBeLessThan(180);
    expect(g.lon).toBeLessThan(-179);
  });
});

describe('withoutOwn', () => {
  const own = {lat: 0, lon: 0, altitudeFt: 5000};
  const eastNm = (nm: number): number => nm / 60;
  it('drops only the nearest qualifying aircraft', () => {
    const a = ac({callsign: 'A', lon: eastNm(0.5), altitudeFt: 5200});
    const b = ac({callsign: 'B', lon: eastNm(0.8), altitudeFt: 5100});
    expect(withoutOwn([b, a], own).map(x => x.callsign)).toEqual(['B']);
  });
  it('keeps one more than 300 ft away', () => {
    const a = ac({lon: eastNm(0.5), altitudeFt: 5400});
    expect(withoutOwn([a], own)).toEqual([a]);
  });
  it('keeps one beyond 1 NM', () => {
    const a = ac({lon: eastNm(1.5)});
    expect(withoutOwn([a], own)).toEqual([a]);
  });
  it('drops one at exactly 300 ft and exactly 1 NM (both edges are inclusive)', () => {
    const lat = (1 / 3440.065) * 180 / Math.PI;
    expect(distanceNm(own, {lat, lon: 0})).toBe(1);
    const a = ac({callsign: 'EDGE', lat, altitudeFt: 5300});
    const b = ac({callsign: 'FAR', lat: 5});
    expect(withoutOwn([a, b], own).map(x => x.callsign)).toEqual(['FAR']);
    expect(withoutOwn([ac({callsign: 'LOW', lon: eastNm(0.5), altitudeFt: 4700})], own)).toEqual([]);
  });
  it('returns the list unchanged without an own aircraft', () => {
    const l = [ac()];
    expect(withoutOwn(l)).toEqual(l);
  });
});

describe('freshness', () => {
  const t = 1_000_000;
  it('classifies by age of the last answer', () => {
    expect(freshness(t, t + 119_999)).toBe('fresh');
    expect(freshness(t, t + 120_000)).toBe('stale');
    expect(freshness(t, t + 300_000)).toBe('gone');
    expect(freshness(undefined, t)).toBe('gone');
  });
});

describe('levelText', () => {
  it('formats flight levels and feet', () => {
    expect(levelText(35000)).toBe('FL350');
    expect(levelText(18000)).toBe('FL180');
    expect(levelText(17_950)).toBe('18,000');
    expect(levelText(17_951)).toBe('18,000');
    expect(levelText(4520)).toBe('4,500');
    expect(levelText(6000, 5000)).toBe('FL060');
    expect(levelText(-30)).toBe('0');
  });
});

describe('asOfText', () => {
  it('gives UTC hours and minutes', () => {
    expect(asOfText(Date.parse('2030-01-01T14:05:59Z'))).toBe('as of 14:05Z');
  });
});
