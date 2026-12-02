import {describe, expect, it} from 'vitest';
import {drawBarb} from './barb.ts';

type Pt = {x: number; y: number};
type Rec = {arcs: number; fills: number; strokes: Pt[][]; fillPaths: Pt[][]};

/** Recording fake ctx. Each beginPath starts a path; strokes/fills snapshot its points. */
function fake(): {ctx: CanvasRenderingContext2D; rec: Rec} {
  const rec: Rec = {arcs: 0, fills: 0, strokes: [], fillPaths: []};
  let cur: Pt[] = [];
  const ctx = {
    save() {}, restore() {}, closePath() {},
    beginPath() { cur = []; },
    moveTo(x: number, y: number) { cur.push({x, y}); },
    lineTo(x: number, y: number) { cur.push({x, y}); },
    arc(x: number, y: number) { rec.arcs++; cur.push({x, y}); },
    stroke() { rec.strokes.push(cur.slice()); },
    fill() { rec.fills++; rec.fillPaths.push(cur.slice()); },
  } as unknown as CanvasRenderingContext2D;
  return {ctx, rec};
}

const len = (p: Pt[]) => Math.hypot(p[1].x - p[0].x, p[1].y - p[0].y);

/**
 * Glyph -> count mapping: shaft = the longest stroked segment; full barb = a 2-point stroke of ~0.4*shaft;
 * half barb = a 2-point stroke of ~0.2*shaft; pennant = a filled path (fill call).
 */
function counts(speed: number, dir = 0) {
  const {ctx, rec} = fake();
  drawBarb(ctx, 100, 100, dir, speed, 1, '#0f766e');
  const segs = rec.strokes.filter((s) => s.length === 2);
  const shaftLen = Math.max(0, ...segs.map(len));
  const feathers = segs.filter((s) => len(s) < shaftLen - 1e-6);
  const full = feathers.filter((s) => len(s) > shaftLen * 0.3).length;
  const half = feathers.length - full;
  return {rec, segs, shaftLen, full, half, pennants: rec.fills};
}

describe('drawBarb', () => {
  it('draws a calm circle and nothing else below the floor', () => {
    const c = counts(0);
    expect(c.rec.arcs).toBe(1);
    expect(c.segs.length).toBe(0);
    expect(c.pennants).toBe(0);
  });
  it('5 kt = one half barb', () => {
    const c = counts(5);
    expect([c.pennants, c.full, c.half]).toEqual([0, 0, 1]);
  });
  it('rounds to nearest 5 kt (27 -> 25)', () => {
    const c = counts(27);
    expect([c.pennants, c.full, c.half]).toEqual([0, 2, 1]);
  });
  it('25 kt = two full + one half', () => {
    const c = counts(25);
    expect([c.pennants, c.full, c.half]).toEqual([0, 2, 1]);
  });
  it('50 kt = one pennant', () => {
    const c = counts(50);
    expect([c.pennants, c.full, c.half]).toEqual([1, 0, 0]);
  });
  it('75 kt = pennant + two full + one half', () => {
    const c = counts(75);
    expect([c.pennants, c.full, c.half]).toEqual([1, 2, 1]);
  });
  it('shaft points toward the FROM direction', () => {
    const shaftEnd = (dir: number) => {
      const c = counts(25, dir);
      const s = c.segs.find((p) => Math.abs(len(p) - c.shaftLen) < 1e-6)!;
      return {dx: s[1].x - 100, dy: s[1].y - 100};
    };
    const n = shaftEnd(0);   // from north: up (screen y decreases)
    expect(n.dx).toBeCloseTo(0); expect(n.dy).toBeLessThan(0);
    const e = shaftEnd(90);  // from east: right
    expect(e.dx).toBeGreaterThan(0); expect(e.dy).toBeCloseTo(0);
    const s = shaftEnd(180); // from south: down
    expect(s.dy).toBeGreaterThan(0);
    const w = shaftEnd(270); // from west: left
    expect(w.dx).toBeLessThan(0);
  });
});
