// The satellite clouds as map tiles: each fetched once, recoloured once onto the clouds scale into a canvas the tile cache
// keeps (so a frame only draws), from the satellites that see it best. Where two disks meet, both are drawn for a few
// degrees either side, each faded across the boundary (their weights baked into the tile), so the seam is a blend; each
// image also fades out from 60 to 70 degrees of its satellite's sub-point, and across a seam the other fills in. GIBS
// stops at zoom 6, so a deeper map tile is drawn from its zoom-6 parent enlarged; EUMETSAT's WMS is asked at the map's
// zoom up to zoom 8. A tile not loaded (still coming, failed or cancelled) is drawn meanwhile from its nearest loaded
// ancestor, at its time or else the previous one; one a server error failed is asked for again after 5, 15 and 45 seconds
// (each spread 20%), then 10 minutes, a timer waking the map.

import {recolour, type CloudSource} from './cloud-colour.ts';
import {TileCache, type RetryPolicy, type Tile, type TileImage, type TileLoader} from './imagery.ts';
import {blendShare, featherWeight, GIBS_MAX_ZOOM, GIBS_PROBE_HEADER, gibsSlotFallback, limbFadeOfCos, SATELLITES, satellitesFor, satelliteTileUrl, type SatId} from './satellite.ts';

/** Meteosat's pixels (1–2 km) are already coarser than a zoom-8 tile's (0.6 km): no need to ask EUMETSAT closer. */
export const METEOSAT_MAX_ZOOM = 8;
const SIZE = 256;
const SLOT_MS = 600_000;
const WORLD_M = 20037508.342789244;
const GIBS_HOST = 'gibs.earthdata.nasa.gov';
/** How long a probe may take before it is given up (its layers fall back), not left to block them. */
const PROBE_TIMEOUT_MS = 15_000;
/**
 * How long a tile may take from its answer's headers before it is given up (a timeout, so asked for again soon). Counted
 * from the headers, not the start: a load may wait its turn behind the browser's few connections to a host.
 */
const LOAD_TIMEOUT_MS = 30_000;
/** How long a tile may wait for its answer's headers at all (queued and asked) before it is given up the same way. */
const HEADERS_TIMEOUT_MS = 60_000;
/** The coarsest zoom the clouds draw (paint-ground's), so the coarsest a stand-in comes from. */
export const CLOUDS_MIN_ZOOM = 2;
/**
 * A tile a server error or the network failed is asked for again after 5, 15 and 45 seconds, then after the 10-minute
 * slot; a refused one (a 4xx) waits that long at once; a timer wakes the map for each. A tile's first 3 timeouts wait the
 * current step without using it up (slow, not refused); a Retry-After lengthens a wait up to 10 minutes; each wait is
 * spread 20% either way. Per tile, and only while it is on screen.
 */
const CLOUD_RETRY: RetryPolicy = {soon: [5000, 15_000, 45_000], later: SLOT_MS, timeouts: 3, jitter: 0.2};

/** The image time of each satellite's tiles (GIBS layers publish at their own pace; both Meteosat layers share an hour). */
export type CloudTimes = Partial<Record<SatId, string>>;

export type GibsSat = 'goes-east' | 'goes-west' | 'himawari';
export const GIBS_SATS: readonly GibsSat[] = ['goes-east', 'goes-west', 'himawari'];

type Canvas = HTMLCanvasElement | OffscreenCanvas;

