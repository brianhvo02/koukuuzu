// Nearest-airport auto-select decision (pure). While connected and on the ground, when the ownship
// is near a different airport than the last-selected one and enough time has passed, returns that
// airport's ICAO to load its chart list; otherwise null. On the ground only (cruise must not
// auto-switch), and debounced so taxiing between close airports doesn't thrash the chart list. A
// manual airport choice is recorded as the previous selection too, so auto-select defers to it.

import type {NearAirport} from '../sim/nearest.ts';
import type {OwnshipSample} from '../sim/xplane.ts';

/** How near, in NM, an airport must be for auto-select to load its charts. */
export const AUTO_SELECT_NM = 5;
/** How long, in ms, after the last selection before auto-select may move to a different airport. */
export const AUTO_SELECT_DEBOUNCE_MS = 5000;

export function shouldAutoSelect(prev: {icao: string; at: number} | null, near: NearAirport | null, sample: OwnshipSample, now: number): string | null {
  if (!sample.onGround) return null;
  if (!near || near.distNm > AUTO_SELECT_NM) return null;
  if (prev && prev.icao === near.icao) return null;
  if (prev && now - prev.at < AUTO_SELECT_DEBOUNCE_MS) return null;
  return near.icao;
}
