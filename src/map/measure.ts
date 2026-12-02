// The map's measuring tool: the distance and initial true bearing between two points picked on the map.

import {bearingDeg, formatBearing} from '../flightplan/next-waypoint.ts';
import {distanceNm} from '../sim/nearest.ts';
import type {LatLon} from './projection.ts';

export interface Measurement {
  from: LatLon;
  to: LatLon;
}

/** Distance as it is read out: a tenth of a mile under 100 NM, whole miles beyond. */
export function formatMeasuredNm(nm: number): string {
  return nm < 99.95 ? nm.toFixed(1) : String(Math.round(nm));
}

/** "42.3 NM, 087° true"; a measurement with no length has no bearing. */
export function measureText(m: Measurement): string {
  const nm = distanceNm(m.from, m.to);
  if (nm < 0.05) return '0.0 NM';
  return `${formatMeasuredNm(nm)} NM, ${formatBearing(bearingDeg(m.from, m.to))}° true`;
}
