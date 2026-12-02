// The ground under the map: land, lakes and borders (Natural Earth, see basemap.ts) shaded by
// the navigation database's grid of minimum off-route altitudes, and the MORA figures.

import type {View} from '../render/view.ts';
import {MORA_UNKNOWN} from '../nav/mora.ts';
import {flatX, flatY, latAtY, lonAtX, lonScale, type LatLon} from './projection.ts';

/** Rings of lon, lat pairs in chart units from `centre` (x east, y south), once for each copy of the world, a world apart. */
export function projectRings(rings: readonly Float64Array[], centre: LatLon, copies: readonly number[] = [-360, 0, 360]): Float32Array[] {
  const out: Float32Array[] = [];
  for (const shift of copies) {
    for (const ring of rings) {
      const p = new Float32Array(ring.length);
      for (let i = 0; i + 1 < ring.length; i += 2) {
        p[i] = flatX(ring[i]! + shift, centre);
        p[i + 1] = flatY(ring[i + 1]!, centre);
      }
      out.push(p);
    }
  }
  return out;
}

/**
 * Like projectRings, for close zooms with the detailed coastline: only the rings that come
 * within `radiusNm` (chart units) of the centre, each from the copy of the world nearest it.
 * The bounds are the real unprojected viewport: north and south are the latitudes at ±radius in
 * the Mercator y (so the span is right at any latitude), and a chart unit is 1/60° of longitude.
 */
export function projectRingsNear(rings: readonly Float64Array[], centre: LatLon, radiusNm: number): Float32Array[] {
  const north = latAtY(-radiusNm, centre);
  const south = latAtY(radiusNm, centre);
  const dLon = Math.min(180, radiusNm / 60);
  const out: Float32Array[] = [];
  for (const ring of rings) {
    const box = boxOf(ring);
    if (box.y > north || box.y + box.height < south) continue;
    for (const shift of [-360, 0, 360]) {
      if (box.x + shift > centre.lon + dLon || box.x + box.width + shift < centre.lon - dLon) continue;
      out.push(...projectRings([ring], centre, [shift]));
    }
  }
  return out;
}

const LOW = [244, 240, 228];
const HIGH = [178, 152, 112];
// The same ramp at night: from the dark land colour (the stylesheet's dark --land) up to a dim brown.
const LOW_DARK = [28, 34, 40];
const HIGH_DARK = [104, 86, 60];

/** The relief colour of a square (RGBA): the paper colour for the lowest figures, browner with height; clear when unknown. */
export function moraColour(hundreds: number, dark = false): [number, number, number, number] {
  if (hundreds === MORA_UNKNOWN || hundreds < 0) return [0, 0, 0, 0];
  const t = Math.pow(Math.min(1, Math.max(0, (hundreds - 10) / 180)), 0.7);
  const [low, high] = dark ? [LOW_DARK, HIGH_DARK] : [LOW, HIGH];
  return [0, 1, 2].map((i) => Math.round(low[i]! + (high[i]! - low[i]!) * t)).concat(255) as [number, number, number, number];
}

/** A MORA figure as Jeppesen prints it: thousands of feet large, hundreds small. */
export function moraFigure(hundreds: number): {large: string; small: string} {
  return {large: hundreds >= 10 ? String(Math.floor(hundreds / 10)) : '', small: String(hundreds % 10)};
}

/** Square width on screen, in CSS px, from which the figures are shown. */
const FIGURE_PX = 72;

