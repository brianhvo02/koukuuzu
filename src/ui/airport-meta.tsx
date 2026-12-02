// The airport panel's details from X-Plane's earth_aptmeta.dat, for an airport the Jeppesen folder
// says nothing about (or with no Jeppesen folder open): ident, region, position, elevation, and the
// transition altitude and level.

import type {AptMeta} from 'kyouyuu/xplane/aptmeta';
import {formatPosition} from '../nav/format.ts';

const feet = (n: number) => `${n.toLocaleString('en-US')} ft`;

/** 18000 → "FL180". */
const flightLevel = (ft: number) => `FL${String(Math.round(ft / 100)).padStart(3, '0')}`;

/** The transition altitude and level lines; "not given" for a null. */
export function TransitionLines({altitudeFt, levelFt}: {altitudeFt: number | null; levelFt: number | null}) {
  return (
    <p>
      Transition altitude {altitudeFt === null ? 'not given' : feet(altitudeFt)}
      <br />
      Transition level {levelFt === null ? 'not given' : flightLevel(levelFt)}
    </p>
  );
}

export function AirportMeta({icao, meta, cycle}: {icao: string; meta: AptMeta; cycle?: string}) {
  return (
    <section className="airport-details" aria-label="Airport details">
      <p>
        {icao}, region {meta.region}
        <br />
        Elevation {feet(meta.elevationFt)}
        <br />
        {formatPosition(meta.lat, meta.lon)}
      </p>
      <TransitionLines altitudeFt={meta.transitionAltitudeFt} levelFt={meta.transitionLevelFt} />
      {cycle && <p className="nav-cycle">X-Plane navigation data cycle {cycle}</p>}
    </section>
  );
}
