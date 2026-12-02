// Symbol line styles: a picture from the symbol file placed along a line.

import type {Command} from './display-list.ts';
import type {LineStyle, SymbolPlacement} from './tls.ts';

/** Canvas-order affine matrix: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type Matrix = [number, number, number, number, number, number];

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** One picture of the symbol file, ready to be placed. */
export interface SymbolPicture {
  commands: Command[];
  /** The box around the picture's coordinates, pen widths not included. */
  box: Box;
  unitScale: number;
}

export interface Stamp {
  x: number;
  y: number;
  /** Direction of the segment the symbol sits on. */
  cos: number;
  sin: number;
  /** Only parts of the picture whose box meets this one are drawn (culling styles, last segment). */
  cull?: Box;
}

const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

/**
 * What the loader does to a symbol picture once: move the anchor point of
 * its box to the origin, then turn it by the style's angle about the centre of the box.
 */
export function symbolBase(p: SymbolPlacement, box: Box): Matrix {
  const ax = p.anchorX === 'left' ? box.left : p.anchorX === 'center' ? box.left + Math.trunc((box.right - box.left) / 2) : box.right;
  const ay = p.anchorY === 'top' ? box.top : p.anchorY === 'center' ? box.top + Math.trunc((box.bottom - box.top) / 2) : box.bottom;
  const move: Matrix = [1, 0, 0, 1, -ax, -ay];
  if (p.angle === 0) return move;
  const cx = Math.trunc((box.left - ax + (box.right - ax)) / 2);
  const cy = Math.trunc((box.top - ay + (box.bottom - ay)) / 2);
  const t = (p.angle * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  return multiply([c, s, -s, c, cx - cx * c + cy * s, cy - cy * c - cx * s], move);
}

/**
 * Chart units per symbol-picture unit, which also scales the lead and the period
 *. The picture's own unit scale counts, unlike for dash patterns.
 */
export function symbolScale(style: LineStyle, chartUnitScale: number, symbolUnitScale: number): number {
  switch (style.units) {
    case 1:
      return symbolUnitScale / (10 * chartUnitScale);
    case 2:
      return symbolUnitScale / chartUnitScale;
    case 3:
      return (10 * symbolUnitScale) / chartUnitScale;
    default:
      return 1;
  }
}

/** Where the symbols of a styled line go. `boxHeight` is the picture box's height, unscaled. */
export function placeSymbols(points: Float32Array, closed: boolean, style: LineStyle, f: number, boxHeight: number): Stamp[] {
  const p = style.symbol;
  const n = points.length >> 1;
  if (!p || n < 2) return [];
  const step = p.period * f;
  if (p.place === 'repeat' && !(step > 0)) return [];

  const out: Stamp[] = [];
  let first = true;
  let carry = 0;
  const segment = (i: number, j: number, last: boolean) => {
    const x1 = points[2 * i]!;
    const y1 = points[2 * i + 1]!;
    const x2 = points[2 * j]!;
    const y2 = points[2 * j + 1]!;
    const length = Math.hypot(x2 - x1, y2 - y1);
    const cos = length === 0 ? 0 : (x2 - x1) / length;
    const sin = length === 0 ? 0 : (y2 - y1) / length;
    if (p.place !== 'repeat') {
      if (last && length > 0) out.push(p.place === 'start' ? {x: x1, y: y1, cos, sin} : {x: x2, y: y2, cos, sin});
      return;
    }
    let t = first ? style.lead * f : carry;
    first = false;
    for (; t <= length; t += step) {
      if (length === 0) continue;
      const stamp: Stamp = {x: x1 + cos * t, y: y1 + sin * t, cos, sin};
      if (last && p.cullAtEnd) stamp.cull = cullBand(stamp, x2, y2, p, boxHeight);
      out.push(stamp);
    }
    carry = t - Math.round(length);
  };

  for (let i = 1; i < n; i++) segment(i - 1, i, i === n - 1);
  // A two-point line is never closed; the closing segment starts the spacing again.
  if (closed && n > 2) {
    first = true;
    carry = 0;
    segment(n - 1, 0, false);
  }
  return out;
}

export interface ArcShape {
  x: number;
  y: number;
  width: number;
  height: number;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

/** Rounds halves away from zero. */
const roundAway = (v: number): number => (v > 0 ? Math.trunc(v + 0.5) : -Math.trunc(0.5 - v));

/** Where segment a→b meets segment c→d, or null. */
function crossing(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): [number, number] | null {
  const rx = bx - ax;
  const ry = by - ay;
  const sx = dx - cx;
  const sy = dy - cy;
  const den = rx * sy - ry * sx;
  if (den === 0) return null;
  const t = ((cx - ax) * sy - (cy - ay) * sx) / den;
  const u = ((cx - ax) * ry - (cy - ay) * rx) / den;
  const eps = 1e-9;
  return t < -eps || t > 1 + eps || u < -eps || u > 1 + eps ? null : [ax + t * rx, ay + t * ry];
}

/**
 * The polyline a symbol style is walked along when an arc isn't circular:
 * the ellipse as a polygon of (half-width + half-height) / 4 sides, at least 6, at whole units,
 * anticlockwise on the page; then the run from where a ray from the centre towards
 * the start point crosses it to where the ray towards the end point does. When
 * start and end are the same point the run is the whole polygon, from its first point back to it.
 */
export function flattenArc(arc: ArcShape): Float32Array {
  const right = arc.x + arc.width;
  const bottom = arc.y + arc.height;
  const cx = Math.trunc((arc.x + right) / 2);
  const cy = Math.trunc((arc.y + bottom) / 2);
  const rx = arc.width / 2;
  const ry = arc.height / 2;
  const step = Math.max(Math.trunc(360 / Math.max(Math.trunc(Math.trunc(rx + ry) / 4), 6)), 1);
  const n = Math.trunc(360 / step);
  const poly: number[] = new Array(n * 2);
  for (let i = 0; i < n; i++) {
    const a = (step * i * Math.PI) / 180;
    poly[(n - 1 - i) * 2] = cx + roundAway(Math.cos(a) * rx);
    poly[(n - 1 - i) * 2 + 1] = cy + roundAway(Math.sin(a) * ry);
  }
  const reach = Math.max(Math.abs(arc.width), Math.abs(arc.height));
  const hit = (px: number, py: number): {edge: number; x: number; y: number} | null => {
    const d = Math.hypot(px - cx, py - cy);
    if (d === 0) return null;
    const fx = cx + roundAway(((px - cx) / d) * reach);
    const fy = cy + roundAway(((py - cy) / d) * reach);
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n;
      const p = crossing(cx, cy, fx, fy, poly[k * 2]!, poly[k * 2 + 1]!, poly[j * 2]!, poly[j * 2 + 1]!);
      if (p) return {edge: k, x: roundAway(p[0]), y: roundAway(p[1])};
    }
    return null;
  };
  const start = hit(arc.startX, arc.startY);
  const end = hit(arc.endX, arc.endY);
  if (!start || !end) return new Float32Array(0);
  if (start.x === end.x && start.y === end.y) return new Float32Array([...poly, poly[0]!, poly[1]!]);
  if (start.edge === end.edge) {
    const turn = Math.abs(Math.atan2(start.y - cy, start.x - cx) - Math.atan2(end.y - cy, end.x - cx)) * (180 / Math.PI);
    if (Math.min(turn, 360 - turn) < 90) return new Float32Array([start.x, start.y, end.x, end.y]);
  }
  const out = [start.x, start.y];
  let k = start.edge;
  do {
    k = (k + 1) % n;
    out.push(poly[k * 2]!, poly[k * 2 + 1]!);
  } while (k !== end.edge);
  if (out.at(-2) !== end.x || out.at(-1) !== end.y) out.push(end.x, end.y);
  return new Float32Array(out);
}

/**
 * Where the symbols of a styled circular arc go, or
 * null when the arc belongs to an ellipse that isn't a circle (those are flattened to
 * a polyline first; not done here). `box` is the picture's box.
 *
 * The arc runs anticlockwise on screen from the start point. A style with no angle steps
 * along it from the start. A turned style steps back from the end point instead, first
 * set off by the picture's width, so its symbols face the other way round the same arc.
 */
export function placeSymbolsOnArc(arc: ArcShape, style: LineStyle, f: number, box: Box): Stamp[] | null {
  const p = style.symbol;
  if (!p) return [];
  if (Math.abs(Math.abs(arc.width) - Math.abs(arc.height)) > 2) return null;
  const cx = Math.trunc((arc.x + arc.x + arc.width) / 2);
  const cy = Math.trunc((arc.y + arc.y + arc.height) / 2);
  const radius = Math.abs(arc.width / 2);
  // The tangent a symbol turns to: the radial turned a quarter anticlockwise on screen.
  const at = (x: number, y: number): Stamp | null => {
    const d = Math.hypot(x - cx, y - cy);
    return d === 0 ? null : {x, y, cos: (y - cy) / d, sin: -(x - cx) / d};
  };
  if (p.place !== 'repeat') {
    const stamp = p.place === 'start' ? at(arc.startX, arc.startY) : at(arc.endX, arc.endY);
    return stamp ? [stamp] : [];
  }
  const step = p.period * f;
  if (!(step > 0) || radius === 0) return [];

  const full = arc.startX === arc.endX && arc.startY === arc.endY;
  const degrees = (x: number, y: number) => {
    const a = (Math.atan2(y - cy, x - cx) * 180) / Math.PI;
    return a < 0 ? a + 360 : a;
  };
  let sweep = degrees(arc.startX, arc.startY) - degrees(arc.endX, arc.endY);
  if (sweep < 0) sweep += 360;
  const length = (full ? 2 * Math.PI : (sweep * Math.PI) / 180) * radius;

  const turned = p.angle !== 0;
  const width = box.right - box.left;
  const offset = !turned ? 0 : f * (p.anchorX === 'left' ? width : p.anchorX === 'center' ? width / 2 : -width);
  // The walk is in whole chart units, as drawn at scale 1. The start point is pulled
  // onto the circle at the truncated radius, each symbol's point is that one
  // rotated about the integer centre and rounded half away from zero, and the
  // symbol turns to the radial through the rounded point.
  const px = turned ? arc.endX : arc.startX;
  const py = turned ? arc.endY : arc.startY;
  const d = Math.hypot(px - cx, py - cy);
  if (d === 0) return [];
  const pull = Math.trunc(radius);
  const dx = roundAway(((px - cx) * pull) / d);
  const dy = roundAway(((py - cy) * pull) / d);
  const out: Stamp[] = [];
  for (let t = offset + style.lead * f; t <= offset + length; t += step) {
    const angle = (turned ? 1 : -1) * (t / radius);
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const stamp = at(roundAway(cx + dx * c - dy * s), roundAway(cy + dy * c + dx * s));
    if (stamp) out.push(stamp);
  }
  return out;
}

/**
 * The box a culling style draws within on the last segment: from the symbol
 * to the end of the line, one picture height to the side the picture hangs on.
 */
function cullBand(s: Stamp, endX: number, endY: number, p: SymbolPlacement, height: number): Box {
  const half = Math.trunc(height / 2);
  const [fromOffset, toOffset] = p.anchorY === 'top' ? [height, height] : p.anchorY === 'bottom' ? [-height, -height] : [half, -half];
  // (0, offset) turned to the line direction is (-offset·sin, offset·cos).
  const xs = [s.x, endX, s.x - fromOffset * s.sin, endX - toOffset * s.sin];
  const ys = [s.y, endY, s.y + fromOffset * s.cos, endY + toOffset * s.cos];
  return {left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys)};
}

