export interface TrailPoint {
  lat: number;
  lon: number;
  /** Timestamp in ms (the hook's clock). */
  at: number;
}

/** How long a trail point is kept, in ms. */
export const TRAIL_MS = 180000;
/** A new point is kept once it is at least this far (NM) from the last kept point... */
export const TRAIL_MIN_NM = 0.02;
/** ...or at least this long (ms) after it, so a hovering aircraft still ages out and refreshes. */
export const TRAIL_MIN_MS = 1000;

const RAD = Math.PI / 180;

/** Equirectangular ground distance in NM (1° latitude = 60 NM); plenty accurate for points metres apart. */
function distanceNm(a: {lat: number; lon: number}, b: {lat: number; lon: number}): number {
  const dLon = ((((b.lon - a.lon + 180) % 360) + 360) % 360) - 180;
  return 60 * Math.hypot(b.lat - a.lat, dLon * Math.cos(((a.lat + b.lat) / 2) * RAD));
}

/**
 * Appends `p` (stamped `at`) to the oldest-to-newest `trail` only if it moved >= TRAIL_MIN_NM or
 * >= TRAIL_MIN_MS since `lastKept` (always when there is none), then drops points older than
 * `at - TRAIL_MS`. Returns `trail` itself when the point was thinned away and nothing aged out,
 * otherwise a new array.
 */
export function pushTrail(trail: TrailPoint[], p: {lat: number; lon: number}, at: number, lastKept: TrailPoint | undefined): TrailPoint[] {
  const keep = !lastKept || distanceNm(lastKept, p) >= TRAIL_MIN_NM || at - lastKept.at >= TRAIL_MIN_MS;
  const next = keep ? [...trail, {lat: p.lat, lon: p.lon, at}] : trail;
  const cutoff = at - TRAIL_MS;
  let drop = 0;
  while (drop < next.length && next[drop].at < cutoff) drop++;
  return drop ? next.slice(drop) : next;
}
