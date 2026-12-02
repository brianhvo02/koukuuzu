// Draws the ground under the map: sea, land shaded by the MORA grid, lakes, satellite or Mapbox
// imagery when chosen, country borders and the MORA figures.

import {moraAt, MORA_UNKNOWN} from '../nav/mora.ts';
import {toScreen, type View} from '../render/view.ts';
import {clipPolygon, clipPolyline, inside, labelledSquares, meets, moraFigure, type Box} from './base.ts';
import {tilesOnScreen, WORLD_LAT, type Tile, type TileImage} from './imagery.ts';
import {mercatorTilesOnScreen} from './mapbox.ts';
import type {MapColors} from './paint.ts';
import {flatX, flatY, lonScale, project, type LatLon} from './projection.ts';

/** Rings in chart units from the ground's centre, with their bounding boxes. */
interface Rings {
  rings: Float32Array[];
  boxes: Box[];
}

/** The ground under the map, in nautical miles from `centre` like the scene it goes with. */
export interface Ground {
  centre: LatLon;
  land: Rings;
  lakes: Rings;
  borders: Rings;
  /** The MORA grid as a 360 × 180 image (north up, west left) and the grid for the figures. */
  relief?: {image: CanvasImageSource; grid: Int16Array};
  /** EOX's satellite tiles, in a latitude-longitude grid like the map's, when chosen. */
  imagery?: TileSource;
  /** Mapbox's tiles, in Web Mercator, when chosen. */
  mapbox?: TileSource;
  /** Satellite infrared clouds (Web Mercator, already coloured and see-through), over the background and under the radar. */
  clouds?: TileSource;
  /** US radar tiles (Web Mercator), over the background at 60%, when switched on. */
  radar?: TileSource;
  /**
   * Paths clipped to an area round the screen, kept while the view stays in it at about the same
   * zoom. Canvas loses precision with coordinates far off screen (whole coastlines at an
   * airport's zoom), so nothing is drawn far beyond it.
   */
  cache?: {area: Box; scale: number; land: Path2D; lakes: Path2D; borders: Path2D};
}

function clippedPaths(ground: Ground, area: Box): {land: Path2D; lakes: Path2D; borders: Path2D} {
  const polygons = ({rings, boxes}: Rings) => {
    const path = new Path2D();
    rings.forEach((ring, i) => {
      if (!meets(boxes[i]!, area)) return;
      const r = inside(area, boxes[i]!) ? ring : clipPolygon(ring, area);
      for (let j = 0; j + 1 < r.length; j += 2) {
        if (j === 0) path.moveTo(r[0]!, r[1]!);
        else path.lineTo(r[j]!, r[j + 1]!);
      }
      if (r.length > 0) path.closePath();
    });
    return path;
  };
  const lines = new Path2D();
  ground.borders.rings.forEach((line, i) => {
    if (!meets(ground.borders.boxes[i]!, area)) return;
    for (const run of inside(area, ground.borders.boxes[i]!) ? [line] : clipPolyline(line, area)) {
      for (let j = 0; j + 1 < run.length; j += 2) {
        if (j === 0) lines.moveTo(run[0]!, run[1]!);
        else lines.lineTo(run[j]!, run[j + 1]!);
      }
    }
  });
  return {land: polygons(ground.land), lakes: polygons(ground.lakes), borders: lines};
}

/** An imagery tile, or a stand-in cropped from one above it, or undefined while none is loaded (the ground shows through). */
type TileSource = (tile: Tile) => TileImage<CanvasImageSource> | undefined;
/** An image's width in pixels (EOX's tiles are 256). */
const widthOf = (image: CanvasImageSource) => ('naturalWidth' in image ? image.naturalWidth : 'width' in image && typeof image.width === 'number' ? image.width : 256);

/** An image's height in pixels. */
const heightOf = (image: CanvasImageSource) => ('naturalHeight' in image ? image.naturalHeight : 'height' in image && typeof image.height === 'number' ? image.height : 256);

/**
 * Draws a source rectangle of an image into a box (chart units, in the current transform) that may
 * reach far off screen, as only its part over `area`: canvas loses precision with coordinates far out.
 */
function drawPartWithin(ctx: CanvasRenderingContext2D, image: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, box: Box, area: Box): void {
  const left = Math.max(box.x, area.x);
  const right = Math.min(box.x + box.width, area.x + area.width);
  const top = Math.max(box.y, area.y);
  const bottom = Math.min(box.y + box.height, area.y + area.height);
  if (right <= left || bottom <= top) return;
  const [kx, ky] = [sw / box.width, sh / box.height];
  ctx.drawImage(image, sx + (left - box.x) * kx, sy + (top - box.y) * ky, (right - left) * kx, (bottom - top) * ky, left, top, right - left, bottom - top);
}

