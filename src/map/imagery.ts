// Satellite imagery under the map: EOX's Sentinel-2 cloudless mosaic (s2maps.eu), free for
// non-commercial use under CC BY-NC-SA 4.0 with the credit below. Its WGS84 tiles are a plain
// latitude-longitude grid (level z has 2^(z+1) × 2^z tiles of 180/2^z degrees, rows from 90°N
// and columns from 180°W); the map is Mercator, so each tile is drawn in horizontal strips, each
// placed by the Mercator latitudes of its edges.

import type {View} from '../render/view.ts';
import {flatX, flatY, latAtY, lonAtX, lonScale, pxPerNm, type LatLon} from './projection.ts';

export const IMAGERY_CREDIT = 'Sentinel-2 cloudless – s2maps.eu by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2025)';
/** The latitude Web Mercator reaches to; beyond it the projection runs away and there is no land anyway. */
export const WORLD_LAT = 85.0511287798;
const LAYER = 's2cloudless-2025';
/** The deepest level worth asking for: the data is 10 m, tiles there are about 5 m a pixel. */
const MAX_LEVEL = 15;

export interface Tile {
  z: number;
  row: number;
  col: number;
}

export function tileUrl({z, row, col}: Tile): string {
  return `https://tiles.maps.eox.at/wmts/1.0.0/${LAYER}/default/WGS84/${z}/${row}/${col}.jpg`;
}

/** A piece of a tile: its box top (chart units) and height, and its top and bottom as fractions of the tile's height. */
interface Strip {
  y: number;
  height: number;
  top: number;
  bottom: number;
}

/** The tiles that cover the screen, each with its column's box (x, width, chart units) and its strips. */
export function tilesOnScreen(centre: LatLon, view: View, width: number, height: number): (Tile & {x: number; width: number; strips: Strip[]})[] {
  const k = lonScale();
  // The level whose tiles are about 256 px tall on screen near the centre (a degree of latitude is
  // 60 NM of ground, which pxPerNm turns into on-screen pixels at this latitude).
  const z = Math.max(0, Math.min(MAX_LEVEL, Math.ceil(Math.log2((180 * 60 * pxPerNm(view.scale, centre)) / 256))));
  const size = 180 / 2 ** z;
  const lonAt = (px: number) => lonAtX((px - view.offsetX) / view.scale, centre);
  const latAt = (py: number) => latAtY((py - view.offsetY) / view.scale, centre);
  // Track-up: the visible area is a rotated rect, so select over its axis-aligned bounds (w' × h',
  // centred) or corners go blank. At bearing 0 these are exactly [0,width] × [0,height] — same tiles.
  const b = view.bearing ?? 0;
  const [hw, hh] = [(width * Math.abs(Math.cos(b)) + height * Math.abs(Math.sin(b))) / 2, (width * Math.abs(Math.sin(b)) + height * Math.abs(Math.cos(b))) / 2];
  const [left, right, top, bottom] = [width / 2 - hw, width / 2 + hw, height / 2 - hh, height / 2 + hh];
  const rows = [Math.max(0, Math.floor((90 - latAt(top)) / size)), Math.min(2 ** z - 1, Math.floor((90 - latAt(bottom)) / size))] as const;
  const cols = [Math.floor((lonAt(left) + 180) / size), Math.floor((lonAt(right) + 180) / size)] as const;
  const columns = 2 ** (z + 1);
  // A WGS84 tile is linear in latitude, the Mercator map is not: low levels bend most, so more strips there.
  const pieces = z < 3 ? 8 : z < 6 ? 4 : 1;
  const out: (Tile & {x: number; width: number; strips: Strip[]})[] = [];
  for (let row = rows[0]; row <= rows[1]; row++) {
    const north = 90 - row * size;
    // Strips are clamped to the Mercator-safe range: the polar tiles reach 90°, where the map runs away.
    const strips: Strip[] = [];
    for (let i = 0; i < pieces; i++) {
      const latTop = Math.min(WORLD_LAT, north - (i / pieces) * size);
      const latBottom = Math.max(-WORLD_LAT, north - ((i + 1) / pieces) * size);
      if (!(latTop > latBottom)) continue;
      const y = flatY(latTop, centre);
      // The source is linear in latitude, so the clamped latitudes give the fractions of the tile to sample.
      strips.push({y, height: flatY(latBottom, centre) - y, top: (north - latTop) / size, bottom: (north - latBottom) / size});
    }
    // A tile wholly beyond the safe range has nothing to draw (or to fetch).
    if (strips.length === 0) continue;
    for (let c = cols[0]; c <= cols[1] && c - cols[0] < columns; c++) {
      const west = -180 + c * size;
      out.push({z, row, col: ((c % columns) + columns) % columns, x: flatX(west, centre), width: size * k, strips});
    }
  }
  return out;
}

