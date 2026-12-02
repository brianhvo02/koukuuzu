// Where a chart is on the earth: the picture header's info items.
// Item 150 relates the y-up units the other items use to chart units, 102 is the chart's
// projection, 103 the plan view with the positions of its corners, and 104–109 and 120 other
// boxes (the profile view, "not to scale" insets).

import type {LatLon} from '../map/projection.ts';
import type {Rect} from './display-list.ts';

export interface InfoItem {
  id: number;
  bytes: Uint8Array;
}

export interface Georef {
  /** The plan view, in chart units. */
  plan: Rect;
  /** Boxes inside the plan view that are not to scale, in chart units. */
  insets: Rect[];
  /** Tangent: a conformal projection touching the earth at `origin` (most charts). */
  projection: {kind: 'tangent' | 'lambert'; origin: LatLon; parallels: [number, number]};
  /** Chart units to the projection's plane: plane x = x0 + kx × x, plane y = y0 + ky × y. */
  fit: {x0: number; kx: number; y0: number; ky: number};
}

/**
 * An angle at `at`: i16 degrees, i8 minutes, i8 seconds, i16 ten-thousandths of a second, the
 * smaller parts counted away from zero on the side of the degrees. They are signed: less than a
 * degree west or south is stored as −1 degrees and the rest below zero, so 0°27'41"W is
 * −1, −32, −19, 0 (−1° + 32' + 19").
 */
export function readAngle(bytes: Uint8Array, at: number): number {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const deg = v.getInt16(at, true);
  const rest = v.getInt8(at + 2) / 60 + v.getInt8(at + 3) / 3600 + v.getInt16(at + 4, true) / 36_000_000;
  return deg < 0 ? deg - rest : deg + rest;
}

const RAD = Math.PI / 180;

/** A spherical Lambert conformal conic projection; one standard parallel twice is the tangent cone. */
function lambert(projection: Georef['projection']) {
  const [p1, p2] = projection.parallels.map((p) => p * RAD) as [number, number];
  const t = (phi: number) => Math.tan(Math.PI / 4 + phi / 2);
  const n = Math.abs(p1 - p2) < 1e-9 ? Math.sin(p1) : Math.log(Math.cos(p1) / Math.cos(p2)) / Math.log(t(p2) / t(p1));
  const lon0 = projection.origin.lon * RAD;
  // Within a hundredth of a degree of the equator the cone is a cylinder: Mercator.
  if (Math.abs(n) < 1.7e-4) {
    const y0 = Math.log(t(projection.origin.lat * RAD));
    return {
      forward: (lat: number, lon: number) => ({x: lon * RAD - lon0, y: Math.log(t(lat * RAD)) - y0}),
      inverse: (x: number, y: number) => ({lat: (2 * Math.atan(Math.exp(y + y0)) - Math.PI / 2) / RAD, lon: (x + lon0) / RAD}),
    };
  }
  const f = (Math.cos(p1) * Math.pow(t(p1), n)) / n;
  const rho = (phi: number) => f / Math.pow(t(phi), n);
  const rho0 = rho(projection.origin.lat * RAD);
  return {
    forward(lat: number, lon: number) {
      let dLon = lon * RAD - lon0;
      if (dLon > Math.PI) dLon -= 2 * Math.PI;
      if (dLon < -Math.PI) dLon += 2 * Math.PI;
      const r = rho(lat * RAD);
      return {x: r * Math.sin(n * dLon), y: rho0 - r * Math.cos(n * dLon)};
    },
    inverse(x: number, y: number) {
      const s = Math.sign(n);
      const r = s * Math.hypot(x, rho0 - y);
      const theta = Math.atan2(s * x, s * (rho0 - y));
      return {lat: (2 * Math.atan(Math.pow(f / r, 1 / n)) - Math.PI / 2) / RAD, lon: (lon0 + theta / n) / RAD};
    },
  };
}

