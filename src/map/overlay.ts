// A georeferenced chart on the map: the transform from chart units to the map's nautical
// miles, fitted by least squares through a grid of points across the plan view. Over a plan
// view (tens of miles) the chart's projection and the map's differ by far less than a line's
// width, so one affine transform holds; it keeps any turn between the chart's north and the map's.

import {chartToLatLon, type Georef} from '../tcl/georef.ts';
import {project, type LatLon} from './projection.ts';

/** Canvas matrix (a, b, c, d, e, f): map x = a·x + c·y + e, map y = b·x + d·y + f. */
type Matrix = [number, number, number, number, number, number];

/** Grid points across each side of the plan view. */
const GRID = 5;

export function chartOnMap(g: Georef, centre: LatLon): Matrix {
  const {x, y, width, height} = g.plan;
  // Normal equations for map = p·u + q·v + r, with u, v measured from the plan view's middle.
  const [mx, my] = [x + width / 2, y + height / 2];
  let [uu, uv, vv, n] = [0, 0, 0, 0];
  const sx = [0, 0, 0];
  const sy = [0, 0, 0];
  for (let i = 0; i < GRID; i++) {
    for (let j = 0; j < GRID; j++) {
      const u = (width * i) / (GRID - 1) - width / 2;
      const v = (height * j) / (GRID - 1) - height / 2;
      const p = chartToLatLon(g, mx + u, my + v);
      const m = project(p.lat, p.lon, centre);
      [uu, uv, vv, n] = [uu + u * u, uv + u * v, vv + v * v, n + 1];
      for (const [s, w] of [
        [sx, m.x],
        [sy, m.y],
      ] as const) {
        s[0]! += u * w;
        s[1]! += v * w;
        s[2]! += w;
      }
    }
  }
  // The grid is symmetric about the middle, so the sums of u and v are zero and the system splits.
  const det = uu * vv - uv * uv;
  const solve = (s: number[]) => [(s[0]! * vv - s[1]! * uv) / det, (s[1]! * uu - s[0]! * uv) / det, s[2]! / n] as const;
  const [a, c, ex] = solve(sx);
  const [b, d, fy] = solve(sy);
  return [a, b, c, d, ex - a * mx - c * my, fy - b * mx - d * my];
}