/**
 * Why a load failed, as far as the loader can tell: a server error or the network may pass soon ('transient'); a load
 * given up for taking too long may too, and says nothing of the server ('timeout'); a refusal (a 4xx) or an address
 * naming no tile won't ('lasting'). Unsaid counts as transient.
 */
export type LoadFailure = 'transient' | 'timeout' | 'lasting';

/**
 * Starts loading an image and returns a way to cancel it (a cancelled load calls neither path). A failure may say how
 * long the server asked to be left alone (`after`, ms, from a Retry-After).
 */
export interface TileLoader<I> {
  start(url: string, loaded: (image: I) => void, failed: (why?: LoadFailure, after?: number) => void): () => void;
}

/** A tile to draw: its own image, or a loaded tile above it with the part (fractions of its width) standing in. */
export interface TileImage<I> {
  image: I;
  crop: {x: number; y: number; size: number};
}

/**
 * When a failed tile is asked for again (ms): after each of `soon` in turn for transient failures in a row; after those,
 * or for a lasting failure, after `later`. A server's Retry-After lengthens a wait up to `later`. A tile's first
 * `timeouts` loads given up (failures between them don't reset the count) wait the current step without using it up;
 * past those a timeout counts as a transient failure. Both counts last as long as the tile's entry: a tile that loads
 * isn't loaded again, and one let go starts afresh. Each
 * wait is spread by up to `jitter` (a fraction) either way, so tiles that failed together aren't asked again together.
 * With `wake` (the default) a timer wakes the map when a wait is up; without, the next frame after asks.
 */
export interface RetryPolicy {
  soon: readonly number[];
  later: number;
  timeouts?: number;
  jitter?: number;
  wake?: boolean;
}

interface Entry<I> {
  image?: I;
  cancel?: () => void;
  /** Failed: asked for again once this time has come. */
  retryAt?: number;
  /** Transient failures in a row (a cancelled load is none). */
  failures: number;
  /** Timeouts in a row not counted as failures. */
  timeouts: number;
  /** Asked for since the last settle(). */
  wanted: boolean;
  /** Asked for by the last frame (wanted, as it was at the last settle()). */
  lastWanted?: boolean;
}

/** A failed tile waits 5 seconds and is asked for again by the next frame after (EOX's imagery). */
const RETRY: RetryPolicy = {soon: [], later: 5000, wake: false};
/** How many levels up a stand-in may come from. */
const STAND_IN_LEVELS = 6;

/**
 * Imagery tiles: each asked for once and kept, the ones drawn longest ago let go beyond `limit`.
 * After each frame settle() cancels the loads of tiles that frame didn't ask for, so zooming
 * through levels doesn't leave the tiles now on screen queued behind ones no longer needed;
 * a tile that failed is asked for again after a pause (`retry`); and while a tile loads, the nearest
 * loaded tile above it stands in.
 */
export class TileCache<I> {
  private readonly entries = new Map<string, Entry<I>>();
  private readonly loader: TileLoader<I>;
  private readonly changed: () => void;
  private readonly now: () => number;
  private readonly limit: number;
  private readonly urlOf: (tile: Tile) => string;
  private readonly retry: RetryPolicy;
  private readonly random: () => number;
  /** The one timer that wakes the map for the soonest retry due. */
  private wake?: {at: number; timer: ReturnType<typeof setTimeout>};

  /** `urlOf` names a tile (EOX's by default); tiles a level up are its parents, as in any z/row/column scheme. */
  constructor(loader: TileLoader<I>, changed: () => void, now: () => number = () => Date.now(), limit = 400, urlOf: (tile: Tile) => string = tileUrl, retry: RetryPolicy = RETRY, random: () => number = Math.random) {
    this.loader = loader;
    this.changed = changed;
    this.now = now;
    this.limit = limit;
    this.urlOf = urlOf;
    this.retry = retry;
    this.random = random;
  }

  get(tile: Tile): TileImage<I> | undefined {
    const url = this.urlOf(tile);
    let entry = this.entries.get(url);
    if (!entry) {
      entry = {failures: 0, timeouts: 0, wanted: true};
      this.entries.set(url, entry);
      this.load(url, entry);
    } else if (entry.retryAt !== undefined && this.now() >= entry.retryAt) {
      this.load(url, entry);
    } else if (entry.retryAt !== undefined && !entry.wanted && !entry.lastWanted && this.retry.wake !== false) {
      // Back on screen with its wait not yet up: the timer, set only for tiles drawn, wakes the map for it again.
      this.wakeBy(entry.retryAt);
    }
    entry.wanted = true;
    if (entry.image !== undefined) {
      this.used(url, entry);
      return {image: entry.image, crop: {x: 0, y: 0, size: 1}};
    }
    for (let up = 1; up <= Math.min(STAND_IN_LEVELS, tile.z); up++) {
      const n = 2 ** up;
      // Spread first: whatever else the tile carries for `urlOf` (a layer's own fields) goes up with it.
      const aboveUrl = this.urlOf({...tile, z: tile.z - up, row: Math.floor(tile.row / n), col: Math.floor(tile.col / n)});
      const above = this.entries.get(aboveUrl);
      if (above?.image !== undefined) {
        this.used(aboveUrl, above);
        return {image: above.image, crop: {x: (tile.col % n) / n, y: (tile.row % n) / n, size: 1 / n}};
      }
    }
    return undefined;
  }