/** A GIBS image time rounded down to its 10-minute slot, or undefined if it isn't a time. */
export function gibsSlot(iso: string): string | undefined {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return undefined;
  return new Date(Math.floor(ms / SLOT_MS) * SLOT_MS).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** The URL of a GIBS layer's probe: its whole-world tile at time `default`, whose header names the newest image. */
export function gibsProbeUrl(sat: GibsSat): string {
  return satelliteTileUrl({z: 0, row: 0, col: 0}, sat, {gibs: 'default', meteosat: ''});
}

/**
 * The newest published 10-minute slot of each GIBS layer, from a HEAD of its probe tile (only these `default` requests are
 * read, never a tile's: those echo the time they were asked for). A layer whose probe fails, says nothing, or hasn't
 * answered in 15 seconds (or by the caller's abort) is left out.
 */
export async function probeGibsTimes(fetchFn: typeof fetch, signal?: AbortSignal): Promise<Partial<Record<GibsSat, string>>> {
  const out: Partial<Record<GibsSat, string>> = {};
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), PROBE_TIMEOUT_MS);
  const stop = () => abort.abort();
  signal?.addEventListener('abort', stop);
  if (signal?.aborted) abort.abort();
  // Given up when aborted even if the fetch itself doesn't hear the abort.
  const given = new Promise<never>((_, reject) => abort.signal.addEventListener('abort', () => reject(new Error('probe given up'))));
  given.catch(() => {});
  try {
    await Promise.all(
      GIBS_SATS.map(async (sat) => {
        try {
          const response = await Promise.race([fetchFn(gibsProbeUrl(sat), {method: 'HEAD', mode: 'cors', credentials: 'omit', signal: abort.signal}), given]);
          const time = response.ok ? response.headers.get(GIBS_PROBE_HEADER) : null;
          const slot = time ? gibsSlot(time) : undefined;
          if (slot) out[sat] = slot;
        } catch {
          // Left out: the caller falls back for this layer.
        }
      }),
    );
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
  return out;
}

/**
 * The GIBS times after a probe: each layer's probed slot; a layer left out keeps its current time if newer than the
 * fallback (the newest 10-minute slot at least an hour old), else takes the fallback, and is probed again next time.
 */
export function nextGibsTimes(found: Partial<Record<GibsSat, string>>, current: CloudTimes, now: number): Partial<Record<GibsSat, string>> {
  const fallback = gibsSlotFallback(now);
  const next: Partial<Record<GibsSat, string>> = {};
  for (const sat of GIBS_SATS) {
    const kept = current[sat];
    next[sat] = found[sat] ?? (kept && kept > fallback ? kept : fallback);
  }
  return next;
}

/** The time the label gives NASA's infrared: the oldest of the GIBS satellites drawn, so it never claims fresher imagery than shown. */
export function gibsLabelTime(times: CloudTimes, drawn: Iterable<SatId>): string | undefined {
  let oldest: string | undefined;
  for (const sat of drawn) {
    const time = (GIBS_SATS as readonly SatId[]).includes(sat) ? times[sat] : undefined;
    if (time && (!oldest || time < oldest)) oldest = time;
  }
  return oldest;
}

/**
 * Runs `refresh` now (or once the page is first shown) and again every `every` ms while it is shown. A refresh that falls due while it is hidden
 * waits, and runs once when it is shown again. Returns a stop.
 */
export function refreshWhileShown(refresh: () => void, every: number, page: {isHidden(): boolean; onChange(listener: () => void): () => void}): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const run = () => {
    timer = setTimeout(() => {
      timer = undefined;
      if (!page.isHidden()) run();
    }, every);
    refresh();
  };
  const off = page.onChange(() => {
    if (!stopped && timer === undefined && !page.isHidden()) run();
  });
  // Opened in a background tab, the first refresh waits for the page to be shown.
  if (!page.isHidden()) run();
  return () => {
    stopped = true;
    off();
    clearTimeout(timer);
  };
}

/** Which satellite a tile URL is from. */
function satOf(url: URL): SatId | undefined {
  const layer = url.hostname === GIBS_HOST ? url.pathname.split('/')[4] : url.searchParams.get('layers');
  return (Object.keys(SATELLITES) as SatId[]).find((id) => SATELLITES[id].layer === layer);
}

function sourceOf(sat: SatId): CloudSource {
  return sat === 'mtg' || sat === 'iodc' ? sat : 'gibs';
}

/** Web Mercator northing (metres) to latitude (degrees). */
const latOf = (y: number) => (Math.atan(Math.sinh((Math.PI * y) / WORLD_M)) * 180) / Math.PI;

