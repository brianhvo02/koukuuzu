import {describe, expect, it} from 'vitest';
import type {NearAirport} from '../sim/nearest.ts';
import type {OwnshipSample} from '../sim/xplane.ts';
import {AUTO_SELECT_DEBOUNCE_MS, AUTO_SELECT_NM, shouldAutoSelect} from './sim-autoselect.ts';

const near = (icao: string, distNm: number): NearAirport => ({icao, lat: 37.6, lon: -122.4, distNm});
const sample = (over: Partial<OwnshipSample> = {}): OwnshipSample => ({lat: 37.6, lon: -122.4, headingDeg: 90, groundspeedKt: 5, onGround: true, at: 0, ...over});

describe('shouldAutoSelect', () => {
  it('is null when airborne (not on the ground), however near an airport is', () => {
    expect(shouldAutoSelect(null, near('KSFO', 0.5), sample({onGround: false, groundspeedKt: 180}), 10_000)).toBeNull();
  });

  it('is null when there is no airport within range', () => {
    expect(shouldAutoSelect(null, null, sample(), 10_000)).toBeNull();
  });

  it('is null when the nearest airport is beyond the auto-select range', () => {
    expect(shouldAutoSelect(null, near('KSFO', AUTO_SELECT_NM + 1), sample(), 10_000)).toBeNull();
  });

  it('is null when the nearest airport is the one already auto-selected', () => {
    expect(shouldAutoSelect({icao: 'KSFO', at: 0}, near('KSFO', 0.5), sample(), 10_000)).toBeNull();
  });

  it('returns the ICAO on the ground near a new airport once the debounce has passed', () => {
    expect(shouldAutoSelect({icao: 'KOAK', at: 0}, near('KSFO', 0.5), sample(), AUTO_SELECT_DEBOUNCE_MS + 1)).toBe('KSFO');
  });

  it('returns the ICAO on first contact (no previous selection), with no debounce to wait out', () => {
    expect(shouldAutoSelect(null, near('KSFO', 0.5), sample(), 0)).toBe('KSFO');
  });

  it('is null when a different airport is nearest but still within the debounce of the last selection', () => {
    expect(shouldAutoSelect({icao: 'KOAK', at: 0}, near('KSFO', 0.5), sample(), AUTO_SELECT_DEBOUNCE_MS - 1)).toBeNull();
  });
});