  /** Counts a tile as drawn this frame (itself or as a stand-in): most recently drawn last, so the oldest are let go first. */
  private used(url: string, entry: Entry<I>): void {
    entry.wanted = true;
    this.entries.delete(url);
    this.entries.set(url, entry);
  }

  /** Starts (or starts again) a tile's load; a failure sets when it is asked for again. */
  private load(url: string, entry: Entry<I>): void {
    entry.retryAt = undefined;
    // Whether the load has answered: a loader may answer inside start, before its cancel is returned.
    let answered = false;
    const cancel = this.loader.start(
      url,
      (image) => {
        answered = true;
        entry.image = image;
        entry.cancel = undefined;
        this.trim();
        this.changed();
      },
      (why, after) => {
        answered = true;
        entry.cancel = undefined;
        entry.retryAt = this.now() + this.waitAfter(entry, why, after);
        if (this.retry.wake !== false) this.wakeBy(entry.retryAt);
      },
    );
    if (!answered) entry.cancel = cancel;
  }

  /** How long a tile waits after a failure, counting it. */
  private waitAfter(entry: Entry<I>, why: LoadFailure | undefined, after: number | undefined): number {
    const {soon, later, timeouts = 0, jitter = 0} = this.retry;
    let step: number | undefined;
    if (why === 'timeout' && entry.timeouts < timeouts) {
      // Slow, not refused: the current step again, the quick retries kept for failures.
      entry.timeouts++;
      step = soon[entry.failures];
    } else if (why !== 'lasting') {
      step = soon[entry.failures];
      entry.failures++;
    }
    // Whole milliseconds, so the timer isn't woken a fraction early with the wait not yet up.
    const wait = Math.round((step ?? later) * (1 + jitter * (2 * this.random() - 1)));
    return after === undefined ? wait : Math.max(wait, Math.min(after, later));
  }

  /** Wakes the map (a change) by `at`: one timer for every retry, set for the soonest. */
  private wakeBy(at: number): void {
    if (this.wake && this.wake.at <= at) return;
    if (this.wake) clearTimeout(this.wake.timer);
    const timer = setTimeout(() => {
      this.wake = undefined;
      this.rearm();
      // The frame this draws asks again for the tiles due that are still on screen.
      this.changed();
    }, Math.max(0, at - this.now()));
    this.wake = {at, timer};
  }

  /** Sets the timer afresh for the soonest retry not yet due of a tile still drawn, or none. */
  private rearm(): void {
    this.dispose();
    if (this.retry.wake === false) return;
    const now = this.now();
    let next = Infinity;
    for (const entry of this.entries.values()) if ((entry.wanted || entry.lastWanted) && entry.retryAt !== undefined && entry.retryAt > now) next = Math.min(next, entry.retryAt);
    if (next < Infinity) this.wakeBy(next);
  }

  /** Stops the retry timer (the cache's images stay). */
  dispose(): void {
    if (this.wake) clearTimeout(this.wake.timer);
    this.wake = undefined;
  }

  /** A tile's image already loaded under `url`, without asking for it; one found counts as drawn (a stand-in). */
  peek(url: string): I | undefined {
    const entry = this.entries.get(url);
    if (entry?.image === undefined) return undefined;
    this.used(url, entry);
    return entry.image;
  }

  /**
   * After a frame: cancels loads it didn't ask for, and starts counting afresh. A failed tile it didn't ask for wakes no
   * one; it keeps its wait (so a tile crossing in and out of view isn't asked again early) and is let go once that is
   * up, to start afresh if it comes back.
   */
  settle(): void {
    const now = this.now();
    let left = false;
    for (const [url, entry] of this.entries) {
      if (!entry.wanted && entry.cancel) {
        entry.cancel();
        this.entries.delete(url);
      } else if (!entry.wanted && entry.retryAt !== undefined) {
        if (now >= entry.retryAt) this.entries.delete(url);
        else left ||= entry.lastWanted === true;
      }
      entry.lastWanted = entry.wanted;
      entry.wanted = false;
    }
    // A tile that left may have been the one the timer was set for.
    if (left && this.wake) this.rearm();
  }

  private trim(): void {
    let loaded = [...this.entries.values()].filter((e) => e.image !== undefined).length;
    for (const [url, entry] of this.entries) {
      if (loaded <= this.limit) break;
      if (entry.image === undefined) continue;
      this.entries.delete(url);
      loaded--;
    }
  }
}
