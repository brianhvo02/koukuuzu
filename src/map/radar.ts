// US radar: NOAA's NEXRAD composite reflectivity as Web Mercator tiles from the Iowa Environmental Mesonet (public, no
// key, cross-origin allowed). The 5-minute bucket in the query asks for fresh tiles as the mosaic is updated.

import type {Tile} from './imagery.ts';

export const RADAR_CREDIT = 'Radar: NOAA via Iowa Environmental Mesonet';
const BUCKET_MS = 5 * 60_000;

/** Which 5-minute slot a time falls in: tiles are asked for afresh when it changes. */
export function radarBucket(now: number): number {
  return Math.floor(now / BUCKET_MS);
}

/** The radar tile at a zoom, column and row (x is the column, y the row, as in any slippy map). */
export function radarTileUrl({z, row, col}: Tile, bucket: number): string {
  return `https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913/${z}/${col}/${row}.png?b=${bucket}`;
}
