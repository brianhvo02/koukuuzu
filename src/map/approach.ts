// Final approach courses on the map: each ILS as the chart's localizer "feather" along its course,
// and a plain extended centreline for a runway end without one. The navigation database has no
// approach-procedure legs, so this is drawn from the ILS and runway tables alone.

import type {LatLon} from './projection.ts';

/** How far out a feather reaches from the threshold, NM. */
export const FEATHER_NM = 10;
/** How far out a plain extended centreline reaches, NM. */
export const CENTRELINE_NM = 5;
/** The feather's half-width at its far end, degrees either side of the course. */
const HALF_ANGLE = 2.5;
/** How far the notch in the feather's tail is cut in, NM. */
const NOTCH_NM = 1;

const RAD = Math.PI / 180;

/** The point `nm` from `from` on a true bearing: flat-earth, which is exact enough over a few miles. */
export function along(from: LatLon, bearingTrue: number, nm: number): LatLon {
  const b = bearingTrue * RAD;
  return {lat: from.lat + (nm * Math.cos(b)) / 60, lon: from.lon + (nm * Math.sin(b)) / (60 * Math.cos(from.lat * RAD))};
}

/**
 * A feather for a final approach flown on `courseTrue` to `threshold`: its tip at the threshold, then
 * the left edge's end (as flown, looking toward the runway), the notch on the centreline and the right
 * edge's end. It lies out along the reciprocal of the course, where the approach comes from.
 */
export function feather(threshold: LatLon, courseTrue: number, lengthNm = FEATHER_NM): {tip: LatLon; left: LatLon; notch: LatLon; right: LatLon} {
  const out = courseTrue + 180;
  return {
    tip: threshold,
    // Looking toward the runway, the left side is the outbound bearing turned clockwise.
    left: along(threshold, out + HALF_ANGLE, lengthNm),
    notch: along(threshold, out, lengthNm - NOTCH_NM),
    right: along(threshold, out - HALF_ANGLE, lengthNm),
  };
}

/** A plain extended centreline for a runway end: from its threshold out along the reciprocal of its bearing. */
export function centreline(threshold: LatLon, bearingTrue: number, lengthNm = CENTRELINE_NM): {from: LatLon; to: LatLon} {
  return {from: threshold, to: along(threshold, bearingTrue + 180, lengthNm)};
}

/** A localizer's label on the map: ident, frequency and the magnetic course flown. */
export function featherLabel(ils: {ident: string; mhz: number; magneticCourse: number}): string {
  return `${ils.ident} ${String(Math.round(ils.mhz * 1000) / 1000)} ${String(Math.round(ils.magneticCourse) % 360 || 360).padStart(3, '0')}°`;
}