/** The chart's georeference, or undefined when it has none or its projection isn't understood. */
export function decodeGeoref(items: readonly InfoItem[]): Georef | undefined {
  const find = (id: number, size: number) => items.find((i) => i.id === id && i.bytes.length >= size)?.bytes;
  const units = find(150, 12);
  const proj = find(102, 32);
  const plan = find(103, 40);
  if (!units || !proj || !plan) return undefined;
  const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u = view(units);
  const scale = u.getFloat32(0, true);
  const left = u.getFloat32(4, true);
  const top = u.getFloat32(8, true);
  if (!(scale > 0)) return undefined;
  /** A y-up box (left, bottom, right, top) in chart units. */
  const box = (b: Uint8Array): Rect => {
    const v = view(b);
    const [x1, y1, x2, y2] = [0, 4, 8, 12].map((at) => v.getInt32(at, true)) as [number, number, number, number];
    const x = (Math.min(x1, x2) - left) / scale;
    const y = (top - Math.max(y1, y2)) / scale;
    return {x, y, width: Math.abs(x2 - x1) / scale, height: Math.abs(y2 - y1) / scale};
  };

  let projection: Georef['projection'];
  const origin = {lat: readAngle(proj, 8), lon: readAngle(proj, 14)};
  if (proj[0] === 0x11) projection = {kind: 'tangent', origin, parallels: [origin.lat, origin.lat]};
  else if (proj[0] === 0x12) projection = {kind: 'lambert', origin, parallels: [readAngle(proj, 20), readAngle(proj, 26)]};
  else return undefined;

  const planRect = box(plan);
  const sw = lambert(projection).forward(readAngle(plan, 16), readAngle(plan, 22));
  const ne = lambert(projection).forward(readAngle(plan, 28), readAngle(plan, 34));
  // The bottom left corner of the plan view is south-west, the top right north-east.
  const kx = (ne.x - sw.x) / planRect.width;
  const ky = (ne.y - sw.y) / -planRect.height;
  const fit = {kx, x0: sw.x - kx * planRect.x, ky, y0: sw.y - ky * (planRect.y + planRect.height)};

  // Some charts contradict themselves (an origin with the wrong sign, another airport's
  // origin): the plan view then comes out far from square or far from the origin. Better no
  // georeference than a chart drawn in the wrong place.
  const g: Georef = {plan: planRect, insets: [], projection, fit};
  if (!consistent(g)) return undefined;

  const overlaps = (r: Rect) => r.x < planRect.x + planRect.width && planRect.x < r.x + r.width && r.y < planRect.y + planRect.height && planRect.y < r.y + r.height;
  const insets = items.filter((i) => ((i.id >= 104 && i.id <= 109) || i.id === 120) && i.bytes.length >= 16).map((i) => box(i.bytes)).filter(overlaps);
  return {...g, insets};
}

/** Nautical miles between two points, on a flat earth: enough for the checks below. */
function nm(a: LatLon, b: LatLon): number {
  return Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos(((a.lat + b.lat) / 2) * RAD)) * 60;
}

/** The plan view is within 5% of square on the earth, and the projection's origin within 300 NM of it. */
function consistent(g: Georef): boolean {
  const {x, y, width, height} = g.plan;
  const [cx, cy, h] = [x + width / 2, y + height / 2, Math.min(width, height) / 4];
  const across = nm(chartToLatLon(g, cx - h, cy), chartToLatLon(g, cx + h, cy));
  const down = nm(chartToLatLon(g, cx, cy - h), chartToLatLon(g, cx, cy + h));
  const centre = chartToLatLon(g, cx, cy);
  return Math.abs(Math.log(across / down)) < Math.log(1.05) && nm(centre, g.projection.origin) < 300 && Number.isFinite(centre.lat);
}

export function chartToLatLon(g: Georef, x: number, y: number): LatLon {
  return lambert(g.projection).inverse(g.fit.x0 + g.fit.kx * x, g.fit.y0 + g.fit.ky * y);
}

export function latLonToChart(g: Georef, lat: number, lon: number): {x: number; y: number} {
  const p = lambert(g.projection).forward(lat, lon);
  return {x: (p.x - g.fit.x0) / g.fit.kx, y: (p.y - g.fit.y0) / g.fit.ky};
}

/** Whether a chart-unit point is on the plate's valid part: inside the plan view and outside every inset (edges included). */
export function onPlate(g: Georef, x: number, y: number): boolean {
  const within = (r: Rect) => x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
  return within(g.plan) && !g.insets.some(within);
}
