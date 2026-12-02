import {describe, expect, it} from 'vitest';
import {declinationNow} from './declination.ts';

describe('declinationNow', () => {
  it('is east in the western US and west in the east', () => {
    expect(declinationNow({lat: 37.5, lon: -122})).toBeGreaterThan(10);
    expect(declinationNow({lat: 40, lon: -75})).toBeLessThan(-8);
  });

  it('answers at the poles, where the model is undefined, by holding latitude short of them', () => {
    expect(Number.isFinite(declinationNow({lat: 90, lon: 0}))).toBe(true);
    expect(Number.isFinite(declinationNow({lat: -90, lon: 0}))).toBe(true);
  });
});
