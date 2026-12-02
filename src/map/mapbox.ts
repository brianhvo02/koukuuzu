// Mapbox raster tiles under the map, when the viewer has given their own access token (kept in
// their browser). Mapbox's tiles are Web Mercator and so is the map, so each tile is a square in
// chart units placed directly from its Mercator row and column — no reprojection.

import type {View} from '../render/view.ts';
import type {Tile} from './imagery.ts';
import {flatX, flatY, latAtY, lonAtX, type LatLon} from './projection.ts';

/** `dark` stands in for `outdoors` when the interface is dark. */
export const MAPBOX_STYLES = {outdoors: 'mapbox/outdoors-v12', dark: 'mapbox/dark-v11', satellite: 'mapbox/satellite-v9'} as const;
export const MAPBOX_CREDIT = '© Mapbox © OpenStreetMap';

/** Mapbox's Static Tiles API: 256-unit tiles at twice the pixels. */
export function mapboxTileUrl(style: string, token: string): (tile: Tile) => string {
  return ({z, row, col}) => `https://api.mapbox.com/styles/v1/${style}/tiles/256/${z}/${col}/${row}@2x?access_token=${encodeURIComponent(token)}`;
}

const RAD = Math.PI / 180;
const MAX_LAT = 85.0511287798;
/** Web Mercator: the latitude of a row edge at level z. */
const latOfRow = (y: number, z: number) => Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) / RAD;
const rowOfLat = (lat: number, z: number) => ((1 - Math.asinh(Math.tan(Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * RAD)) / Math.PI) / 2) * 2 ** z;

/** The tiles that cover the screen, each a square (chart units) placed by its Mercator row and column. */
/** `minZoom` asks for smaller tiles than the view's when zoomed far out (a layer whose single world tile would be wrong). */
export function mercatorTilesOnScreen(centre: LatLon, view: View, width: number, height: number, minZoom = 0): (Tile & {x: number; y: number; width: number; height: number})[] {
  // The level whose tiles are nearest 256 px wide on screen (they come at twice that, so stay sharp).
  // The whole world is 360·60 chart units wide, split into 2^z tiles.
  const z = Math.max(minZoom, Math.min(20, Math.round(Math.log2((360 * 60 * view.scale) / 256))));
  const n = 2 ** z;
  const lonAt = (px: number) => lonAtX((px - view.offsetX) / view.scale, centre);
  const latAt = (py: number) => latAtY((py - view.offsetY) / view.scale, centre);
  // Track-up: select over the rotated viewport's axis-aligned bounds (w' × h', centred), else the
  // rotated corners go blank. At bearing 0 these are exactly [0,width] × [0,height] — the same tiles.
  const b = view.bearing ?? 0;
  const [hw, hh] = [(width * Math.abs(Math.cos(b)) + height * Math.abs(Math.sin(b))) / 2, (width * Math.abs(Math.sin(b)) + height * Math.abs(Math.cos(b))) / 2];
  const [left, right, top, bottom] = [width / 2 - hw, width / 2 + hw, height / 2 - hh, height / 2 + hh];
  const rows = [Math.max(0, Math.floor(rowOfLat(latAt(top), z))), Math.min(n - 1, Math.floor(rowOfLat(latAt(bottom), z)))] as const;
  const cols = [Math.floor(((lonAt(left) + 180) / 360) * n), Math.floor(((lonAt(right) + 180) / 360) * n)] as const;
  // A tile is square in Mercator: the same side (chart units) across and down.
  const side = (360 / n) * 60;
  const out: (Tile & {x: number; y: number; width: number; height: number})[] = [];
  for (let row = rows[0]; row <= rows[1]; row++) {
    const y = flatY(latOfRow(row, z), centre);
    // Zoomed far out the world can show more than once across the screen: each copy gets its tiles (at most four copies).
    for (let c = cols[0]; c <= cols[1] && c - cols[0] < 4 * n; c++) {
      const west = -180 + (c * 360) / n;
      out.push({z, row, col: ((c % n) + n) % n, x: flatX(west, centre), y, width: side, height: side});
    }
  }
  return out;
}