/** Picture coordinates → chart coordinates for one symbol: base, scale, turn, move. */
export function stampMatrix(s: Pick<Stamp, 'x' | 'y' | 'cos' | 'sin'>, f: number, base: Matrix): Matrix {
  return multiply([s.cos * f, s.sin * f, -s.sin * f, s.cos * f, s.x, s.y], base);
}

/** The box around one drawing command's coordinates after `m`; null for commands that draw nothing or have no extent here. */
export function commandBox(c: Command, m: Matrix = [1, 0, 0, 1, 0, 0]): Box | null {
  let xy: ArrayLike<number>;
  switch (c.kind) {
    case 'polyline':
    case 'fill':
      xy = c.points;
      break;
    case 'region':
      xy = c.parts.flatMap((p) => (p.shape === 'ellipse' ? corners(p.points[0]!, p.points[1]!, p.points[2]!, p.points[3]!) : [...p.points]));
      break;
    case 'ellipse':
    case 'arc':
      xy = corners(c.x, c.y, c.x + c.width, c.y + c.height);
      break;
    default:
      return null;
  }
  if (xy.length < 2) return null;
  const box: Box = {left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity};
  for (let i = 0; i + 1 < xy.length; i += 2) {
    const x = m[0] * xy[i]! + m[2] * xy[i + 1]! + m[4];
    const y = m[1] * xy[i]! + m[3] * xy[i + 1]! + m[5];
    box.left = Math.min(box.left, x);
    box.right = Math.max(box.right, x);
    box.top = Math.min(box.top, y);
    box.bottom = Math.max(box.bottom, y);
  }
  return box;
}

const corners = (l: number, t: number, r: number, b: number): number[] => [l, t, r, t, r, b, l, b];

export const boxesMeet = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
