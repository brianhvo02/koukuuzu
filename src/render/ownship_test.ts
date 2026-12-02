import {describe, expect, it} from 'vitest';
import {fakeContext} from './canvas_test.ts';
import {drawOwnship, drawTrail} from './ownship.ts';

describe('drawOwnship', () => {
  it('rotates to the heading about the translated point', () => {
    const {ctx, calls} = fakeContext();
    drawOwnship(ctx, 120, 80, 90, 2);
    const names = calls.map(([k]) => k);
    expect(names.indexOf('save')).toBeLessThan(names.indexOf('translate'));
    expect(names.indexOf('translate')).toBeLessThan(names.indexOf('rotate'));
    expect(names[names.length - 1]).toBe('restore');
    expect(calls.find(([k]) => k === 'translate')).toEqual(['translate', 120, 80]);
    const rotate = calls.find(([k]) => k === 'rotate');
    expect(rotate?.[1]).toBeCloseTo(Math.PI / 2);
    expect(names).toContain('fill');
  });

  it('heading 0 is upright', () => {
    const {ctx, calls} = fakeContext();
    drawOwnship(ctx, 0, 0, 0, 1);
    expect(calls.find(([k]) => k === 'rotate')?.[1]).toBeCloseTo(0);
  });

  it('draws a fixed-size symbol, scaled by dpr only', () => {
    const extent = (dpr: number) => {
      const {ctx, calls} = fakeContext();
      drawOwnship(ctx, 500, 500, 45, dpr);
      const pts = calls.filter(([k]) => k === 'moveTo' || k === 'lineTo').map(([, x, y]) => [x as number, y as number]);
      return Math.max(...pts.flat().map(Math.abs));
    };
    expect(extent(2)).toBeCloseTo(extent(1) * 2);
    expect(extent(1)).toBeLessThan(50);
  });
});

describe('drawTrail', () => {
  const pts = [{x: 0, y: 0}, {x: 10, y: 0}, {x: 20, y: 5}, {x: 30, y: 5}];

  it('draws nothing with fewer than two points', () => {
    for (const p of [[], [{x: 1, y: 1}]]) {
      const {ctx, calls} = fakeContext();
      drawTrail(ctx, p, 2);
      expect(calls.filter(([k]) => k === 'stroke')).toHaveLength(0);
    }
  });

  it('strokes one segment per pair with alpha ramping faint to strong', () => {
    const {ctx, calls} = fakeContext();
    drawTrail(ctx, pts, 2);
    expect(calls.filter(([k]) => k === 'stroke')).toHaveLength(3);
    const alphas = calls.filter(([k]) => k === 'set:globalAlpha').map(([, v]) => v as number);
    expect(alphas.length).toBe(3);
    expect(alphas[0]).toBeGreaterThan(0);
    for (let i = 1; i < alphas.length; i++) expect(alphas[i]).toBeGreaterThan(alphas[i - 1]);
    expect(alphas[alphas.length - 1]).toBeLessThanOrEqual(1);
    expect(calls.some(([k, v]) => k === 'set:strokeStyle' && v === '#0a84ff')).toBe(true);
  });
});