/** The tile a URL asks for, and its bounds in Web Mercator metres (west, top, size), from a GIBS z/row/col path or a WMS bbox. */
function bounds(url: URL): {tile: Tile; west: number; top: number; size: number} | undefined {
  if (url.hostname === GIBS_HOST) {
    const m = /\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(url.pathname);
    if (!m) return undefined;
    const tile = {z: Number(m[1]), row: Number(m[2]), col: Number(m[3])};
    const size = (2 * WORLD_M) / 2 ** tile.z;
    return {tile, west: -WORLD_M + tile.col * size, top: WORLD_M - tile.row * size, size};
  }
  const box = url.searchParams.get('bbox')?.split(',').map(Number);
  if (box?.length !== 4 || box.some(Number.isNaN)) return undefined;
  const [minx = 0, , maxx = 0, maxy = 0] = box;
  const size = maxx - minx;
  const tile = {z: Math.round(Math.log2((2 * WORLD_M) / size)), row: Math.round((WORLD_M - maxy) / size), col: Math.round((minx + WORLD_M) / size)};
  return {tile, west: minx, top: maxy, size};
}

/** A failure asking again won't mend soon: a refusal (4xx), or an address that names no tile. */
class Lasting extends Error {}

/** A server's answer that may pass, with how long it asked to be left alone (ms), if it said. */
class Transient extends Error {
  readonly after?: number;
  constructor(message: string, after?: number) {
    super(message);
    this.after = after;
  }
}

/**
 * A Retry-After in seconds, as ms (a date, the other form, is not read). Cross-origin it is readable only if the server
 * names it in Access-Control-Expose-Headers; otherwise it reads as absent and the backoff alone applies.
 */
function retryAfter(response: Response): number | undefined {
  const value = response.headers.get('retry-after')?.trim();
  return value && /^\d+$/.test(value) ? Number(value) * 1000 : undefined;
}

/**
 * Loads a clouds tile: fetched cross-origin without credentials, decoded, drawn into a 256 × 256 canvas and recoloured
 * there once, each pixel weighted by its fade from the satellite's sub-point and its share of a seam; the canvas is
 * what the cache keeps and the map draws. An address that names no tile (`none:`) or a 4xx (but 408 and 429) is a lasting
 * failure; a 5xx, a 408, a 429 (with its Retry-After, as on a 503) or the network a transient one; no headers in 60
 * seconds, or no tile 30 seconds after them (then given up), a timeout.
 */
export function cloudTileLoader(deps: {
  fetch: typeof fetch;
  createCanvas(w: number, h: number): Canvas;
  /** Decodes the image (`createImageBitmap` by default). */
  decode?: (blob: Blob) => Promise<CanvasImageSource>;
}): TileLoader<CanvasImageSource> {
  const decode = deps.decode ?? ((blob: Blob) => createImageBitmap(blob));
  return {
    start(address, loaded, failed) {
      const abort = new AbortController();
      // Live until it loads, fails, times out or is cancelled: whichever comes first is the only one heard.
      let live = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const giveUpIn = (ms: number) => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          if (!live) return;
          live = false;
          abort.abort();
          failed('timeout');
        }, ms);
      };
      giveUpIn(HEADERS_TIMEOUT_MS);
      void (async () => {
        if (!address.startsWith('https://')) throw new Lasting(`clouds tile: no tile at ${address}`);
        const url = new URL(address);
        const sat = satOf(url);
        const box = bounds(url);
        if (!sat || !box) throw new Lasting(`clouds tile: not a satellite tile: ${address}`);
        const response = await deps.fetch(address, {mode: 'cors', credentials: 'omit', signal: abort.signal});
        if (!live) return;
        // The headers are in: from here the tile has 30 seconds.
        giveUpIn(LOAD_TIMEOUT_MS);
        const status = response.status;
        // A failed answer's body is let go unread, so its connection is free for the next tile.
        if (!response.ok) response.body?.cancel().catch(() => {});
        if (!response.ok) throw status >= 400 && status < 500 && status !== 408 && status !== 429 ? new Lasting(`clouds tile: ${status}`) : new Transient(`clouds tile: ${status}`, status === 429 || status === 503 ? retryAfter(response) : undefined);
        const image = await decode(await response.blob());
        // A decoded bitmap holds memory until closed: closed once drawn, or when it won't be.
        const close = () => {
          if ('close' in image && typeof image.close === 'function') image.close();
        };
        if (!live) return close();
        const canvas = deps.createCanvas(SIZE, SIZE);
        // Both canvas kinds have the same 2d context call; TypeScript can't call it on their union.
        const ctx = (canvas as HTMLCanvasElement).getContext('2d', {willReadFrequently: true});
        if (!ctx) {
          close();
          throw new Lasting('clouds tile: no 2d context');
        }
        try {
          ctx.drawImage(image, 0, 0, SIZE, SIZE);
        } finally {
          close();
        }
        const pixels = ctx.getImageData(0, 0, SIZE, SIZE);
        recolour(pixels, sourceOf(sat));
        weigh(pixels, sat, box);
        ctx.putImageData(pixels, 0, 0);
        if (!live) return;
        live = false;
        clearTimeout(timer);
        loaded(canvas);
      })().catch((error: unknown) => {
        if (!live) return;
        live = false;
        clearTimeout(timer);
        if (error instanceof Lasting) failed('lasting');
        else failed('transient', error instanceof Transient ? error.after : undefined);
      });
      return () => {
        live = false;
        clearTimeout(timer);
        abort.abort();
      };
    },
  };
}

