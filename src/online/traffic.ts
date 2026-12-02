// Small helpers for drawing online traffic: motion between answers, hiding the user's own aircraft, staleness and level text.
import {distanceNm} from '../sim/nearest.ts';
import type {OnlineAircraft} from './model.ts';

export const POLL_MS = 15_000, STALE_MS = 120_000, GONE_MS = 300_000, GLIDE_MAX_MS = 30_000;

const RAD = Math.PI / 180;

/** The aircraft moved along its heading at its groundspeed for `elapsedMs` (clamped to 0..GLIDE_MAX_MS; unchanged when not a number). */
export function glide(a: OnlineAircraft, elapsedMs: number): OnlineAircraft {
  if (!Number.isFinite(elapsedMs)) return a;
  const ms = Math.min(Math.max(elapsedMs, 0), GLIDE_MAX_MS);
  if (ms === 0 || a.groundspeedKt <= 0) return a;
  const d = a.groundspeedKt * ms / 3_600_000;
  const h = a.headingDeg * RAD;
  const lat = a.lat + d * Math.cos(h) / 60;
  const cosLat = Math.max(Math.cos(a.lat * RAD), 1e-6);
  let lon = a.lon + d * Math.sin(h) / (60 * cosLat);
  lon = ((lon + 180) % 360 + 360) % 360 - 180;
  return {...a, lat, lon};
}

/** The list without the aircraft that is the user's own: the nearest within 1 NM and 300 ft of `own`. */
export function withoutOwn(list: readonly OnlineAircraft[], own?: {lat: number; lon: number; altitudeFt: number}): OnlineAircraft[] {
  if (!own) return [...list];
  let best = -1, bestNm = Infinity;
  list.forEach((a, i) => {
    if (Math.abs(a.altitudeFt - own.altitudeFt) > 300) return;
    const nm = distanceNm(own, a);
    if (nm <= 1 && nm < bestNm) { best = i; bestNm = nm; }
  });
  return best < 0 ? [...list] : list.filter((_, i) => i !== best);
}

export type Freshness = 'fresh' | 'stale' | 'gone';

export function freshness(lastAnswerAt: number | undefined, now: number): Freshness {
  if (lastAnswerAt === undefined) return 'gone';
  const age = now - lastAnswerAt;
  return age >= GONE_MS ? 'gone' : age >= STALE_MS ? 'stale' : 'fresh';
}

/** `FL350` at or above the transition altitude, feet rounded to 100 (`4,500`) below it. */
export function levelText(altitudeFt: number, transitionFt = 18_000): string {
  const hundreds = Math.round(altitudeFt / 100);
  if (altitudeFt >= transitionFt) return `FL${String(hundreds).padStart(3, '0')}`;
  return Math.max(0, hundreds * 100).toLocaleString('en-US');
}

export function asOfText(at: number): string {
  const d = new Date(at);
  return `as of ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}Z`;
}
