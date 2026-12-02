// X-Plane earth_awy.dat airways and earth_hold.dat holds, held in memory as map records.

import type {AirwaySegment} from 'kyouyuu/xplane/awy';
import {magneticToTrue} from 'kyouyuu/geo/magnetic';
import type {Hold as XpHold} from 'kyouyuu/xplane/hold';
import type {LatLon} from '../map/projection.ts';
import {holdKey, type Hold} from '../nav/hold.ts';
import type {NavAirwaySegment} from '../nav/navaid.ts';
import {declinationNow} from './declination.ts';

/** One NavAirwaySegment per name per segment (a segment shared by two airways appears under each), ident = the airway name; segments whose end isn't in the index are dropped. */
export function xplaneAirways(list: readonly AirwaySegment[], points: ReadonlyMap<string, LatLon>): NavAirwaySegment[] {
  const out: NavAirwaySegment[] = [];
  for (const s of list) {
    const from = points.get(`${s.from.ident}:${s.from.region}`);
    const to = points.get(`${s.to.ident}:${s.to.region}`);
    if (!from || !to) continue;
    for (const ident of s.names) out.push({ident, from, to, high: s.high});
  }
  return out;
}

/** Kōkūzu Hold records: lat/lon from the index, inboundMagnetic as written (0 → 360), inboundTrue = magneticToTrue(magnetic, declinationAt(fix)), legNm/legMinutes from the row (null → undefined), minFt/maxFt likewise; one per distinct pattern, as loadHolds dedupes today. */
export function xplaneHolds(list: readonly XpHold[], points: ReadonlyMap<string, LatLon>, declinationAt: (p: LatLon) => number = declinationNow): Hold[] {
  const seen = new Set<string>();
  const out: Hold[] = [];
  for (const x of list) {
    const at = points.get(`${x.ident}:${x.region}`);
    if (!at) continue;
    const h: Hold = {
      lat: at.lat,
      lon: at.lon,
      inboundMagnetic: x.inboundCourseDeg === 0 ? 360 : x.inboundCourseDeg,
      inboundTrue: magneticToTrue(x.inboundCourseDeg, declinationAt(at)),
      turn: x.turn,
      legNm: x.legDistanceNm ?? undefined,
      legMinutes: x.legTimeMin ?? undefined,
      minFt: x.minAltFt ?? undefined,
      maxFt: x.maxAltFt ?? undefined,
    };
    const key = holdKey(h);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(h);
  }
  return out;
}