/**
 * Whether a whole tile lies within 60 degrees of a satellite's sub-point, so its fade is 1 everywhere: the angle grows
 * with both the latitude and the longitude from the sub-point, so the farthest point is a corner.
 */
function withinFullFade(sat: SatId, box: {west: number; top: number; size: number}): boolean {
  const lats = [box.top, box.top - box.size].map((y) => Math.cos((latOf(y) * Math.PI) / 180));
  const lons = [box.west, box.west + box.size].map((x) => Math.cos((((x / WORLD_M) * 180 - SATELLITES[sat].lon) * Math.PI) / 180));
  return lats.every((cl) => lons.every((co) => limbFadeOfCos(cl * co) === 1));
}

/**
 * Multiplies each pixel's alpha by its satellite's share there (seamWeight in satellite.ts, made fast): the feather
 * weights of the satellites drawn for this tile (as the layer picks them) per column, their fades from their sub-points
 * per pixel from the row's and column's cosines. A pixel of full share (inside one share, within 60 degrees) is left alone,
 * and so, without a look at each pixel, is a tile wholly of full share.
 */
function weigh(px: {data: Uint8ClampedArray; width: number; height: number}, sat: SatId, box: {tile: Tile; west: number; top: number; size: number}): void {
  const drawn = satellitesFor(box.tile);
  const sats = drawn.includes(sat) ? drawn : [...drawn, sat];
  const own = sats.indexOf(sat);
  const lons = Float64Array.from({length: px.width}, (_, x) => ((box.west + ((x + 0.5) / px.width) * box.size) / WORLD_M) * 180);
  const cosLat = Float64Array.from({length: px.height}, (_, y) => Math.cos((latOf(box.top - ((y + 0.5) / px.height) * box.size) * Math.PI) / 180));
  const weights = sats.map((id) => Float64Array.from(lons, (lon) => featherWeight(id, lon, drawn)));
  if (weights.every((w, i) => w.every((v) => v === (i === own ? 1 : 0))) && withinFullFade(sat, box)) return;
  const cosLon = sats.map((id) => Float64Array.from(lons, (lon) => Math.cos(((lon - SATELLITES[id].lon) * Math.PI) / 180)));
  const parts = sats.map(() => ({weight: 0, fade: 0}));
  for (let y = 0; y < px.height; y++) {
    const cl = cosLat[y] ?? 0;
    for (let x = 0; x < px.width; x++) {
      for (let i = 0; i < sats.length; i++) {
        const part = parts[i]!;
        part.weight = weights[i]?.[x] ?? 0;
        part.fade = part.weight > 0 ? limbFadeOfCos(cl * (cosLon[i]?.[x] ?? 0)) : 0;
      }
      const share = blendShare(own, parts);
      if (share === 1) continue;
      const o = (y * px.width + x) * 4 + 3;
      px.data[o] = Math.round((px.data[o] ?? 0) * share);
    }
  }
}

/** A tile to fetch from a given satellite (the tile cache sees only z/row/col; this rides along to name the URL). */
type SatTile = Tile & {sat?: SatId};

