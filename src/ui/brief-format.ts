// How the Brief view writes a briefing's numbers. A missing value is a dash, never 0.

import type {BriefAirport, Limit, NavlogFix} from '../flightplan/briefing.ts';

export const MISSING = '—';

/** True only when a limit is known and the plan is over it. */
export function overLimit(l: Limit | undefined): boolean {
  return l?.max !== undefined && l.planned > l.max;
}

/** Feet as a flight level: 35000 → "FL350". */
export function formatFl(ft?: number): string {
  if (ft === undefined) return MISSING;
  return `FL${String(Math.round(ft / 100)).padStart(3, '0')}`;
}

/** A fuel or weight quantity in the briefing's own unit: 4454 → "4,454 lb". */
export function formatQty(n: number | undefined, units: 'lb' | 'kg'): string {
  if (n === undefined) return MISSING;
  return `${Math.round(n).toLocaleString('en-US')} ${units}`;
}

/** Seconds as hours and minutes: 1800 → "0:30". */
export function formatDuration(s?: number): string {
  if (s === undefined) return MISSING;
  const m = Math.floor(s / 60);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

/** Unix ms as the UTC time: "0724Z". */
export function formatUtc(ms?: number): string {
  if (ms === undefined) return MISSING;
  const d = new Date(ms);
  return `${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}Z`;
}

/** A link only when it is https: (a source's PDF link is never followed otherwise). */
export function httpsUrl(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).protocol === 'https:' ? url : undefined;
  } catch {
    return undefined;
  }
}

const DEFAULT_TRANS_ALT_FT = 18000;

/**
 * A nav-log altitude: a flight level from the transition up, feet below it. Climb and cruise are set against
 * the origin's transition altitude. Descent is set against the destination's transition level (where altimeters
 * go back to local QNH), else its transition altitude.
 */
export function navAltitude(fix: Pick<NavlogFix, 'altitudeFt' | 'phase'>, origin: Pick<BriefAirport, 'transAltFt'>, dest: Pick<BriefAirport, 'transAltFt' | 'transLevelFl'>): string {
  const ft = fix.altitudeFt;
  if (ft === undefined) return MISSING;
  const destTrans = dest.transLevelFl !== undefined ? dest.transLevelFl * 100 : dest.transAltFt;
  const trans = (fix.phase === 'descent' ? destTrans : origin.transAltFt) ?? DEFAULT_TRANS_ALT_FT;
  return ft >= trans ? formatFl(ft) : Math.round(ft).toLocaleString('en-US');
}
