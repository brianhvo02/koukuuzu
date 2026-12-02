import {describe, expect, it} from 'vitest';
import {nightRgb} from './night.ts';

const lum = (c: {r: number; g: number; b: number}) => (Math.max(c.r, c.g, c.b) + Math.min(c.r, c.g, c.b)) / 510;
const hue = (c: {r: number; g: number; b: number}) => {
  const [r, g, b] = [c.r / 255, c.g / 255, c.b / 255];
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return h * 60;
};

describe('nightRgb', () => {
  it('turns the white page into a near-black sheet and black ink into light ink', () => {
    expect(lum(nightRgb({r: 255, g: 255, b: 255}))).toBeLessThan(0.15);
    expect(lum(nightRgb({r: 0, g: 0, b: 0}))).toBeGreaterThan(0.88);
  });

  it('keeps a mid grey between the two, ordered the other way round', () => {
    const light = lum(nightRgb({r: 200, g: 200, b: 200}));
    const dark = lum(nightRgb({r: 60, g: 60, b: 60}));
    expect(dark).toBeGreaterThan(light);
  });

  it('keeps the hue of a colour: blue stays blue, magenta stays magenta, brown stays brown', () => {
    for (const c of [{r: 0, g: 0, b: 255}, {r: 168, g: 16, b: 111}, {r: 122, g: 82, b: 48}, {r: 0, g: 128, b: 0}]) {
      const n = nightRgb(c);
      const delta = Math.abs(hue(n) - hue(c));
      expect(Math.min(delta, 360 - delta)).toBeLessThan(3);
    }
  });

  it('makes a dark colour light and a pale colour dark', () => {
    expect(lum(nightRgb({r: 0, g: 0, b: 128}))).toBeGreaterThan(0.6);
    expect(lum(nightRgb({r: 200, g: 220, b: 255}))).toBeLessThan(0.3);
  });

  it('stays inside 0..255', () => {
    for (const c of [{r: 255, g: 0, b: 0}, {r: 1, g: 2, b: 3}, {r: 254, g: 255, b: 253}, {r: 128, g: 128, b: 129}]) {
      const n = nightRgb(c);
      for (const v of [n.r, n.g, n.b]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(255);
        expect(Number.isInteger(v)).toBe(true);
      }
    }
  });
});