/** Water, land shaded by MORA, lakes, satellite imagery when on, clouds and radar when on, borders, then the MORA figures once squares are big enough. */
export function paintGround(ctx: CanvasRenderingContext2D, ground: Ground, view: View, colors: MapColors, w: number, h: number): void {
  const {scale, offsetX, offsetY, dpr} = view;
  ctx.fillStyle = colors.sea;
  ctx.fillRect(0, 0, w, h);
  // What's on screen, in nautical miles, and the area round it the paths are clipped to.
  const visible = {x: -offsetX / scale, y: -offsetY / scale, width: w / scale, height: h / scale};
  let cache = ground.cache;
  if (!cache || !inside(cache.area, visible) || scale > cache.scale * 1.5) {
    const area = {x: visible.x - visible.width, y: visible.y - visible.height, width: 3 * visible.width, height: 3 * visible.height};
    cache = ground.cache = {area, scale, ...clippedPaths(ground, area)};
  }
  ctx.save();
  ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * offsetX, dpr * offsetY);
  if (view.bearing) {
    // Track-up: rotate the raster about the same point as the vectors. toScreen rotates about the
    // SCREEN-px pivot by −bearing; here we're in the chart-unit transform, so un-project the pivot
    // into it ((pivot − offset)/scale) and rotate about that by −bearing — pixel-identical to toScreen.
    const pivot = view.pivot ?? {x: 0, y: 0};
    const pivotX = (pivot.x - offsetX) / scale;
    const pivotY = (pivot.y - offsetY) / scale;
    ctx.translate(pivotX, pivotY);
    ctx.rotate(-view.bearing);
    ctx.translate(-pivotX, -pivotY);
  }
  ctx.fillStyle = colors.land;
  ctx.fill(cache.land);
  // The land's shading from the MORA grid: one equirectangular image of the world, three copies a
  // world apart, each drawn in latitude strips (Mercator stretches latitude, so one blit won't do).
  const world = ground.relief?.image;
  if (world) {
    ctx.save();
    ctx.clip(cache.land);
    ctx.imageSmoothingEnabled = true;
    const k = lonScale();
    const [iw, ih] = [widthOf(world), heightOf(world)];
    const pieces = 36;
    for (const shift of [-360, 0, 360]) {
      const x = flatX(-180 + shift, ground.centre);
      for (let i = 0; i < pieces; i++) {
        // Strips over the Mercator-safe range (±WORLD_LAT); the image is equirectangular, so source rows are linear in latitude.
        const latTop = WORLD_LAT - (i / pieces) * 2 * WORLD_LAT;
        const latBottom = WORLD_LAT - ((i + 1) / pieces) * 2 * WORLD_LAT;
        const y = flatY(latTop, ground.centre);
        const box = {x, y, width: 360 * k, height: flatY(latBottom, ground.centre) - y};
        drawPartWithin(ctx, world, 0, ((90 - latTop) / 180) * ih, iw, ((latTop - latBottom) / 180) * ih, box, cache.area);
      }
    }
    ctx.restore();
  }
  ctx.fillStyle = colors.sea;
  ctx.fill(cache.lakes);
  if (ground.imagery) {
    ctx.imageSmoothingEnabled = true;
    // WGS84 tiles: each drawn in latitude strips, since the Mercator map stretches latitude.
    for (const t of tilesOnScreen(ground.centre, view, w, h)) {
      const found = ground.imagery(t);
      if (!found) continue;
      const {image, crop} = found;
      const [pw, ph] = [widthOf(image), heightOf(image)];
      // Each strip of the tile (or of its part of a stand-in tile above it) at its own latitudes.
      for (const s of t.strips) {
        ctx.drawImage(image, crop.x * pw, (crop.y + s.top * crop.size) * ph, crop.size * pw, (s.bottom - s.top) * crop.size * ph, t.x, s.y, t.width, s.height);
      }
    }
  }
  if (ground.mapbox) {
    ctx.imageSmoothingEnabled = true;
    // Mapbox tiles are Web Mercator like the map: each a single square in chart units.
    for (const t of mercatorTilesOnScreen(ground.centre, view, w, h)) {
      const found = ground.mapbox(t);
      if (!found) continue;
      const {image, crop} = found;
      const [pw, ph] = [widthOf(image), heightOf(image)];
      ctx.drawImage(image, crop.x * pw, crop.y * ph, crop.size * pw, crop.size * ph, t.x, t.y, t.width, t.height);
    }
  }
  if (ground.clouds) {
    ctx.imageSmoothingEnabled = true;
    // Zoomed far out, at least zoom 2: a coarser tile would be one satellite's view across the whole world.
    for (const t of mercatorTilesOnScreen(ground.centre, view, w, h, 2)) {
      const found = ground.clouds(t);
      if (!found) continue;
      const {image, crop} = found;
      const [pw, ph] = [widthOf(image), heightOf(image)];
      ctx.drawImage(image, crop.x * pw, crop.y * ph, crop.size * pw, crop.size * ph, t.x, t.y, t.width, t.height);
    }
  }
  if (ground.radar) {
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.globalAlpha = 0.6;
    for (const t of mercatorTilesOnScreen(ground.centre, view, w, h)) {
      const found = ground.radar(t);
      if (!found) continue;
      const {image, crop} = found;
      const [pw, ph] = [widthOf(image), heightOf(image)];
      ctx.drawImage(image, crop.x * pw, crop.y * ph, crop.size * pw, crop.size * ph, t.x, t.y, t.width, t.height);
    }
    ctx.restore();
  }
  ctx.strokeStyle = colors.border;
  ctx.lineWidth = 0.8 / scale;
  ctx.stroke(cache.borders);
  ctx.restore();

  if (!ground.relief) return;
  ctx.fillStyle = colors.mora;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  for (const {lat, lon} of labelledSquares(ground.centre, view, w, h)) {
    const value = moraAt(ground.relief.grid, lat + 0.5, lon + 0.5);
    if (value === MORA_UNKNOWN) continue;
    const {large, small} = moraFigure(value);
    const p = project(lat + 0.5, lon + 0.5, ground.centre);
    const {x, y} = toScreen(p.x, p.y, view);
    ctx.font = `600 22px ${colors.font}`;
    const wl = ctx.measureText(large).width;
    ctx.font = `600 14px ${colors.font}`;
    const ws = ctx.measureText(small).width;
    ctx.font = `600 22px ${colors.font}`;
    ctx.fillText(large, x - (wl + ws) / 2, y + 8);
    ctx.font = `600 14px ${colors.font}`;
    ctx.fillText(small, x - (wl + ws) / 2 + wl + 1, y - 1);
  }
}
