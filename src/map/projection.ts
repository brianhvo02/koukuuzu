// The map's projection: constant-R Web Mercator, anchored at the equator and recentred on the
// selected airport. x grows east and y south, in equatorial chart units (nautical miles at the
// equator). The projection is conformal: at latitude φ a chart unit is cos φ nautical miles of
// ground either way, so shapes keep their proportions. R does not vary with the centre, so
// recentring the map is a pure translation and panning never jumps.

export interface LatLon {
  lat: number;
  lon: number;
}

const RAD = Math.PI / 180;
/** Nautical miles per radian. Constant (not scaled by the centre's latitude) so recentring is a pure translation. */
const R = 60 * (180 / Math.PI);
/** The Mercator northing of a latitude, in radians (the inverse of `latAtY`'s core). */
const merc = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2));

export function project(lat: number, lon: number, centre: LatLon): {x: number; y: number} {
  let dLon = lon - centre.lon;
  if (dLon > 180) dLon -= 360;
  if (dLon < -180) dLon += 360;
  // The + 0 turns a -0 at the centre into +0, as the old projection did.
  return {x: dLon * 60 + 0, y: -R * (merc(lat) - merc(centre.lat)) + 0};
}

/** Chart units of x per degree of longitude: 60, the same at every latitude under constant-R Mercator. */
export function lonScale(): number {
  return 60;
}

/** x of a longitude in chart units from the centre, with no wrap at the antimeridian (for a world copy shifted by hand). */
export function flatX(lon: number, centre: LatLon): number {
  return (lon - centre.lon) * 60;
}

/** y of a latitude in chart units from the centre (y south), by the Mercator northing. */
export function flatY(lat: number, centre: LatLon): number {
  return -R * (merc(lat) - merc(centre.lat));
}

/**
 * Points that belong together (a flight plan, a procedure) placed as one piece, so a line through
 * them never jumps across the world at the date line. Each longitude runs on from the one before it,
 * the short way (past ±180 if need be), and the whole piece then moves by whole turns to the copy of
 * the world nearest the centre. Away from the date line this is the same as `project`.
 */
export function projectWhole(points: readonly LatLon[], centre: LatLon): {x: number; y: number}[] {
  if (points.length === 0) return [];
  // Whole turns added to each point's own longitude, so a point keeps its exact value plus a multiple of 360.
  const turns: number[] = [];
  let prev = points[0]!.lon;
  for (const p of points) {
    const step = p.lon - prev;
    prev += step - 360 * Math.round(step / 360);
    turns.push(Math.round((prev - p.lon) / 360));
  }
  const lons = points.map((p, i) => p.lon + 360 * turns[i]!);
  const shift = Math.round((centre.lon - (Math.min(...lons) + Math.max(...lons)) / 2) / 360);
  return points.map((p, i) => ({x: (p.lon - centre.lon + 360 * (turns[i]! + shift)) * 60 + 0, y: flatY(p.lat, centre) + 0}));
}

/** The longitude at x chart units from the centre, unwrapped. */
export function lonAtX(x: number, centre: LatLon): number {
  return centre.lon + x / 60;
}

/** The latitude at y chart units from the centre, inverting the Mercator northing. */
export function latAtY(y: number, centre: LatLon): number {
  return (2 * Math.atan(Math.exp(merc(centre.lat) - y / R)) - Math.PI / 2) / RAD;
}

/** The point at x, y (chart units from `centre`, x east, y south); longitudes within ±180°. */
export function unproject(x: number, y: number, centre: LatLon): LatLon {
  const lon = centre.lon + x / 60;
  return {lat: latAtY(y, centre), lon: ((((lon + 180) % 360) + 360) % 360) - 180};
}

/**
 * CSS pixels per nautical mile of ground at the centre's latitude. `view.scale` is pixels per
 * equatorial chart unit, and a chart unit is cos(lat) nautical miles of ground there, so the
 * ground scale is larger by 1/cos(lat). Detail and zoom limits are judged in ground miles.
 */
export function pxPerNm(scale: number, centre: LatLon): number {
  return scale / Math.cos(centre.lat * RAD);
}
