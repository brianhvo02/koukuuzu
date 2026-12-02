import {describe, expect, it} from 'vitest';
import {mapboxTileUrl, mercatorTilesOnScreen} from './mapbox.ts';
import {project} from './projection.ts';

describe('Mapbox raster tiles', () => {
  it('the tile URL: style, level, column, row, at twice the pixels, with the token', () => {
    expect(mapboxTileUrl('mapbox/outdoors-v12', 'pk.abc')({z: 9, row: 192, col: 150})).toBe('https://api.mapbox.com/styles/v1/mapbox/outdoors-v12/tiles/256/9/150/192@2x?access_token=pk.abc');
  });

  it('covers the screen with Web Mercator tiles about 256 px wide, each a single square placed from Mercator', () => {
    // 16 px per chart unit round 40.64°N 73.78°W: the world is 360·60·16 px wide, so level 10 tiles are about 256.
    const centre = {lat: 40.64, lon: -73.78};
    const view = {scale: 16, offsetX: 500, offsetY: 400, dpr: 1, fitScale: 16};
    const tiles = mercatorTilesOnScreen(centre, view, 1000, 800);
    expect(new Set(tiles.map((t) => t.z))).toEqual(new Set([10]));
    // JFK's tile at level 10: column from 180°W, row from the top by Mercator.
    const col = Math.floor(((-73.78 + 180) / 360) * 1024);
    const row = Math.floor(((1 - Math.asinh(Math.tan((40.64 * Math.PI) / 180)) / Math.PI) / 2) * 1024);
    const jfk = tiles.find((t) => t.col === col && t.row === row)!;
    expect(jfk).toBeDefined();
    // It is a square in chart units, placed with its north-west corner at the Mercator point of its row and column.
    expect(jfk.width).toBeCloseTo(jfk.height, 9);
    expect(jfk.width).toBeCloseTo((360 / 1024) * 60, 9);
    const north = (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / 1024))) * 180) / Math.PI;
    const west = -180 + (col * 360) / 1024;
    const corner = project(north, west, centre);
    expect(jfk.x).toBeCloseTo(corner.x, 6);
    expect(jfk.y).toBeCloseTo(corner.y, 6);
  });

  it('at a world view, low levels, columns wrapped across 180°, nothing past 85°', () => {
    const view = {scale: 0.05, offsetX: 500, offsetY: 400, dpr: 1, fitScale: 0.05};
    const tiles = mercatorTilesOnScreen({lat: 0, lon: 179}, view, 1000, 800);
    for (const t of tiles) {
      expect(t.col).toBeGreaterThanOrEqual(0);
      expect(t.col).toBeLessThan(2 ** t.z);
      expect(t.row).toBeGreaterThanOrEqual(0);
      expect(t.row).toBeLessThan(2 ** t.z);
      expect(t.width).toBeCloseTo(t.height, 9);
    }
  });

  it('asks for tiles no coarser than a minimum zoom when one is given', () => {
    const view = {scale: 0.02, offsetX: 500, offsetY: 400, dpr: 1, fitScale: 0.02};
    expect(Math.max(...mercatorTilesOnScreen({lat: 0, lon: 0}, view, 1000, 800).map((t) => t.z))).toBeLessThan(2);
    const tiles = mercatorTilesOnScreen({lat: 0, lon: 0}, view, 1000, 800, 2);
    expect(new Set(tiles.map((t) => t.z))).toEqual(new Set([2]));
    // The four rows, each of every column on screen.
    expect(tiles.length % 4).toBe(0);
  });

  it('covers a screen wider than the world, every copy of it', () => {
    // 432 px of world on a 1000 px screen: the world shows more than twice over.
    const view = {scale: 0.02, offsetX: 500, offsetY: 400, dpr: 1, fitScale: 0.02};
    const tiles = mercatorTilesOnScreen({lat: 0, lon: 0}, view, 1000, 800, 2);
    const spans = tiles.map((t) => [t.x * view.scale + view.offsetX, (t.x + t.width) * view.scale + view.offsetX] as const);
    for (let px = 0; px <= 1000; px += 10) expect(spans.some(([a, b]) => a <= px && px <= b)).toBe(true);
    for (const t of tiles) expect(t.col).toBeLessThan(4);
  });
});
