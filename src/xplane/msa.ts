// X-Plane's earth_msa.dat minimum sector altitudes, as circles around their reference point.

import type {Msa} from 'kyouyuu/xplane/msa';
import type {LatLon} from '../map/projection.ts';
import {distanceNm} from '../sim/nearest.ts';
import {declinationNow} from './declination.ts';

/** One airport's MSA: where it is centred, which north its bearings use, and its sectors (bearings from the fix, clockwise from fromDeg to toDeg, toDeg above fromDeg; one sector is the full circle). */
export interface MsaView {
  centre: LatLon;
  bearingRef: 'M' | 'T';
  /** Magnetic variation at the centre, degrees, east positive. */
  variation: number;
  sectors: {fromDeg: number; toDeg: number; altitudeFt: number; radiusNm: number}[];
}

/** MSA records for one airport: every Msa whose airport is icao. Each sector's altitude applies from the previous sector's bearing clockwise to its own bearing (the first sector starts at the last one's bearing), measured outward from the fix; one sector is a full circle. Variation comes from `declinationAt` (the World Magnetic Model today by default). A reference point missing from `points` leaves its MSA out. */
export function msaFor(icao: string, list: readonly Msa[], points: ReadonlyMap<string, LatLon>, declinationAt: (p: LatLon) => number = declinationNow): MsaView[] {
  const views: MsaView[] = [];
  for (const m of list) {
    if (m.airport !== icao) continue;
    const centre = points.get(`${m.ident}:${m.region}`);
    if (!centre) continue;
    const sectors = m.sectors.map((s, i) => {
      const toOwn = s.bearingDeg % 360;
      const fromDeg = m.sectors[(i + m.sectors.length - 1) % m.sectors.length]!.bearingDeg % 360;
      let toDeg = toOwn;
      while (toDeg <= fromDeg) toDeg += 360;
      return {fromDeg, toDeg, altitudeFt: s.altitudeFt, radiusNm: s.radiusNm};
    });
    views.push({centre, bearingRef: m.bearingRef, variation: declinationAt(centre), sectors});
  }
  return views;
}

/** The MSAs worth drawing around a map centre: those centred within radiusNm of it, leaving out any with no sectors (the painter needs one). */
export function msaAround(views: readonly MsaView[], centre: LatLon, radiusNm: number): MsaView[] {
  return views.filter((v) => v.sectors.length > 0 && distanceNm(v.centre, centre) <= radiusNm);
}
