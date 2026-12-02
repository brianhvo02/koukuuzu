export interface NearAirport {
  icao: string;
  lat: number;
  lon: number;
  distNm: number;
}

const RAD = Math.PI / 180;

/** Mean Earth radius in NM (6,371 km), the same figure the shared package's distance uses. */
const EARTH_RADIUS_NM = 3440.065;

/**
 * Great-circle distance in NM between two points (haversine). True at any range: a measured line or a
 * route leg can cross an ocean, where a flat-map shortcut reads several percent long.
 */
export function distanceNm(a: {lat: number; lon: number}, b: {lat: number; lon: number}): number {
  const dLat = (b.lat - a.lat) * RAD;
  const dLon = (b.lon - a.lon) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_NM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The airport nearest `pos` within `maxNm`, or null if none is that close. */
export function nearestOf(airports: readonly {icao: string; lat: number; lon: number}[], pos: {lat: number; lon: number}, maxNm: number): NearAirport | null {
  let best: NearAirport | null = null;
  for (const a of airports) {
    const distNm = distanceNm(pos, a);
    if (distNm <= maxNm && (!best || distNm < best.distNm)) best = {icao: a.icao, lat: a.lat, lon: a.lon, distNm};
  }
  return best;
}
