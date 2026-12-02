import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {Tile} from './imagery.ts';

const recolour = vi.fn();
vi.mock('./cloud-colour.ts', () => ({recolour: (...args: unknown[]) => recolour(...args)}));
// The real satellite module, its per-pixel fade watched, to tell a tile weighed pixel by pixel from one passed over.
const limbFadeOfCos = vi.fn();
vi.mock('./satellite.ts', async (actual) => {
  const real = await actual<typeof import('./satellite.ts')>();
  return {...real, limbFadeOfCos: (cos: number) => (limbFadeOfCos(cos), real.limbFadeOfCos(cos))};
});

const {CloudLayer, cloudStandIn, cloudTileLoader, cloudTileUrl, gibsLabelTime, gibsProbeUrl, gibsSlot, nextGibsTimes, probeGibsTimes, refreshWhileShown} = await import('./cloud-tiles.ts');
const {featherWeight, satellitesFor, satelliteTileUrl, seamWeight} = await import('./satellite.ts');

const GIBS_URL = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/GOES-East_ABI_Band13_Clean_Infrared/default/2026-11-20T03:30:00Z/GoogleMapsCompatible_Level6/2/1/1.png';
// z2 tile from 0 to 90 E and the equator to 66.5 N: it reaches across the MTG/IODC boundary at 22.75 E.
const MTG_URL = 'https://view.eumetsat.int/geoserver/ows?service=WMS&request=GetMap&version=1.3.0&layers=mtg_fd:ir105_hrfi&styles=&crs=EPSG:3857&bbox=0,0,10018754.171394622,10018754.171394622&width=256&height=256&format=image/png&transparent=true&time=2026-11-20T02:00:00Z';
const IODC_URL = MTG_URL.replace('mtg_fd:ir105_hrfi', 'msg_iodc:ir108');

/** A fake 256 × 256 canvas whose context records the calls the loader makes; its pixels start opaque. */
function fakeCanvas() {
  const calls: string[] = [];
  const pixels = {data: new Uint8ClampedArray(256 * 256 * 4).fill(255), width: 256, height: 256};
  const ctx = {
    drawImage: () => calls.push('drawImage'),
    getImageData: () => (calls.push('getImageData'), pixels),
    putImageData: (p: unknown) => (calls.push('putImageData'), expect(p).toBe(pixels)),
  };
  const canvas = {width: 256, height: 256, getContext: () => ctx} as unknown as HTMLCanvasElement;
  return {canvas, calls, pixels};
}

function response(ok: boolean, headers: Record<string, string> = {}, status = ok ? 200 : 500): Response {
  return {ok, status, headers: new Headers(headers), blob: () => Promise.resolve(new Blob([]))} as unknown as Response;
}

function setup(fetched: Response | Promise<Response>) {
  const canvases: ReturnType<typeof fakeCanvas>[] = [];
  const fetch = vi.fn((..._args: unknown[]) => Promise.resolve(fetched));
  const loader = cloudTileLoader({
    fetch: fetch as unknown as typeof globalThis.fetch,
    createCanvas: () => {
      const c = fakeCanvas();
      canvases.push(c);
      return c.canvas;
    },
    decode: () => Promise.resolve({width: 256, height: 256} as unknown as CanvasImageSource),
  });
  return {loader, fetch, canvases};
}

function load(loader: ReturnType<typeof cloudTileLoader>, url: string): Promise<'loaded' | 'failed'> {
  return new Promise((resolve) => loader.start(url, () => resolve('loaded'), () => resolve('failed')));
}

/** Why a load failed, as the loader tells the cache, or 'loaded'. */
function failure(loader: ReturnType<typeof cloudTileLoader>, url: string): Promise<string | undefined> {
  return new Promise((resolve) => loader.start(url, () => resolve('loaded'), (why) => resolve(why)));
}

beforeEach(() => recolour.mockReset());