/** The south-west corners of the 1° squares whose middles are on screen, when a square is wide enough to hold its figure. */
export function labelledSquares(centre: LatLon, view: View, width: number, height: number): LatLon[] {
  if (lonScale() * view.scale < FIGURE_PX) return [];
  const lonAt = (px: number) => lonAtX((px - view.offsetX) / view.scale, centre);
  const latAt = (py: number) => latAtY((py - view.offsetY) / view.scale, centre);
  // Track-up: select squares over the rotated viewport's axis-aligned bounds (w' × h', centred), so
  // rotated corners aren't blank. At bearing 0 these are exactly [0,width] × [0,height] — same squares.
  const b = view.bearing ?? 0;
  const [hw, hh] = [(width * Math.abs(Math.cos(b)) + height * Math.abs(Math.sin(b))) / 2, (width * Math.abs(Math.sin(b)) + height * Math.abs(Math.cos(b))) / 2];
  const [left, right, top, bottom] = [width / 2 - hw, width / 2 + hw, height / 2 - hh, height / 2 + hh];
  const out: LatLon[] = [];
  for (let lat = Math.floor(latAt(bottom) - 0.5); lat <= Math.floor(latAt(top) - 0.5) + 1; lat++) {
    if (lat < -90 || lat > 89) continue;
    for (let lon = Math.floor(lonAt(left) - 0.5); lon <= Math.floor(lonAt(right) - 0.5) + 1; lon++) {
      const x = flatX(lon + 0.5, centre) * view.scale + view.offsetX;
      const y = flatY(lat + 0.5, centre) * view.scale + view.offsetY;
      if (x >= left && x <= right && y >= top && y <= bottom) out.push({lat, lon: ((((lon + 180) % 360) + 360) % 360) - 180});
    }
  }
  return out;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The part of a closed ring (flat x, y pairs) inside the box: Sutherland–Hodgman, one edge at a time. */
export function clipPolygon(ring: Float32Array, box: Box): Float32Array {
  const [left, top, right, bottom] = [box.x, box.y, box.x + box.width, box.y + box.height];
  let points = ring;
  const edges: [(x: number, y: number) => boolean, (ax: number, ay: number, bx: number, by: number) => [number, number]][] = [
    [(x) => x >= left, (ax, ay, bx, by) => [left, ay + ((by - ay) * (left - ax)) / (bx - ax)]],
    [(x) => x <= right, (ax, ay, bx, by) => [right, ay + ((by - ay) * (right - ax)) / (bx - ax)]],
    [(_, y) => y >= top, (ax, ay, bx, by) => [ax + ((bx - ax) * (top - ay)) / (by - ay), top]],
    [(_, y) => y <= bottom, (ax, ay, bx, by) => [ax + ((bx - ax) * (bottom - ay)) / (by - ay), bottom]],
  ];
  for (const [inside, cut] of edges) {
    const out: number[] = [];
    const n = points.length / 2;
    for (let i = 0; i < n; i++) {
      const [ax, ay] = [points[2 * ((i + n - 1) % n)]!, points[2 * ((i + n - 1) % n) + 1]!];
      const [bx, by] = [points[2 * i]!, points[2 * i + 1]!];
      const [aIn, bIn] = [inside(ax, ay), inside(bx, by)];
      if (bIn) {
        if (!aIn) out.push(...cut(ax, ay, bx, by));
        out.push(bx, by);
      } else if (aIn) out.push(...cut(ax, ay, bx, by));
    }
    points = new Float32Array(out);
    if (points.length === 0) break;
  }
  return points;
}

/** The runs of a line (flat x, y pairs) whose segments reach into the box, each from the segment that enters to the one that leaves. */
export function clipPolyline(line: Float32Array, box: Box): Float32Array[] {
  const [left, top, right, bottom] = [box.x, box.y, box.x + box.width, box.y + box.height];
  const runs: Float32Array[] = [];
  let run: number[] = [];
  for (let i = 0; i + 3 < line.length; i += 2) {
    const [ax, ay, bx, by] = [line[i]!, line[i + 1]!, line[i + 2]!, line[i + 3]!];
    const reaches = Math.max(ax, bx) >= left && Math.min(ax, bx) <= right && Math.max(ay, by) >= top && Math.min(ay, by) <= bottom;
    if (reaches) {
      if (run.length === 0) run.push(ax, ay);
      run.push(bx, by);
    } else if (run.length > 0) {
      runs.push(new Float32Array(run));
      run = [];
    }
  }
  if (run.length > 0) runs.push(new Float32Array(run));
  return runs;
}

/** A ring's bounding box, for skipping it quickly. */
export function boxOf(ring: ArrayLike<number>): Box {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 1 < ring.length; i += 2) {
    x0 = Math.min(x0, ring[i]!);
    x1 = Math.max(x1, ring[i]!);
    y0 = Math.min(y0, ring[i + 1]!);
    y1 = Math.max(y1, ring[i + 1]!);
  }
  return {x: x0, y: y0, width: x1 - x0, height: y1 - y0};
}

export const meets = (a: Box, b: Box) => a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;

/** Whether `inner` lies wholly within `outer`. */
export const inside = (outer: Box, inner: Box) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
