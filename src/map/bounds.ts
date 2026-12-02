import type {LatLon} from './projection.ts';

export interface Bounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

/** Whether a box reaches within `radiusNm` of `centre` (a box test; bounds may cross 180°). */
export function boundsReach(bounds: Bounds, centre: LatLon, radiusNm: number): boolean {
  const dLat = radiusNm / 60;
  const dLon = Math.min(180, radiusNm / (60 * Math.max(0.01, Math.cos((centre.lat * Math.PI) / 180))));
  if (bounds.south > centre.lat + dLat || bounds.north < centre.lat - dLat) return false;
  const width = (((bounds.east - bounds.west) % 360) + 360) % 360;
  const from = (((centre.lon - dLon - bounds.west) % 360) + 360) % 360;
  return from <= width || from >= 360 - 2 * dLon;
}