describe('cloudTileLoader', () => {
  it('fetches cross-origin without credentials and recolours once into the canvas it hands over', async () => {
    const {loader, fetch, canvases} = setup(response(true));
    let handed: unknown;
    await new Promise<void>((resolve) => loader.start(GIBS_URL, (image) => ((handed = image), resolve()), () => resolve()));
    expect(fetch).toHaveBeenCalledWith(GIBS_URL, expect.objectContaining({mode: 'cors', credentials: 'omit'}));
    expect(canvases).toHaveLength(1);
    expect(handed).toBe(canvases[0]?.canvas);
    expect(canvases[0]?.calls).toEqual(['drawImage', 'getImageData', 'putImageData']);
    expect(recolour).toHaveBeenCalledTimes(1);
    expect(recolour.mock.calls[0]?.[1]).toBe('gibs');
  });

  it('chooses the recolouring source by host and layer', async () => {
    for (const [url, source] of [[GIBS_URL, 'gibs'], [MTG_URL, 'mtg'], [IODC_URL, 'iodc']] as const) {
      recolour.mockReset();
      const {loader} = setup(response(true));
      expect(await load(loader, url)).toBe('loaded');
      expect(recolour.mock.calls[0]?.[1]).toBe(source);
    }
  });

  it('weights each pixel by its satellite\'s fade from the sub-point and its share of a seam, smoothly across rows and columns', async () => {
    const {loader, canvases} = setup(response(true));
    await load(loader, MTG_URL);
    // The colour pass leaves alpha alone; the weights are applied per pixel after it.
    expect(recolour.mock.calls[0]?.[2]).toBeUndefined();
    const data = canvases[0]!.pixels.data;
    const alpha = (x: number, y: number) => data[(y * 256 + x) * 4 + 3] ?? NaN;
    // Pixel centres of the z2 tile from 0 to 90 E and the equator to 66.5 N.
    const WORLD = 20037508.342789244;
    const lonOf = (x: number) => ((x + 0.5) / 256) * 90;
    const latOf = (y: number) => (Math.atan(Math.sinh((Math.PI * (WORLD / 2) * (1 - (y + 0.5) / 256)) / WORLD)) * 180) / Math.PI;
    const drawn = satellitesFor({z: 2, row: 1, col: 2});
    for (const [x, y] of [[0, 0], [0, 40], [30, 10], [64, 0], [64, 200], [70, 20], [128, 0], [255, 255]] as const) expect(Math.abs(alpha(x, y) - 255 * seamWeight('mtg', lonOf(x), latOf(y), drawn))).toBeLessThanOrEqual(1);
    // The top row (66.3 N) is faded at 0 E, more so towards the seam, where MTG gives way to IODC.
    expect(alpha(0, 0)).toBeGreaterThan(0);
    expect(alpha(0, 0)).toBeLessThan(128);
    expect(alpha(40, 0)).toBeLessThan(alpha(0, 0));
    expect(alpha(0, 255)).toBe(255);
    // Per pixel, not in blocks: a z2 pixel (0.35 degrees) moves the fade by 9 of 255 at most and the 8-degree feather by
    // 11 (a little more where both slope together), and the top row grades through a new alpha every pixel or two.
    for (let y = 0; y < 60; y++) for (let x = 0; x < 60; x++) expect(Math.max(Math.abs(alpha(x + 1, y) - alpha(x, y)), Math.abs(alpha(x, y + 1) - alpha(x, y)))).toBeLessThanOrEqual(14);
    expect(new Set(Array.from({length: 64}, (_, x) => alpha(x, 0))).size).toBeGreaterThan(32);
  });

  it('fades the columns across a boundary: MTG full in the west, gone east of 26.75 E; IODC the complement', async () => {
    const alphaAt = async (url: string) => {
      const {loader, canvases} = setup(response(true));
      await load(loader, url);
      const data = canvases[0]!.pixels.data;
      // Row 200, columns 0 (0 E), 64 (22.5 E) and 128 (45 E).
      return [0, 64, 128].map((x) => data[(200 * 256 + x) * 4 + 3]);
    };
    const mtg = await alphaAt(MTG_URL);
    const iodc = await alphaAt(IODC_URL);
    expect(mtg[0]).toBe(255);
    expect(mtg[2]).toBe(0);
    expect(iodc[0]).toBe(0);
    expect(iodc[2]).toBe(255);
    expect((mtg[1] ?? 0) + (iodc[1] ?? 0)).toBeGreaterThanOrEqual(254);
    expect(mtg[1]).toBeGreaterThan(100);
  });

  it('draws a polar tile only Himawari sees at its own fade, nothing beyond 70 degrees of its sub-point', async () => {
    // Zoom 3, row 1 (66.5-79 N), 90-135 E: the IODC/Himawari boundary (93.1 E) runs through it, but only Himawari sees it.
    const tile = {z: 3, row: 1, col: 6};
    expect(satellitesFor(tile)).toEqual(['himawari']);
    const {loader, canvases} = setup(response(true));
    expect(await load(loader, satelliteTileUrl(tile, 'himawari', {gibs: '2026-11-20T03:30:00Z', meteosat: ''}))).toBe('loaded');
    const alpha = (x: number, y: number) => canvases[0]!.pixels.data[(y * 256 + x) * 4 + 3];
    // Column 5 is about 91 E, 75 degrees and more from the sub-point: gone, as is the top of the tile.
    expect(alpha(5, 200)).toBe(0);
    expect(alpha(255, 0)).toBe(0);
    // The bottom right corner (66.6 N, 134.9 E) is 66.7 degrees away: faded, but not by any IODC share.
    const lat = (Math.atan(Math.sinh(Math.PI * (0.75 - (255.5 / 256) * 0.25))) * 180) / Math.PI;
    expect(Math.abs((alpha(255, 255) ?? NaN) - 255 * seamWeight('himawari', 90 + (255.5 / 256) * 45, lat, ['himawari']))).toBeLessThanOrEqual(1);
    expect(alpha(255, 255)).toBeGreaterThan(50);
    expect(alpha(255, 255)).toBeLessThan(128);
  });

  it('passes over a tile of one satellite\'s full weight wholly within 60 degrees of its sub-point, and weighs one just past', async () => {
    // Zoom 4, 41-55.8 N: 90-67.5 W reaches 57.1 degrees from GOES-East's sub-point (75.2 W), 67.5-45 W 60.9 at its corner.
    const times = {gibs: '2026-11-20T03:30:00Z', meteosat: ''};
    const inside = {z: 4, row: 5, col: 4};
    const past = {z: 4, row: 5, col: 5};
    for (const tile of [inside, past]) expect(satellitesFor(tile)).toEqual(['goes-east']);
    const weighed = async (tile: Tile) => {
      limbFadeOfCos.mockClear();
      const {loader, canvases} = setup(response(true));
      expect(await load(loader, satelliteTileUrl(tile, 'goes-east', times))).toBe('loaded');
      const data = canvases[0]!.pixels.data;
      return {calls: limbFadeOfCos.mock.calls.length, alphas: Array.from({length: 256 * 256}, (_, i) => data[i * 4 + 3] ?? NaN)};
    };
    const a = await weighed(inside);
    expect(a.calls).toBeLessThanOrEqual(4);
    expect(a.alphas.every((v) => v === 255)).toBe(true);
    const b = await weighed(past);
    expect(b.calls).toBeGreaterThanOrEqual(256 * 256);
    // Its north-east corner, past 60 degrees, is faded; its south-west, within, is not.
    expect(b.alphas[255]).toBeLessThan(255);
    expect(b.alphas[255 * 256]).toBe(255);
  });

  it('calls the error path for a failed or refused fetch, or an address naming no tile, without recolouring', async () => {
    expect(await load(setup(response(false)).loader, GIBS_URL)).toBe('failed');
    expect(await load(setup(Promise.reject(new Error('offline'))).loader, MTG_URL)).toBe('failed');
    const none = setup(response(true));
    expect(await load(none.loader, 'none:3/1/3')).toBe('failed');
    expect(none.fetch).not.toHaveBeenCalled();
    expect(recolour).not.toHaveBeenCalled();
  });

  it('tells a failure that may pass (a 5xx, a 408 or 429, the network, a timeout) from one that won\'t (a 4xx, no tile)', async () => {
    expect(await failure(setup(response(false, {}, 503)).loader, GIBS_URL)).toBe('transient');
    expect(await failure(setup(response(false, {}, 500)).loader, MTG_URL)).toBe('transient');
    // Too many requests: it passes too, so it is asked again soon (with the backoff), not in 10 minutes.
    expect(await failure(setup(response(false, {}, 429)).loader, GIBS_URL)).toBe('transient');
    // So is a request the server timed out.
    expect(await failure(setup(response(false, {}, 408)).loader, MTG_URL)).toBe('transient');
    expect(await failure(setup(Promise.reject(new TypeError('Failed to fetch'))).loader, MTG_URL)).toBe('transient');
    expect(await failure(setup(response(false, {}, 404)).loader, GIBS_URL)).toBe('lasting');
    expect(await failure(setup(response(false, {}, 400)).loader, MTG_URL)).toBe('lasting');
    expect(await failure(setup(response(true)).loader, 'none:3/1/3')).toBe('lasting');
    vi.useFakeTimers();
    try {
      // The fetch never answers, not even to the abort: given up 60 seconds from the start, a timeout.
      const {loader, fetch} = setup(new Promise<Response>(() => {}));
      const seen: (string | undefined)[] = [];
      loader.start(GIBS_URL, () => seen.push('loaded'), (why) => seen.push(why));
      await vi.advanceTimersByTimeAsync(59_999);
      expect(seen).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(seen).toEqual(['timeout']);
      const init = fetch.mock.calls[0]?.[1] as RequestInit | undefined;
      expect(init?.signal?.aborted).toBe(true);
      // Cancelled first, nothing is said and no timer is left.
      const quiet: unknown[] = [];
      loader.start(GIBS_URL, () => quiet.push('loaded'), (why) => quiet.push(why))();
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(quiet).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('counts the 30 seconds from the answer\'s headers, not from the start: a slow but working download is not given up', async () => {
    vi.useFakeTimers();
    try {
      /** A load whose headers come after `headers` ms and whose body comes `body` ms after them (never when undefined). */
      const timed = (headers: number, body: number | undefined) => {
        const slow = {...response(true), blob: () => new Promise<Blob>((resolve) => body !== undefined && setTimeout(() => resolve(new Blob([])), body))} as unknown as Response;
        const {loader, fetch} = setup(new Promise<Response>((resolve) => setTimeout(() => resolve(slow), headers)));
        const seen: (string | undefined)[] = [];
        loader.start(GIBS_URL, () => seen.push('loaded'), (why) => seen.push(why));
        return {seen, fetch};
      };
      // Queued 40 seconds behind other loads, then 10 seconds of body: it comes.
      const queued = timed(40_000, 10_000);
      await vi.advanceTimersByTimeAsync(50_000);
      expect(queued.seen).toEqual(['loaded']);
      // Headers at 40 seconds, then a body that never comes: given up 30 seconds after the headers.
      const stalled = timed(40_000, undefined);
      await vi.advanceTimersByTimeAsync(69_999);
      expect(stalled.seen).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(stalled.seen).toEqual(['timeout']);
      expect((stalled.fetch.mock.calls[0]?.[1] as RequestInit | undefined)?.signal?.aborted).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancels the body of an answer that failed, so its connection is let go', async () => {
    const cancel = vi.fn(() => Promise.reject(new Error('already closed')));
    const failed = {...response(false, {}, 503), body: {cancel}} as unknown as Response;
    expect(await failure(setup(failed).loader, GIBS_URL)).toBe('transient');
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('passes on how long a server asked to be left alone (a Retry-After in seconds on a 429 or 503)', async () => {
    const asked = (status: number, headers: Record<string, string>) =>
      new Promise<[string | undefined, number | undefined]>((resolve) => setup(response(false, headers, status)).loader.start(GIBS_URL, () => resolve(['loaded', undefined]), (why, after) => resolve([why, after])));
    expect(await asked(429, {'retry-after': '120'})).toEqual(['transient', 120_000]);
    expect(await asked(503, {'retry-after': '30'})).toEqual(['transient', 30_000]);
    // No header, or one not in seconds: nothing said.
    expect(await asked(503, {})).toEqual(['transient', undefined]);
    expect(await asked(429, {'retry-after': 'Wed, 21 Oct 2026 07:28:00 GMT'})).toEqual(['transient', undefined]);
  });

  it('calls neither path once cancelled', async () => {
    const {loader} = setup(response(true));
    const seen: string[] = [];
    const cancel = loader.start(GIBS_URL, () => seen.push('loaded'), () => seen.push('failed'));
    cancel();
    await new Promise((r) => setTimeout(r, 10));
    expect(seen).toEqual([]);
  });

  it('closes the decoded image when cancelled after decoding, or when the canvas has no 2d context', async () => {
    const close = vi.fn();
    let decoded: (image: CanvasImageSource) => void = () => {};
    const decoding = new Promise<CanvasImageSource>((resolve) => (decoded = resolve));
    const asked = vi.fn();
    const loader = cloudTileLoader({
      fetch: (() => Promise.resolve(response(true))) as unknown as typeof globalThis.fetch,
      createCanvas: () => fakeCanvas().canvas,
      decode: () => (asked(), decoding),
    });
    const seen: string[] = [];
    const cancel = loader.start(GIBS_URL, () => seen.push('loaded'), () => seen.push('failed'));
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());
    cancel();
    decoded({width: 256, height: 256, close} as unknown as CanvasImageSource);
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(seen).toEqual([]);

    const closeToo = vi.fn();
    const noContext = cloudTileLoader({
      fetch: (() => Promise.resolve(response(true))) as unknown as typeof globalThis.fetch,
      createCanvas: () => ({width: 256, height: 256, getContext: () => null}) as unknown as HTMLCanvasElement,
      decode: () => Promise.resolve({width: 256, height: 256, close: closeToo} as unknown as CanvasImageSource),
    });
    expect(await load(noContext, GIBS_URL)).toBe('failed');
    expect(closeToo).toHaveBeenCalledTimes(1);
  });
});

describe('the GIBS time', () => {
  it('rounds a header time down to its 10-minute slot', () => {
    expect(gibsSlot('2026-11-20T03:37:12Z')).toBe('2026-11-20T03:30:00Z');
    expect(gibsSlot('2026-11-20T03:30:00Z')).toBe('2026-11-20T03:30:00Z');
    expect(gibsSlot('nonsense')).toBeUndefined();
  });

  it('probes each GIBS layer at its `default` time and keeps a time per layer, leaving out a failed or silent one', async () => {
    const asked: [string, RequestInit | undefined][] = [];
    const fetch = (async (url: string, init?: RequestInit) => {
      asked.push([url, init]);
      if (url.includes('GOES-East')) return response(true, {'layer-time-actual': '2026-11-20T03:50:00Z'});
      if (url.includes('GOES-West')) return response(true, {'layer-time-actual': '2026-11-20T03:41:00Z'});
      return response(true);
    }) as unknown as typeof globalThis.fetch;
    expect(await probeGibsTimes(fetch)).toEqual({'goes-east': '2026-11-20T03:50:00Z', 'goes-west': '2026-11-20T03:40:00Z'});
    expect(asked.map(([u]) => u).sort()).toEqual([gibsProbeUrl('goes-east'), gibsProbeUrl('goes-west'), gibsProbeUrl('himawari')].sort());
    for (const [url, init] of asked) {
      expect(url).toContain('/default/default/');
      expect(init).toMatchObject({method: 'HEAD', mode: 'cors', credentials: 'omit'});
    }
    const failing = (() => Promise.reject(new Error('offline'))) as unknown as typeof globalThis.fetch;
    expect(await probeGibsTimes(failing)).toEqual({});
  });

  it('gives up a probe that hangs after 15 seconds, leaving its layer out', async () => {
    vi.useFakeTimers();
    try {
      // GOES-East answers; the others never do, not even to the abort.
      const fetch = ((url: string) => (url.includes('GOES-East') ? Promise.resolve(response(true, {'layer-time-actual': '2026-11-20T03:50:00Z'})) : new Promise(() => {}))) as unknown as typeof globalThis.fetch;
      let found: unknown;
      void probeGibsTimes(fetch).then((f) => (found = f));
      await vi.advanceTimersByTimeAsync(14_999);
      expect(found).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(found).toEqual({'goes-east': '2026-11-20T03:50:00Z'});
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up at once when its caller aborts', async () => {
    const abort = new AbortController();
    const hanging = (() => new Promise(() => {})) as unknown as typeof globalThis.fetch;
    const probing = probeGibsTimes(hanging, abort.signal);
    abort.abort();
    expect(await probing).toEqual({});
  });

  it('moves each layer to its probed slot; one left out keeps a time newer than the fallback, else takes the fallback', () => {
    // At 05:00:30 the fallback is 04:00, the newest 10-minute slot at least an hour old.
    const now = Date.parse('2026-11-21T05:00:30Z');
    const found = {'goes-east': '2026-11-21T04:20:00Z'};
    const current = {'goes-west': '2026-11-21T04:10:00Z', himawari: '2026-11-21T03:50:00Z', mtg: '2026-11-21T04:00:00Z'};
    expect(nextGibsTimes(found, current, now)).toEqual({'goes-east': '2026-11-21T04:20:00Z', 'goes-west': '2026-11-21T04:10:00Z', himawari: '2026-11-21T04:00:00Z'});
    // A probed slot wins even over a newer kept time; nothing kept and nothing found gives the fallback for all three.
    expect(nextGibsTimes({'goes-east': '2026-11-21T04:20:00Z'}, {'goes-east': '2026-11-21T04:30:00Z'}, now)['goes-east']).toBe('2026-11-21T04:20:00Z');
    expect(nextGibsTimes({}, {}, now)).toEqual({'goes-east': '2026-11-21T04:00:00Z', 'goes-west': '2026-11-21T04:00:00Z', himawari: '2026-11-21T04:00:00Z'});
    // A kept time equal to the fallback is the fallback.
    expect(nextGibsTimes({}, {himawari: '2026-11-21T04:00:00Z'}, now).himawari).toBe('2026-11-21T04:00:00Z');
  });

  it('labels the oldest GIBS time drawn, so the label never claims fresher imagery than shown', () => {
    const t = {'goes-east': '2026-11-21T04:20:00Z', 'goes-west': '2026-11-21T04:10:00Z', himawari: '2026-11-21T04:00:00Z', mtg: '2026-11-21T03:00:00Z'} as const;
    expect(gibsLabelTime(t, ['goes-east'])).toBe('2026-11-21T04:20:00Z');
    expect(gibsLabelTime(t, ['goes-east', 'goes-west'])).toBe('2026-11-21T04:10:00Z');
    expect(gibsLabelTime(t, ['himawari', 'mtg'])).toBe('2026-11-21T04:00:00Z');
    expect(gibsLabelTime(t, ['mtg', 'iodc'])).toBeUndefined();
    expect(gibsLabelTime({}, ['goes-east'])).toBeUndefined();
  });

  it('is never taken from a dated tile: the loader has no way to report one', async () => {
    // A dated tile's response echoes its own (older) time; loading it must not move any time on.
    const {loader} = setup(response(true, {'layer-time-actual': '2026-11-20T03:30:00Z'}));
    const layer = new CloudLayer(loader, () => {}, () => compositor().canvas);
    layer.setTimes({'goes-east': '2026-11-20T03:50:00Z'});
    await load(loader, GIBS_URL);
    expect(layer.times).toEqual({'goes-east': '2026-11-20T03:50:00Z'});
  });
});

describe('refreshWhileShown', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function page(hidden = false) {
    const listeners = new Set<() => void>();
    const p = {
      hidden,
      isHidden: () => p.hidden,
      onChange: (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener)),
      set(h: boolean) {
        p.hidden = h;
        for (const l of listeners) l();
      },
      listeners,
    };
    return p;
  }

  it('refreshes at once and every period while shown', () => {
    const refresh = vi.fn();
    const p = page();
    refreshWhileShown(refresh, 600_000, p);
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(600_000);
    expect(refresh).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1_200_000);
    expect(refresh).toHaveBeenCalledTimes(4);
  });

  it('started in a hidden tab, asks nothing until the page is shown', () => {
    const refresh = vi.fn();
    const p = page(true);
    refreshWhileShown(refresh, 600_000, p);
    vi.advanceTimersByTime(1_200_000);
    expect(refresh).not.toHaveBeenCalled();
    p.set(false);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('asks nothing while hidden and refreshes once on being shown again, only if due', () => {
    const refresh = vi.fn();
    const p = page();
    refreshWhileShown(refresh, 600_000, p);
    // Hidden and shown again before it is due: nothing more.
    vi.advanceTimersByTime(100_000);
    p.set(true);
    p.set(false);
    expect(refresh).toHaveBeenCalledTimes(1);
    // Hidden through two periods: nothing while hidden, one refresh when shown.
    p.set(true);
    vi.advanceTimersByTime(1_500_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    p.set(false);
    expect(refresh).toHaveBeenCalledTimes(2);
    // And on from there, a period later.
    vi.advanceTimersByTime(599_999);
    expect(refresh).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1);
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it('stops: no more refreshes and no listener left', () => {
    const refresh = vi.fn();
    const p = page();
    const stop = refreshWhileShown(refresh, 600_000, p);
    stop();
    vi.advanceTimersByTime(3_000_000);
    p.set(true);
    p.set(false);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(p.listeners.size).toBe(0);
  });
});


/** Column alphas of a fake image (0-1), as the loader's weights leave them. */
type FakeImage = {width: number; height: number; alpha?: Float32Array};

/**
 * A fake canvas that composites by column alpha as a browser would: 'lighter' adds (premultiplied, clamped), the default
 * draws over (a + b·(1 − a)). Its own alphas are what reaches the screen.
 */
function compositor() {
  const alpha = new Float32Array(256);
  const ctx = {
    globalCompositeOperation: 'source-over',
    imageSmoothingEnabled: false,
    drawImage(img: FakeImage, sx: number, _sy: number, sw: number) {
      for (let x = 0; x < 256; x++) {
        const a = img.alpha?.[Math.floor(sx + ((x + 0.5) / 256) * sw)] ?? 1;
        alpha[x] = ctx.globalCompositeOperation === 'lighter' ? Math.min(1, (alpha[x] ?? 0) + a) : a + (alpha[x] ?? 0) * (1 - a);
      }
    },
  };
  const canvas = {width: 256, height: 256, alpha, getContext: () => ctx} as unknown as HTMLCanvasElement;
  return {canvas, alpha};
}

describe('CloudLayer', () => {
  const times = {'goes-east': '2026-11-20T03:30:00Z', 'goes-west': '2026-11-20T03:20:00Z', himawari: '2026-11-20T03:20:00Z', mtg: '2026-11-20T02:00:00Z', iodc: '2026-11-20T02:00:00Z'} as const;
  const image = {width: 256, height: 256} as unknown as CanvasImageSource;

  /** A layer whose loader finishes at once for the URLs in `loaded` (all when undefined) and records what is asked. */
  function layerWith(loaded?: (url: string) => boolean) {
    const asked: string[] = [];
    const layer = new CloudLayer(
      {
        start(url, done) {
          asked.push(url);
          if (!loaded || loaded(url)) done(image);
          return () => {};
        },
      },
      () => {},
      () => compositor().canvas,
    );
    return {layer, asked};
  }

  it('draws a GIBS tile above zoom 6 from its zoom-6 parent, cropped to its part', () => {
    // Zoom 8 over the Gulf of Mexico (GOES-East): the z6 parent is row 110 / 4, column 67 / 4; the tile is its column 3, row 2.
    const {layer, asked} = layerWith();
    layer.setTimes(times);
    const drawn = layer.source()({z: 8, row: 110, col: 67});
    expect(asked).toEqual([satelliteTileUrl({z: 6, row: 27, col: 16}, 'goes-east', {gibs: times['goes-east'], meteosat: ''})]);
    expect(drawn).toEqual({image, crop: {x: 3 / 4, y: 2 / 4, size: 1 / 4}});
  });

  it('asks each GIBS layer at its own time', () => {
    const {layer, asked} = layerWith();
    layer.setTimes(times);
    // Zoom 4 over the eastern Pacific (GOES-West).
    layer.source()({z: 4, row: 6, col: 2});
    expect(asked).toEqual([satelliteTileUrl({z: 4, row: 6, col: 2}, 'goes-west', {gibs: times['goes-west'], meteosat: ''})]);
  });

  it('adds both satellites across a boundary into one image with the cloud alpha of either alone, and says which were drawn', () => {
    // Zoom 4, 0-22.5 E, 22-41 N: the MTG/IODC band (18.75-26.75 E) covers its east end. Both satellites see a cloud of
    // alpha 0.8 everywhere; the loader weights each column as it would (within 60 degrees of both sub-points, no fade).
    const tile = {z: 4, row: 6, col: 8};
    const drawnHere = satellitesFor(tile);
    const weighted = (sat: 'mtg' | 'iodc'): FakeImage => ({width: 256, height: 256, alpha: Float32Array.from({length: 256}, (_, x) => 0.8 * featherWeight(sat, ((x + 0.5) / 256) * 22.5, drawnHere))});
    const images = {mtg: weighted('mtg'), iodc: weighted('iodc')};
    const asked: string[] = [];
    const layer = new CloudLayer({start: (url, done) => (asked.push(url), done((url.includes('iodc') ? images.iodc : images.mtg) as unknown as CanvasImageSource), () => {})}, () => {}, () => compositor().canvas);
    layer.setTimes(times);
    const seen: string[] = [];
    const drawn = layer.source((sat) => seen.push(sat))(tile);
    expect(asked.sort()).toEqual([satelliteTileUrl(tile, 'mtg', {gibs: '', meteosat: times.mtg}), satelliteTileUrl(tile, 'iodc', {gibs: '', meteosat: times.iodc})].sort());
    expect(seen.sort()).toEqual(['iodc', 'mtg']);
    expect(drawn).toBeDefined();
    const out = (drawn!.image as unknown as {alpha: Float32Array}).alpha;
    // What reaches the screen: 0.8 across the band as everywhere, where drawing one over the other gives 0.64 at its middle.
    for (const x of [0, 200, 220, 236, 255]) expect(out[x]).toBeCloseTo(0.8, 2);
    const over = compositor();
    over.canvas.getContext('2d')!.drawImage(images.mtg as unknown as CanvasImageSource, 0, 0, 256, 256, 0, 0, 256, 256);
    over.canvas.getContext('2d')!.drawImage(images.iodc as unknown as CanvasImageSource, 0, 0, 256, 256, 0, 0, 256, 256);
    expect(over.alpha[248]).toBeLessThan(0.7);
    // Drawn again with the same parts, the same composite comes back.
    expect(layer.source()(tile)?.image).toBe(drawn?.image);
  });

  it('keeps every blended tile drawn in a frame, however many: a second frame of more than 64 builds none again', () => {
    let built = 0;
    const layer = new CloudLayer({start: (_url, done) => (done(image), () => {})}, () => {}, () => (built++, compositor().canvas));
    layer.setTimes(times);
    // Zoom 9 inside the MTG/IODC band (20-26.4 E) near the equator: 8 columns by 13 rows, each drawn from both.
    const tiles = Array.from({length: 13 * 8}, (_, i) => ({z: 9, row: 250 + Math.floor(i / 8), col: 285 + (i % 8)}));
    for (const tile of tiles) expect(satellitesFor(tile).sort()).toEqual(['iodc', 'mtg']);
    const frame = () => {
      const source = layer.source();
      for (const tile of tiles) source(tile);
      layer.settle();
    };
    frame();
    expect(built).toBe(tiles.length);
    frame();
    expect(built).toBe(tiles.length);
    // Tiles no longer drawn are let go beyond 64.
    const elsewhere = Array.from({length: 13 * 8}, (_, i) => ({z: 9, row: 270 + Math.floor(i / 8), col: 285 + (i % 8)}));
    const source = layer.source();
    for (const tile of elsewhere) source(tile);
    layer.settle();
    built = 0;
    frame();
    expect(built).toBe(tiles.length - 64);
  });

  it('asks EUMETSAT at the zoom of the map up to zoom 8', () => {
    const {layer, asked} = layerWith();
    layer.setTimes(times);
    // Zoom 10 over West Africa (MTG): its zoom-8 ancestor.
    layer.source()({z: 10, row: 484, col: 516});
    expect(asked).toEqual([satelliteTileUrl({z: 8, row: 121, col: 129}, 'mtg', {gibs: '', meteosat: times.mtg})]);
  });

  it('draws nothing and asks for nothing where no satellite sees, or before a satellite has a time', () => {
    const {layer, asked} = layerWith();
    expect(layer.source()({z: 3, row: 0, col: 1})).toBeUndefined();
    layer.setTimes({mtg: times.mtg, iodc: times.iodc});
    expect(layer.source()({z: 4, row: 6, col: 4})).toBeUndefined();
    expect(asked).toEqual([]);
  });

  it('asks for a polar tile whose centre no satellite sees when its equatorward edge reaches inside a disk', () => {
    const {layer, asked} = layerWith();
    layer.setTimes(times);
    const tile = {z: 3, row: 1, col: 3};
    layer.source()(tile);
    expect(asked).toContain(satelliteTileUrl(tile, 'mtg', {gibs: '', meteosat: times.mtg}));
  });

  it('keeps the previous image of a tile while the new one loads, and only reports a change of time', () => {
    // Only images at 03:20 ever load here; the newer one stays pending.
    const {layer} = layerWith((url) => url.includes('03:20'));
    const tile = {z: 4, row: 6, col: 4};
    expect(layer.setTimes({'goes-east': '2026-11-20T03:20:00Z'})).toBe(true);
    expect(layer.source()(tile)).toEqual({image, crop: {x: 0, y: 0, size: 1}});
    expect(layer.setTimes({'goes-east': '2026-11-20T03:20:00Z'})).toBe(false);
    expect(layer.setTimes({'goes-east': '2026-11-20T03:30:00Z'})).toBe(true);
    expect(layer.source()(tile)).toEqual({image, crop: {x: 0, y: 0, size: 1}});
  });

  describe('a tile not loaded (still coming, failed, or cancelled)', () => {
    const before = {...times, 'goes-east': '2026-11-20T03:20:00Z'};
    const at = (tile: Tile, time: string = times['goes-east']) => satelliteTileUrl(tile, 'goes-east', {gibs: time, meteosat: ''});
    // Zoom 6 over the Gulf of Mexico (GOES-East), and its ancestors.
    const tile = {z: 6, row: 27, col: 16};
    const up1 = {z: 5, row: 13, col: 8};
    const up2 = {z: 4, row: 6, col: 4};

    /** A layer whose loads finish only for the addresses the test lets through, and fail as it says. */
    function controlled(through: Set<string>) {
      const failures = new Map<string, () => void>();
      const asked: string[] = [];
      let changes = 0;
      const layer = new CloudLayer(
        {
          start(url, done, failed) {
            asked.push(url);
            if (through.has(url)) done(image);
            else failures.set(url, () => failed('transient'));
            return () => {};
          },
        },
        () => changes++,
        () => compositor().canvas,
        200,
        // The middle of the jitter: each wait as given.
        () => 0.5,
      );
      return {layer, asked, fail: (url: string) => failures.get(url)?.(), changes: () => changes};
    }

    it('is drawn from its nearest loaded ancestor at the same time, cropped to its part, and says that time', () => {
      const {layer, fail} = controlled(new Set([at(up1), at(up2), at(tile, before['goes-east'])]));
      layer.setTimes(before);
      layer.setTimes(times);
      const source = layer.source();
      source(up1);
      source(up2);
      const seen: [string, string][] = [];
      // The tile is the second column and first row of its parent's 2 × 2: the parent wins over the previous image and the grandparent.
      expect(layer.source((sat, time) => seen.push([sat, time]))(tile)).toEqual({image, crop: {x: 0, y: 1 / 2, size: 1 / 2}});
      expect(seen).toEqual([['goes-east', times['goes-east']]]);
      fail(at(tile));
      expect(layer.source()(tile)).toEqual({image, crop: {x: 0, y: 1 / 2, size: 1 / 2}});
    });

    it('falls back to the previous time only with no ancestor at this one: its own image, else its nearest ancestor, saying the older time', () => {
      const own = controlled(new Set([at(tile, before['goes-east']), at(up2, before['goes-east'])]));
      own.layer.setTimes(before);
      own.layer.source()(up2);
      own.layer.source()(tile);
      own.layer.setTimes(times);
      own.fail(at(tile));
      const seen: [string, string][] = [];
      expect(own.layer.source((sat, time) => seen.push([sat, time]))(tile)).toEqual({image, crop: {x: 0, y: 0, size: 1}});
      expect(seen).toEqual([['goes-east', before['goes-east']]]);

      const ancestor = controlled(new Set([at(up2, before['goes-east'])]));
      ancestor.layer.setTimes(before);
      ancestor.layer.source()(up2);
      ancestor.layer.setTimes(times);
      // Two levels down: column 16 % 4 = 0, row 27 % 4 = 3 of the grandparent's 4 × 4.
      expect(ancestor.layer.source()(tile)).toEqual({image, crop: {x: 0, y: 3 / 4, size: 1 / 4}});
    });

    it('is asked for again 5 seconds after a server error, the map woken to do it, not left until the next refresh', () => {
      vi.useFakeTimers();
      try {
        const {layer, asked, fail, changes} = controlled(new Set());
        layer.setTimes(times);
        layer.source()(tile);
        layer.settle();
        fail(at(tile));
        vi.advanceTimersByTime(5000);
        expect(changes()).toBe(1);
        layer.source()(tile);
        expect(asked.filter((u) => u === at(tile))).toHaveLength(2);
        // Closed, no timer is left behind.
        fail(at(tile));
        layer.close();
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it('leaves no wake timer once closed, even one for the 10-minute wait', () => {
      vi.useFakeTimers();
      try {
        const {layer, fail} = controlled(new Set());
        layer.setTimes(times);
        for (let i = 0; i < 4; i++) {
          layer.source()(tile);
          layer.settle();
          fail(at(tile));
          vi.advanceTimersByTime(60_000);
        }
        expect(vi.getTimerCount()).toBe(1);
        layer.close();
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it('across a seam, a satellite whose tile failed is drawn from a stand-in, so the pair still adds up to the cloud\'s alpha', () => {
      // As the seam test above: zoom 4, 0-22.5 E, 22-41 N; MTG's own tile fails, its zoom-3 parent (0-45 E, 0-41 N) has loaded.
      const tile = {z: 4, row: 6, col: 8};
      const parent = {z: 3, row: 3, col: 4};
      const mtgAt = (t: Tile) => satelliteTileUrl(t, 'mtg', {gibs: '', meteosat: times.mtg});
      const weighted = (sat: 'mtg' | 'iodc', t: Tile, west: number, width: number): FakeImage => ({width: 256, height: 256, alpha: Float32Array.from({length: 256}, (_, x) => 0.8 * featherWeight(sat, west + ((x + 0.5) / 256) * width, satellitesFor(t)))});
      const images = new Map<string, FakeImage>([[mtgAt(parent), weighted('mtg', parent, 0, 45)], [satelliteTileUrl(tile, 'iodc', {gibs: '', meteosat: times.iodc}), weighted('iodc', tile, 0, 22.5)]]);
      const layer = new CloudLayer(
        {
          start(url, done, failed) {
            const found = images.get(url);
            if (found) done(found as unknown as CanvasImageSource);
            else failed('transient');
            return () => {};
          },
        },
        () => {},
        () => compositor().canvas,
      );
      layer.setTimes(times);
      layer.source()(parent);
      const seen: string[] = [];
      const drawn = layer.source((sat) => seen.push(sat))(tile);
      expect(seen.sort()).toEqual(['iodc', 'mtg']);
      const out = (drawn!.image as unknown as {alpha: Float32Array}).alpha;
      for (const x of [0, 200, 220, 236, 255]) expect(out[x]).toBeCloseTo(0.8, 2);
    });
  });

  it('a stand-in needs no weights of its own: an ancestor\'s share of each satellite is the tile\'s own at every point', () => {
    // The weights depend on the point and the satellites drawn; an ancestor draws all its descendant draws and more, and
    // those more have no share there. Checked over every zoom-4 tile, against its parent and grandparent.
    for (let row = 0; row < 16; row++) {
      for (let col = 0; col < 16; col++) {
        const tile = {z: 4, row, col};
        const own = satellitesFor(tile);
        for (const k of [2, 4]) {
          const above = satellitesFor({z: 4 - Math.log2(k), row: Math.floor(row / k), col: Math.floor(col / k)});
          for (const sat of own) {
            expect(above).toContain(sat);
            for (let i = 0; i < 6; i++) {
              for (let j = 0; j < 6; j++) {
                const lon = -180 + ((col + (i + 0.5) / 6) / 16) * 360;
                const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (row + (j + 0.5) / 6)) / 16))) * 180) / Math.PI;
                expect(seamWeight(sat, lon, lat, above)).toBe(seamWeight(sat, lon, lat, own));
              }
            }
          }
        }
      }
    }
  });

  it('forgets its times when closed, so opened again it starts afresh', () => {
    const {layer} = layerWith();
    layer.setTimes(times);
    layer.close();
    expect(layer.times).toEqual({});
    expect(layer.setTimes({mtg: times.mtg})).toBe(true);
  });

  it('names a tile it has no satellite or time for with a key that is no address', () => {
    expect(cloudTileUrl({z: 3, row: 0, col: 1}, times)).toBe('none:3/0/1');
    expect(cloudTileUrl({z: 4, row: 6, col: 4}, {})).toBe('none:4/6/4');
  });
});

describe('cloudStandIn', () => {
  const urlOf = (t: Tile) => `${t.z}/${t.row}/${t.col}`;
  const from = (loaded: string[]) => (url: string) => (loaded.includes(url) ? `image ${url}` : undefined);

  it('takes the tile itself, else its nearest loaded ancestor, cropped to its part', () => {
    expect(cloudStandIn({z: 6, row: 27, col: 16}, urlOf, from(['6/27/16', '5/13/8']))).toEqual({image: 'image 6/27/16', crop: {x: 0, y: 0, size: 1}});
    expect(cloudStandIn({z: 6, row: 27, col: 16}, urlOf, from(['5/13/8', '4/6/4']))).toEqual({image: 'image 5/13/8', crop: {x: 0, y: 1 / 2, size: 1 / 2}});
    expect(cloudStandIn({z: 6, row: 27, col: 17}, urlOf, from(['4/6/4']))).toEqual({image: 'image 4/6/4', crop: {x: 1 / 4, y: 3 / 4, size: 1 / 4}});
  });

  it('crops right at the antimeridian, a level and two levels up', () => {
    // Zoom 4's last column (157.5 E to 180) is the right half of zoom 3's last, and the last quarter of zoom 2's.
    expect(cloudStandIn({z: 4, row: 5, col: 15}, urlOf, from(['3/2/7']))).toEqual({image: 'image 3/2/7', crop: {x: 1 / 2, y: 1 / 2, size: 1 / 2}});
    expect(cloudStandIn({z: 4, row: 5, col: 15}, urlOf, from(['2/1/3']))).toEqual({image: 'image 2/1/3', crop: {x: 3 / 4, y: 1 / 4, size: 1 / 4}});
    // And zoom 4's first column (180 to 157.5 W), the left edge of zoom 2's first.
    expect(cloudStandIn({z: 4, row: 5, col: 0}, urlOf, from(['2/1/0']))).toEqual({image: 'image 2/1/0', crop: {x: 0, y: 1 / 4, size: 1 / 4}});
  });

  it('goes no higher than zoom 2, the coarsest the clouds draw', () => {
    expect(cloudStandIn({z: 3, row: 2, col: 7}, urlOf, from(['1/0/1', '0/0/0']))).toBeUndefined();
    expect(cloudStandIn({z: 2, row: 1, col: 3}, urlOf, from(['1/0/1']))).toBeUndefined();
  });
});