/** The cache's address of a tile from its satellite at these times, or a key for nothing (no satellite or no time yet). */
export function cloudTileUrl(tile: SatTile, times: CloudTimes): string {
  // A stand-in looked up a level above has no satellite with it: take the first that needs it.
  const sat = tile.sat ?? satellitesFor(tile)[0];
  const time = sat && times[sat];
  if (!sat || !time) return `none:${tile.z}/${tile.row}/${tile.col}`;
  return satelliteTileUrl(tile, sat, {gibs: time, meteosat: time});
}

/** The tile to fetch from a satellite for a map tile: itself, or its ancestor at the satellite's deepest zoom. */
function fetchedFrom(tile: Tile, sat: SatId): SatTile {
  const deepest = SATELLITES[sat].source === 'gibs' ? GIBS_MAX_ZOOM : METEOSAT_MAX_ZOOM;
  if (tile.z <= deepest) return {...tile, sat};
  const n = 2 ** (tile.z - deepest);
  return {z: deepest, row: Math.floor(tile.row / n), col: Math.floor(tile.col / n), sat};
}

/**
 * A stand-in for a tile not loaded: the tile itself if loaded under `urlOf`, else its nearest loaded ancestor (a level up,
 * then two…, no coarser than zoom 2) cropped to its part. The weights baked into each tile depend only on the point and
 * the satellites drawn there, and an ancestor draws every satellite its descendant does (the others have no share
 * there), so the crop is weighted as the tile's own would be.
 */
export function cloudStandIn<I>(tile: Tile, urlOf: (tile: Tile) => string, peek: (url: string) => I | undefined, minZoom = CLOUDS_MIN_ZOOM): TileImage<I> | undefined {
  for (let up = 0; tile.z - up >= minZoom; up++) {
    const n = 2 ** up;
    const image = peek(urlOf({...tile, z: tile.z - up, row: Math.floor(tile.row / n), col: Math.floor(tile.col / n)}));
    if (image !== undefined) return {image, crop: {x: (tile.col % n) / n, y: (tile.row % n) / n, size: 1 / n}};
  }
  return undefined;
}

/** A drawn pair kept: the images and crops it was made from, and the canvas they were added into. */
interface Pair {
  parts: readonly TileImage<CanvasImageSource>[];
  canvas: Canvas;
  /** Drawn since the last settle(). */
  used: boolean;
}

/** How many composited pairs not drawn in the last frame are kept (only tiles on a boundary band have one); those drawn are all kept. */
const PAIRS_KEPT = 64;

const sizeOf = (image: CanvasImageSource) => ('width' in image && typeof image.width === 'number' ? image.width : SIZE);
const heightOf = (image: CanvasImageSource) => ('height' in image && typeof image.height === 'number' ? image.height : SIZE);

/**
 * The clouds on the map: the tile cache and the image times it asks at, in one place. `setTimes` moves on to new times,
 * keeping each satellite's previous time so its last image stands in while the new one loads.
 */
export class CloudLayer {
  private readonly cache: TileCache<CanvasImageSource>;
  private readonly createCanvas: (w: number, h: number) => Canvas;
  private readonly pairs = new Map<string, Pair>();
  private current: CloudTimes = {};
  private previous: CloudTimes = {};

  /** `random` spreads the retries (Math.random by default). */
  constructor(loader: TileLoader<CanvasImageSource>, changed: () => void, createCanvas: (w: number, h: number) => Canvas, limit = 200, random: () => number = Math.random) {
    this.cache = new TileCache(loader, changed, undefined, limit, (t) => cloudTileUrl(t, this.current), CLOUD_RETRY, random);
    this.createCanvas = createCanvas;
  }

  get times(): CloudTimes {
    return this.current;
  }

  /** Takes new times (those not given are kept); true if any changed. */
  setTimes(next: CloudTimes): boolean {
    let changed = false;
    const merged = {...this.current};
    for (const sat of Object.keys(next) as SatId[]) {
      const time = next[sat];
      if (time === undefined || time === merged[sat]) continue;
      this.previous[sat] = merged[sat];
      merged[sat] = time;
      changed = true;
    }
    this.current = merged;
    return changed;
  }

