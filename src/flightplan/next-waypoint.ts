import type {LatLon} from '../map/projection.ts';
import {distanceNm} from '../sim/nearest.ts';

/** Within this many NM of a waypoint it counts as reached. */
export const CAPTURE_NM = 1.0;
/** Below this groundspeed ETE is meaningless (and would blow up), so it is suppressed. */
export const ETE_MIN_GS_KT = 25;

const RAD = Math.PI / 180;

/** Initial great-circle bearing from `from` to `to`, degrees true in [0,360). */
export function bearingDeg(from: LatLon, to: LatLon): number {
  const p1 = from.lat * RAD;
  const p2 = to.lat * RAD;
  const dl = (to.lon - from.lon) * RAD;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (((Math.atan2(y, x) / RAD) % 360) + 360) % 360;
}

/** Index of the active waypoint: advances monotonically from `prevIndex` once the next point is no farther than the current one, or the current one is captured. */
export function nextWaypointIndex(points: readonly {lat: number; lon: number}[], ownship: {lat: number; lon: number}, prevIndex: number, captureNm: number = CAPTURE_NM): number {
  const last = Math.max(0, points.length - 1);
  let i = Math.min(Math.max(0, prevIndex), last);
  while (i < last && (distanceNm(ownship, points[i + 1]) <= distanceNm(ownship, points[i]) || distanceNm(ownship, points[i]) <= captureNm)) i++;
  return i;
}

/** Seconds to fly `distNm` at `groundspeedKt`, or null when too slow to be meaningful. */
export function eteSeconds(distNm: number, groundspeedKt: number): number | null {
  if (!(groundspeedKt >= ETE_MIN_GS_KT)) return null;
  return (distNm / groundspeedKt) * 3600;
}

export function formatDistanceNm(nm: number): string {
  return nm.toFixed(1);
}

/** Three-digit degrees. Rounded then mod 360, so 359.5..360 renders "000" (never "360"). */
export function formatBearing(deg: number): string {
  return String(((Math.round(deg) % 360) + 360) % 360).padStart(3, '0');
}

export function formatEte(sec: number | null): string {
  if (sec === null) return '—';
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
