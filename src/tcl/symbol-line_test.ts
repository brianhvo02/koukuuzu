import {describe, expect, it} from 'vitest';
import {flattenArc, placeSymbols, placeSymbolsOnArc, stampMatrix, symbolBase, symbolScale, type Matrix} from './symbol-line.ts';
import type {LineStyle, SymbolPlacement} from './tls.ts';

const placement = (over: Partial<SymbolPlacement> = {}): SymbolPlacement => ({
  period: 40,
  picture: 'SYM',
  angle: 0,
  anchorX: 'left',
  anchorY: 'top',
  place: 'repeat',
  drawLine: false,
  cullAtEnd: false,
  lineWidth: 0,
  ...over,
});
const style = (lead: number, over: Partial<SymbolPlacement> = {}, units = 2): LineStyle => ({name: 'sym', kind: 'symbol', units, lead, round: false, segments: [], symbol: placement(over)});
const at = (points: number[], closed: boolean, s: LineStyle, f: number, height = 0) =>
  placeSymbols(new Float32Array(points), closed, s, f, height).map((p) => [p.x, p.y, p.cos, p.sin]);
const apply = (m: Matrix, x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

describe('placeSymbols', () => {
  it('puts the first symbol a lead from the start and one every period, both scaled', () => {
    expect(at([0, 0, 100, 0], false, style(10), 0.5)).toEqual([
      [5, 0, 1, 0],
      [25, 0, 1, 0],
      [45, 0, 1, 0],
      [65, 0, 1, 0],
      [85, 0, 1, 0],
    ]);
  });

  it('includes a symbol that lands exactly on the end of the segment', () => {
    expect(at([0, 0, 80, 0], false, style(0), 1)).toEqual([
      [0, 0, 1, 0],
      [40, 0, 1, 0],
      [80, 0, 1, 0],
    ]);
  });

  it('carries the spacing round a corner and turns the symbols to each segment', () => {
    // First segment (30 long): 0 and 20; the next symbol is due 40 along, 10 into the second segment.
    expect(at([0, 0, 30, 0, 30, 50], false, style(0, {period: 20}), 1)).toEqual([
      [0, 0, 1, 0],
      [20, 0, 1, 0],
      [30, 10, 0, 1],
      [30, 30, 0, 1],
      [30, 50, 0, 1],
    ]);
  });

  it('starts again with the lead on the segment that closes a polygon', () => {
    const got = at([0, 0, 50, 0, 50, 50], true, style(10, {period: 100}), 1);
    expect(got).toHaveLength(2);
    expect(got[0]).toEqual([10, 0, 1, 0]);
    // 110 along the open part is 10 past its 100 units, so nothing lands on the second segment;
    // the closing diagonal starts over, a lead of 10 from (50, 50).
    expect(got[1]![0]).toBeCloseTo(50 - 10 * Math.SQRT1_2, 5);
    expect(got[1]![1]).toBeCloseTo(50 - 10 * Math.SQRT1_2, 5);
    expect(got[1]![2]).toBeCloseTo(-Math.SQRT1_2, 5);
  });

  it('places an end symbol once, at the end of the last segment', () => {
    expect(at([0, 0, 30, 0, 30, 50], false, style(0, {place: 'end'}), 1)).toEqual([[30, 50, 0, 1]]);
  });

  it('places a start symbol once, at the start of the last segment', () => {
    expect(at([0, 0, 30, 0, 30, 50], false, style(0, {place: 'start'}), 1)).toEqual([[30, 0, 0, 1]]);
  });

  it('places nothing on a line of no length, and never loops on a zero period', () => {
    expect(at([5, 5, 5, 5], false, style(0, {place: 'end'}), 1)).toEqual([]);
    expect(at([0, 0, 100, 0], false, style(0, {period: 0}), 1)).toEqual([]);
  });

  it('on the last segment of a culling style, gives each symbol the band up to the end of the line', () => {
    // Anchored at the top: the band runs from the symbol to the end of the line, one
    // picture height (unscaled) to the right-hand side of the direction of travel.
    const stamps = placeSymbols(new Float32Array([0, 0, 100, 0]), false, style(0, {period: 60, cullAtEnd: true}), 1, 20);
    expect(stamps.map((s) => s.cull)).toEqual([
      {left: 0, top: 0, right: 100, bottom: 20},
      {left: 60, top: 0, right: 100, bottom: 20},
    ]);
    const centred = placeSymbols(new Float32Array([0, 0, 0, 100]), false, style(0, {period: 60, cullAtEnd: true, anchorY: 'center'}), 1, 20);
    expect(centred[1]!.cull).toEqual({left: -10, top: 60, right: 10, bottom: 100});
    const earlier = placeSymbols(new Float32Array([0, 0, 100, 0, 100, 100]), false, style(0, {period: 60, cullAtEnd: true}), 1, 20);
    expect(earlier[0]!.cull).toBeUndefined();
  });
});

describe('placeSymbolsOnArc', () => {
  // A circle of radius 100 about (100, 100); the arc runs anticlockwise on screen from east to north.
  const quarter = {x: 0, y: 0, width: 200, height: 200, startX: 200, startY: 100, endX: 100, endY: 0};
  const box = {left: 0, top: 0, right: 20, bottom: 10};
  const near = (got: number[], want: number[]) => got.forEach((v, i) => expect(v).toBeCloseTo(want[i]!, 3));
  const flat = (s: {x: number; y: number; cos: number; sin: number}) => [s.x, s.y, s.cos, s.sin];

  it('steps round the circle from the start point, each symbol turned to the tangent', () => {
    const stamps = placeSymbolsOnArc(quarter, style(0, {period: (100 * Math.PI) / 3}), 1, box)!;
    expect(stamps).toHaveLength(2);
    near(flat(stamps[0]!), [200, 100, 0, -1]);
    // A third of a half-turn on: 60° anticlockwise of east, (150, 13.4) rounded to (150, 13),
    // turned to the radial through the rounded point.
    const h = Math.hypot(50, 87);
    near(flat(stamps[1]!), [150, 13, -87 / h, -50 / h]);
  });

  it('scales the lead and the period like a straight line does', () => {
    const stamps = placeSymbolsOnArc(quarter, style(100, {period: 100}), 0.5, box)!;
    // 50, 100 and 150 along a 157-unit arc.
    expect(stamps).toHaveLength(3);
    // Half a radian on: (187.76, 52.06), rounded.
    near(flat(stamps[0]!).slice(0, 2), [188, 52]);
  });

  it('a turned style walks back from the end point, set off by the picture width', () => {
    // Anchored at its left edge, the 20-wide picture starts 20 along; from north the walk is clockwise.
    const stamps = placeSymbolsOnArc(quarter, style(0, {period: 1000, angle: 180}), 1, box)!;
    expect(stamps).toHaveLength(1);
    // 0.2 rad back from north: (119.87, 1.99), rounded to (120, 2).
    const h = Math.hypot(20, 98);
    near(flat(stamps[0]!), [120, 2, -98 / h, -20 / h]);
    const centred = placeSymbolsOnArc(quarter, style(0, {period: 1000, angle: 180, anchorX: 'center'}), 1, box)!;
    // 0.1 rad back: (109.98, 0.50), rounded to (110, 0).
    near(flat(centred[0]!).slice(0, 2), [110, 0]);
  });

  it('goes all the way round when the start and end points are the same', () => {
    const circle = {...quarter, startX: 100, startY: 0, endX: 100, endY: 0};
    const stamps = placeSymbolsOnArc(circle, style(0, {period: 100 * Math.PI * 0.5 + 0.00001}), 1, box)!;
    expect(stamps).toHaveLength(4);
    near(flat(stamps[1]!), [0, 100, 0, 1]);
  });

  it('places an end symbol once at the end point, and a start symbol at the start', () => {
    near(flat(placeSymbolsOnArc(quarter, style(0, {place: 'end'}), 1, box)![0]!), [100, 0, -1, 0]);
    near(flat(placeSymbolsOnArc(quarter, style(0, {place: 'start'}), 1, box)![0]!), [200, 100, 0, -1]);
  });

  it('walks in whole chart units: start pulled onto the circle at the truncated radius, every point rounded', () => {
    // A 3-unit circle: integer centre (1, 1), radius 1.5, so the start (1, 0) is pulled to radius 1.
    // An eighth of a turn anticlockwise (arc length 1.5 × π/4) lands at (0.29, 0.29), rounded to (0, 0),
    // and the symbol turns to that point's radial.
    const tiny = {x: 0, y: 0, width: 3, height: 3, startX: 1, startY: 0, endX: 1, endY: 0};
    const stamps = placeSymbolsOnArc(tiny, style(0, {period: 100}), 1.5 * (Math.PI / 4), box)!;
    expect(stamps.length).toBeGreaterThan(0);
    near(flat(stamps[0]!), [1, 0, -1, 0]);
    const second = placeSymbolsOnArc(tiny, style(1, {period: 100}), 1.5 * (Math.PI / 4), box)!;
    near(flat(second[0]!), [0, 0, -Math.SQRT1_2, Math.SQRT1_2]);
  });

  it('does not handle an arc of an ellipse that is not a circle', () => {
    expect(placeSymbolsOnArc({...quarter, height: 150}, style(0), 1, box)).toBeNull();
    expect(placeSymbolsOnArc({...quarter, height: 202}, style(0), 1, box)).not.toBeNull();
  });
});

describe('flattenArc', () => {
  // A 40 × 20 ellipse at the origin: (20 + 10) / 4 = 7 sides, 360 / 7 = 51° apart, at
  // (20 + 20 cos a, 10 + 10 sin a) rounded half away from zero, stored in reverse.
  const box = {x: 0, y: 0, width: 40, height: 20};

  it('a whole ellipse is the polygon from its first point round to it again, anticlockwise on the page', () => {
    const points = flattenArc({...box, startX: 20, startY: 0, endX: 20, endY: 0});
    expect([...points]).toEqual([32, 2, 15, 0, 2, 6, 2, 15, 16, 20, 33, 18, 40, 10, 32, 2]);
  });

  it('an arc runs from where the start ray crosses the polygon, through its corners, to where the end ray does', () => {
    // Start towards (40, 4): crosses the edge (40, 10)–(32, 2) at (35.5, 5.5); end towards the
    // top: crosses (32, 2)–(15, 0) at (20, 0.6).
    const points = flattenArc({...box, startX: 40, startY: 4, endX: 20, endY: 0});
    expect([...points]).toEqual([36, 6, 32, 2, 20, 1]);
  });

  it('start and end on one edge less than a quarter turn apart are a single segment', () => {
    const points = flattenArc({...box, startX: 25, startY: 0, endX: 18, endY: 0});
    expect([...points]).toEqual([24, 1, 18, 0]);
  });
});

describe('symbolBase', () => {
  const box = {left: 10, top: 20, right: 50, bottom: 40};

  it('moves the anchor point of the picture box to the origin', () => {
    expect(apply(symbolBase(placement(), box), 10, 20)).toEqual([0, 0]);
    expect(apply(symbolBase(placement({anchorX: 'center', anchorY: 'center'}), box), 30, 30)).toEqual([0, 0]);
    expect(apply(symbolBase(placement({anchorX: 'right', anchorY: 'bottom'}), box), 50, 40)).toEqual([0, 0]);
  });

  it('turns the picture about the centre of its box, so the box stays where it was', () => {
    // Anchored centre-bottom the box is (-20, -20)–(20, 0); half a turn about (0, -10)
    // sends its bottom-left corner to the top-right.
    const m = symbolBase(placement({anchorX: 'center', anchorY: 'bottom', angle: 180}), box);
    const [x, y] = apply(m, 10, 40);
    expect(x).toBeCloseTo(20, 5);
    expect(y).toBeCloseTo(-20, 5);
  });
});

describe('stampMatrix', () => {
  it('scales, turns to the line direction, then moves to the point on the line', () => {
    const m = stampMatrix({x: 100, y: 200, cos: 0, sin: 1}, 0.5, [1, 0, 0, 1, 0, 0]);
    // (10, 0) in the picture: scaled to (5, 0), turned to point down the page, moved.
    const [x, y] = apply(m, 10, 0);
    expect(x).toBeCloseTo(100, 5);
    expect(y).toBeCloseTo(205, 5);
    const [x2, y2] = apply(m, 0, 10);
    expect(x2).toBeCloseTo(95, 5);
    expect(y2).toBeCloseTo(200, 5);
  });
});

describe('symbolScale', () => {
  it('sizes the picture by its own unit scale over the chart’s, per unit mode', () => {
    expect(symbolScale(style(0, {}, 2), 2.5, 1)).toBeCloseTo(0.4, 6);
    expect(symbolScale(style(0, {}, 1), 2.5, 1)).toBeCloseTo(0.04, 6);
    expect(symbolScale(style(0, {}, 3), 2.5, 1)).toBeCloseTo(4, 6);
    expect(symbolScale(style(0, {}, 2), 2, 3)).toBeCloseTo(1.5, 6);
  });
});
