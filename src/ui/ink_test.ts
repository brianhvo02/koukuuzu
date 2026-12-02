import {describe, expect, it} from 'vitest';
import {eraseAt, extendStroke, parseInk, strokeNear, type Stroke} from './ink.ts';

const stroke = (points: number[], over: Partial<Stroke> = {}): Stroke => ({tool: 'pen', color: 'ink', width: 2, points, ...over});

describe('ink', () => {
  it('adds points as the pen moves, skipping those closer than the gap', () => {
    const s = stroke([]);
    expect(extendStroke(s, 0, 0, 1)).toBe(true);
    expect(extendStroke(s, 0.4, 0.3, 1)).toBe(false);
    expect(extendStroke(s, 3.04, 4.06, 1)).toBe(true);
    // Kept to a tenth of a chart unit.
    expect(s.points).toEqual([0, 0, 3, 4.1]);
  });

  it('knows when the eraser is on a stroke: along a segment, at a dot, counting its width', () => {
    const line = stroke([0, 0, 100, 0], {width: 4});
    expect(strokeNear(line, 50, 5, 4)).toBe(true);
    expect(strokeNear(line, 50, 7, 4)).toBe(false);
    // Past the end, distance is to the end point.
    expect(strokeNear(line, 110, 0, 4)).toBe(false);
    expect(strokeNear(stroke([10, 10]), 12, 10, 2)).toBe(true);
  });

  it('erases whole strokes it touches, and hands back the same list when it touches none', () => {
    const a = stroke([0, 0, 10, 0]);
    const b = stroke([0, 50, 10, 50]);
    const strokes = [a, b];
    expect(eraseAt(strokes, 5, 1, 2)).toEqual([b]);
    expect(eraseAt(strokes, 5, 25, 2)).toBe(strokes);
  });

  it('reads what was stored, dropping anything malformed, and never throws', () => {
    const good = stroke([1, 2, 3, 4]);
    const raw = JSON.stringify({'terminal:A': [good, {tool: 'spray'}, {...good, points: [1, 2, 3]}, {...good, color: 'pink'}], 'terminal:B': [{}], x: 5});
    expect(parseInk(raw)).toEqual({'terminal:A': [good]});
    for (const junk of [null, '', 'nope', '[]', '7']) expect(parseInk(junk)).toEqual({});
  });
});