  /**
   * The image to draw for a map tile: its satellite's, a deeper tile as its part of the ancestor fetched, or across a
   * boundary the two satellites' (each with its weight baked in) added into one. A satellite's tile not loaded stands in
   * from its nearest loaded ancestor at its time, else from the previous time's image or its nearest loaded ancestor;
   * with none, that satellite is left out (across a seam the other keeps only its own share). Nothing is asked of a
   * satellite before its time is known. `drawn` hears each satellite drawn and the time of the image drawn for it.
   */
  source(drawn?: (sat: SatId, time: string) => void): (tile: Tile) => TileImage<CanvasImageSource> | undefined {
    return (tile) => {
      const out: TileImage<CanvasImageSource>[] = [];
      for (const sat of satellitesFor(tile)) {
        let time = this.current[sat];
        if (!time) continue;
        const from = fetchedFrom(tile, sat);
        // Its own image, or the nearest loaded above it at the same time (the cache's stand-in).
        let found = this.cache.get(from);
        const before = this.previous[sat];
        if (!found && before) {
          found = cloudStandIn(from, (t) => cloudTileUrl(t, {[sat]: before}), (url) => this.cache.peek(url));
          time = before;
        }
        if (!found) continue;
        drawn?.(sat, time);
        const n = 2 ** (tile.z - from.z);
        const size = found.crop.size / n;
        out.push(n === 1 ? found : {image: found.image, crop: {x: found.crop.x + (tile.col % n) * size, y: found.crop.y + (tile.row % n) * size, size}});
      }
      return out.length > 1 ? this.composite(tile, out) : out[0];
    };
  }

  /**
   * Two satellites' images of a tile added into one canvas ('lighter': premultiplied colours and alphas sum), so weights
   * that sum to 1 give the cloud's own alpha; drawn one over the other they would not (0.8 at half weight each shows as
   * 0.64). Kept per tile until its parts change.
   */
  private composite(tile: Tile, parts: readonly TileImage<CanvasImageSource>[]): TileImage<CanvasImageSource> {
    const key = `${tile.z}/${tile.row}/${tile.col}`;
    const kept = this.pairs.get(key);
    const same = (a: TileImage<CanvasImageSource>, b?: TileImage<CanvasImageSource>) => !!b && a.image === b.image && a.crop.x === b.crop.x && a.crop.y === b.crop.y && a.crop.size === b.crop.size;
    let canvas = kept && kept.parts.length === parts.length && parts.every((p, i) => same(p, kept.parts[i])) ? kept.canvas : undefined;
    if (!canvas) {
      canvas = this.createCanvas(SIZE, SIZE);
      // Both canvas kinds have the same 2d context call; TypeScript can't call it on their union.
      const ctx = (canvas as HTMLCanvasElement).getContext('2d');
      if (ctx) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.imageSmoothingEnabled = true;
        for (const {image, crop} of parts) {
          const [w, h] = [sizeOf(image), heightOf(image)];
          ctx.drawImage(image, crop.x * w, crop.y * h, crop.size * w, crop.size * h, 0, 0, SIZE, SIZE);
        }
      }
    }
    // Most recently drawn last, so the oldest are let go first (by settle, never while drawn this frame).
    this.pairs.delete(key);
    this.pairs.set(key, {parts, canvas, used: true});
    return {image: canvas, crop: {x: 0, y: 0, size: 1}};
  }

  /** After a frame: as TileCache.settle; and of the blended tiles this frame didn't draw, the oldest beyond 64 are let go. */
  settle(): void {
    this.cache.settle();
    let unused = 0;
    for (const pair of this.pairs.values()) if (!pair.used) unused++;
    for (const [key, pair] of this.pairs) {
      if (unused <= PAIRS_KEPT) break;
      if (pair.used) continue;
      this.pairs.delete(key);
      unused--;
    }
    for (const pair of this.pairs.values()) pair.used = false;
  }

  /** Cancels every load still going and forgets the times, as when new; the images loaded are kept. */
  close(): void {
    // Two settles with nothing asked for cancel them all.
    this.cache.settle();
    this.cache.settle();
    this.cache.dispose();
    this.current = {};
    this.previous = {};
    this.pairs.clear();
  }
}
