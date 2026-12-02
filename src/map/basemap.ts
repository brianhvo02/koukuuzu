// The land, lakes and country borders under the map, from Natural Earth's public-domain 1:50m
// data (naturalearthdata.com). scripts/basemap.ts writes public/basemap.json from the GeoJSON;
// the navigation database has no coastlines.
//
// Each ring is stored as whole thousandths of a degree: its first longitude and latitude,
// then the steps from each point to the next.

export interface EncodedBasemap {
  land: number[][];
  lakes: number[][];
  borders: number[][];
}

/** Rings as flat lon, lat pairs in degrees. Land and lakes are closed rings; borders are lines. */
export interface Basemap {
  land: Float64Array[];
  lakes: Float64Array[];
  borders: Float64Array[];
}

const UNIT = 1000;

export function encodeRings(rings: readonly (readonly (readonly number[])[])[]): number[][] {
  return rings.map((ring) => {
    const out: number[] = [];
    let [px, py] = [0, 0];
    for (const [lon, lat] of ring) {
      const [x, y] = [Math.round(lon! * UNIT), Math.round(lat! * UNIT)];
      out.push(x - px, y - py);
      [px, py] = [x, y];
    }
    return out;
  });
}

function decodeRings(rings: readonly (readonly number[])[]): Float64Array[] {
  return rings.map((ring) => {
    const out = new Float64Array(ring.length);
    let [x, y] = [0, 0];
    for (let i = 0; i + 1 < ring.length; i += 2) {
      x += ring[i]!;
      y += ring[i + 1]!;
      out[i] = x / UNIT;
      out[i + 1] = y / UNIT;
    }
    return out;
  });
}

export function decodeBasemap(encoded: EncodedBasemap): Basemap {
  return {land: decodeRings(encoded.land), lakes: decodeRings(encoded.lakes), borders: decodeRings(encoded.borders)};
}

interface Feature {
  geometry: {type: string; coordinates: unknown} | null;
}

/** The rings and lines of GeoJSON features, leaving out points that round onto the one before. */
export function ringsOf(features: readonly Feature[]): number[][][] {
  const out: number[][][] = [];
  const add = (ring: number[][]) => {
    const kept = ring.filter((p, i) => i === 0 || Math.round(p[0]! * UNIT) !== Math.round(ring[i - 1]![0]! * UNIT) || Math.round(p[1]! * UNIT) !== Math.round(ring[i - 1]![1]! * UNIT));
    if (kept.length >= 2) out.push(kept);
  };
  for (const {geometry} of features) {
    if (!geometry) continue;
    const c = geometry.coordinates as number[][][][];
    if (geometry.type === 'Polygon') (c as unknown as number[][][]).forEach(add);
    else if (geometry.type === 'MultiPolygon') c.forEach((polygon) => polygon.forEach(add));
    else if (geometry.type === 'LineString') add(c as unknown as number[][]);
    else if (geometry.type === 'MultiLineString') (c as unknown as number[][][]).forEach(add);
  }
  return out;
}
