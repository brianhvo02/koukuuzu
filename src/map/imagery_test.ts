import {describe, expect, it, vi} from 'vitest';
import {TileCache, WORLD_LAT, tileUrl, tilesOnScreen, type LoadFailure} from './imagery.ts';

describe('imagery tiles (EOX Sentinel-2 cloudless, WGS84 grid)', () => {
  it('the tile URL: level, row from the north, column from 180°W', () => {
    expect(tileUrl({z: 3, row: 2, col: 5})).toBe('https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025/default/WGS84/3/2/5.jpg');
  });

  it('picks the level whose tiles are about 256 px on screen and covers the screen with strips', () => {
    // 16 px per chart unit at 40.64°N: a tile of latitude is about 256 px once reprojected, so level 10.
    const centre = {lat: 40.64, lon: -73.78};
    const view = {scale: 16, offsetX: 500, offsetY: 400, dpr: 1, fitScale: 16};
    const tiles = tilesOnScreen(centre, view, 1000, 800);
    expect(new Set(tiles.map((t) => t.z))).toEqual(new Set([10]));
    // Each tile's column box (chart units) and its strips (top to bottom, touching) cover the screen.
    const left = Math.min(...tiles.map((t) => t.x));
    const right = Math.max(...tiles.map((t) => t.x + t.width));
    const top = Math.min(...tiles.flatMap((t) => t.strips.map((s) => s.y)));
    const bottom = Math.max(...tiles.flatMap((t) => t.strips.map((s) => s.y + s.height)));
    expect(left * 16 + 500).toBeLessThanOrEqual(0);
    expect(right * 16 + 500).toBeGreaterThanOrEqual(1000);
    expect(top * 16 + 400).toBeLessThanOrEqual(0);
    expect(bottom * 16 + 400).toBeGreaterThanOrEqual(800);
    // The tile JFK is in: 0.17578125° tiles from 90°N and 180°W.
    const size = 180 / 2 ** 10;
    expect(tiles).toContainEqual(expect.objectContaining({z: 10, row: Math.floor((90 - 40.64) / size), col: Math.floor((180 - 73.78) / size)}));
    // Its strips run top to bottom and touch; the last reaches the tile's foot.
    const jfk = tiles.find((t) => t.row === Math.floor((90 - 40.64) / size) && t.col === Math.floor((180 - 73.78) / size))!;
    for (let i = 1; i < jfk.strips.length; i++) expect(jfk.strips[i]!.y).toBeCloseTo(jfk.strips[i - 1]!.y + jfk.strips[i - 1]!.height, 6);
    expect(jfk.strips.at(-1)!.bottom).toBe(1);
  });

  it('wraps columns across 180°, stops at the poles, and bends low levels into several strips', () => {
    const view = {scale: 0.05, offsetX: 500, offsetY: 400, dpr: 1, fitScale: 0.05};
    const tiles = tilesOnScreen({lat: 0, lon: 179}, view, 1000, 800);
    // 0.05 px per chart unit: level 2's 45° tiles.
    expect(new Set(tiles.map((t) => t.z))).toEqual(new Set([2]));
    expect(new Set(tiles.map((t) => t.col)).size).toBe(8);
    for (const t of tiles) {
      expect(t.col).toBeGreaterThanOrEqual(0);
      expect(t.col).toBeLessThan(2 ** (t.z + 1));
      expect(t.row).toBeGreaterThanOrEqual(0);
      expect(t.row).toBeLessThan(2 ** t.z);
      expect(t.strips.length).toBeGreaterThan(1);
    }
  });
});

describe('imagery strips near the poles', () => {
  it('never draw beyond the Mercator-safe latitudes', () => {
    const view = {scale: 0.05, offsetX: 500, offsetY: 400, dpr: 1, fitScale: 0.05};
    for (const lat of [89, -89]) {
      const centre = {lat, lon: 0};
      const tiles = tilesOnScreen(centre, view, 1000, 800);
      const size = 180 / 2 ** tiles[0]!.z;
      expect(tiles.length).toBeGreaterThan(0);
      const lats = (t: (typeof tiles)[number], f: number) => 90 - t.row * size - f * size;
      for (const t of tiles) {
        expect(t.strips.length).toBeGreaterThan(0);
        for (const s of t.strips) {
          expect(Number.isFinite(s.y) && Number.isFinite(s.height)).toBe(true);
          expect(s.height).toBeGreaterThan(0);
          expect(s.bottom).toBeGreaterThan(s.top);
          expect(lats(t, s.top)).toBeLessThanOrEqual(WORLD_LAT + 1e-9);
          expect(lats(t, s.bottom)).toBeGreaterThanOrEqual(-WORLD_LAT - 1e-9);
        }
      }
    }
  });
});

describe('TileCache', () => {
  /** A loader whose loads finish or fail when the test says, recording what was asked for and cancelled. */
  function fakeLoader() {
    const pending = new Map<string, {loaded: (image: string) => void; failed: (why?: LoadFailure, after?: number) => void}>();
    const started: string[] = [];
    const cancelled: string[] = [];
    return {
      started,
      cancelled,
      finish: (url: string) => pending.get(url)?.loaded(`image of ${url}`),
      fail: (url: string, why?: LoadFailure, after?: number) => pending.get(url)?.failed(why, after),
      loader: {
        start(url: string, loaded: (image: string) => void, failed: (why?: LoadFailure, after?: number) => void) {
          started.push(url);
          pending.set(url, {loaded, failed});
          return () => cancelled.push(url);
        },
      },
    };
  }
  const t = (z: number, row: number, col: number) => ({z, row, col});

  it('asks for a tile once, and has it once loaded', () => {
    const f = fakeLoader();
    let changes = 0;
    const cache = new TileCache(f.loader, () => changes++);
    expect(cache.get(t(3, 2, 5))).toBeUndefined();
    expect(cache.get(t(3, 2, 5))).toBeUndefined();
    expect(f.started).toEqual([tileUrl(t(3, 2, 5))]);
    f.finish(tileUrl(t(3, 2, 5)));
    expect(changes).toBe(1);
    expect(cache.get(t(3, 2, 5))).toEqual({image: `image of ${tileUrl(t(3, 2, 5))}`, crop: {x: 0, y: 0, size: 1}});
  });

  it('peeks at a loaded image by its address without asking for anything', () => {
    const f = fakeLoader();
    const cache = new TileCache(f.loader, () => {});
    expect(cache.peek(tileUrl(t(3, 2, 5)))).toBeUndefined();
    expect(f.started).toEqual([]);
    cache.get(t(3, 2, 5));
    expect(cache.peek(tileUrl(t(3, 2, 5)))).toBeUndefined();
    f.finish(tileUrl(t(3, 2, 5)));
    expect(cache.peek(tileUrl(t(3, 2, 5)))).toBe(`image of ${tileUrl(t(3, 2, 5))}`);
    expect(f.started).toHaveLength(1);
  });

  it("cancels the loads of tiles not asked for since the last frame, so zooming through levels doesn't queue up stale ones", () => {
    const f = fakeLoader();
    const cache = new TileCache(f.loader, () => {});
    cache.get(t(10, 1, 1));
    cache.get(t(10, 1, 2));
    cache.settle();
    // The next frame is a level deeper.
    cache.get(t(11, 2, 2));
    cache.settle();
    expect(f.cancelled).toEqual([tileUrl(t(10, 1, 1)), tileUrl(t(10, 1, 2))]);
    // Asked for again later, it's asked for afresh.
    cache.get(t(10, 1, 1));
    expect(f.started.filter((u) => u === tileUrl(t(10, 1, 1)))).toHaveLength(2);
  });

  it('while a tile loads, the nearest loaded tile above it stands in, cropped to its part', () => {
    const f = fakeLoader();
    const cache = new TileCache(f.loader, () => {});
    cache.get(t(10, 100, 200));
    f.finish(tileUrl(t(10, 100, 200)));
    // Two levels down, row 403 and column 801 lie in that tile: the second column and last row of its 4 × 4.
    expect(cache.get(t(12, 403, 801))).toEqual({image: `image of ${tileUrl(t(10, 100, 200))}`, crop: {x: 1 / 4, y: 3 / 4, size: 1 / 4}});
  });

  it('retries a tile that failed, after a pause', () => {
    const f = fakeLoader();
    let now = 0;
    const cache = new TileCache(f.loader, () => {}, () => now);
    cache.get(t(5, 1, 1));
    f.fail(tileUrl(t(5, 1, 1)));
    cache.get(t(5, 1, 1));
    expect(f.started).toHaveLength(1);
    now = 6000;
    cache.get(t(5, 1, 1));
    expect(f.started).toHaveLength(2);
  });

  describe('with soon retries (as the clouds ask: 5, 15 and 45 seconds, then 10 minutes)', () => {
    const retry = {soon: [5000, 15_000, 45_000], later: 600_000, timeouts: 3};
    const url = tileUrl(t(5, 1, 1));
    /** A cache on fake timers, its changes counted; `frame` asks for the tile and settles, as a drawn frame does. */
    function soonCache() {
      vi.useFakeTimers();
      const f = fakeLoader();
      const seen = {changes: 0};
      const cache = new TileCache(f.loader, () => seen.changes++, undefined, 400, tileUrl, retry);
      const frame = () => {
        cache.get(t(5, 1, 1));
        cache.settle();
      };
      return {f, seen, cache, frame};
    }

    it('asks again for a tile a server error failed after 5, 15 and 45 seconds, a timer waking the map each time; then not before 10 minutes', () => {
      try {
        const {f, seen, frame} = soonCache();
        frame();
        let at = 0;
        for (const wait of [5000, 15_000, 45_000]) {
          f.fail(url, 'transient');
          const changes = seen.changes;
          vi.advanceTimersByTime(wait - 1);
          frame();
          expect(seen.changes).toBe(changes);
          expect(f.started).toHaveLength(1 + at);
          vi.advanceTimersByTime(1);
          // The map is drawn again, and that frame asks for the tile afresh.
          expect(seen.changes).toBe(changes + 1);
          frame();
          expect(f.started).toHaveLength(2 + at);
          at++;
        }
        f.fail(url, 'transient');
        const changes = seen.changes;
        vi.advanceTimersByTime(599_999);
        frame();
        expect(f.started).toHaveLength(4);
        expect(seen.changes).toBe(changes);
        vi.advanceTimersByTime(1);
        frame();
        expect(f.started).toHaveLength(5);
      } finally {
        vi.useRealTimers();
      }
    });

    it('waits the long pause for a tile the server refused (a 4xx), a timer waking the map once it is up', () => {
      try {
        const {f, seen, frame} = soonCache();
        frame();
        f.fail(url, 'lasting');
        vi.advanceTimersByTime(60_000);
        frame();
        expect(f.started).toHaveLength(1);
        expect(seen.changes).toBe(0);
        vi.advanceTimersByTime(539_999);
        expect(seen.changes).toBe(0);
        // A still map draws no frame of its own: the timer wakes it, and that frame asks again.
        vi.advanceTimersByTime(1);
        expect(seen.changes).toBe(1);
        frame();
        expect(f.started).toHaveLength(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it('wakes the map for the long pause after the quick retries too', () => {
      try {
        const {f, seen, frame} = soonCache();
        frame();
        for (const wait of [5000, 15_000, 45_000]) {
          f.fail(url, 'transient');
          vi.advanceTimersByTime(wait);
          frame();
        }
        f.fail(url, 'transient');
        const changes = seen.changes;
        vi.advanceTimersByTime(599_999);
        expect(seen.changes).toBe(changes);
        vi.advanceTimersByTime(1);
        expect(seen.changes).toBe(changes + 1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('spreads each wait by up to the jitter either way, from the random source given', () => {
      vi.useFakeTimers();
      try {
        for (const [random, wait] of [[0, 4000], [0.5, 5000], [0.999_999_9, 6000]] as const) {
          const f = fakeLoader();
          const seen = {changes: 0};
          const cache = new TileCache(f.loader, () => seen.changes++, undefined, 400, tileUrl, {...retry, jitter: 0.2}, () => random);
          cache.get(t(5, 1, 1));
          cache.settle();
          f.fail(url, 'transient');
          vi.advanceTimersByTime(wait - 2);
          expect(seen.changes).toBe(0);
          vi.advanceTimersByTime(2);
          expect(seen.changes).toBe(1);
          cache.dispose();
        }
      } finally {
        vi.useRealTimers();
      }
    });

    it("waits as long as a server's Retry-After asks if longer than the step, but never beyond the long pause", () => {
      try {
        for (const [after, wait] of [[30_000, 30_000], [1000, 5000], [7_200_000, 600_000]] as const) {
          const {f, seen, cache, frame} = soonCache();
          frame();
          f.fail(url, 'transient', after);
          vi.advanceTimersByTime(wait - 1);
          expect(seen.changes).toBe(0);
          vi.advanceTimersByTime(1);
          expect(seen.changes).toBe(1);
          cache.dispose();
          vi.useRealTimers();
        }
      } finally {
        vi.useRealTimers();
      }
    });

    it('retries a timed-out tile at the quick step without using up the quick retries, up to a few times; beyond that a timeout counts', () => {
      try {
        const {f, seen, frame} = soonCache();
        frame();
        /** Fails the tile as said and returns the wait until the map is woken. */
        const waitAfter = (why: 'transient' | 'timeout') => {
          f.fail(url, why);
          const changes = seen.changes;
          let waited = 0;
          while (seen.changes === changes && waited < 700_000) {
            vi.advanceTimersByTime(1000);
            waited += 1000;
          }
          frame();
          return waited;
        };
        // Three timeouts each wait the first step; the server errors after still have all three quick retries.
        expect([waitAfter('timeout'), waitAfter('timeout'), waitAfter('timeout'), waitAfter('transient'), waitAfter('transient')]).toEqual([5000, 5000, 5000, 5000, 15_000]);
        // Past three, a timeout counts as a failure: it waits the next step and uses it up.
        expect([waitAfter('timeout'), waitAfter('transient')]).toEqual([45_000, 600_000]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('fires no wake for a failed tile no frame draws', () => {
      try {
        const {f, seen, cache, frame} = soonCache();
        frame();
        f.fail(url, 'transient');
        // A frame elsewhere: the failed tile is no longer drawn.
        cache.get(t(5, 2, 2));
        cache.settle();
        expect(vi.getTimerCount()).toBe(0);
        vi.advanceTimersByTime(600_000);
        expect(seen.changes).toBe(0);
        frame();
        expect(f.started.filter((u) => u === url)).toHaveLength(2);
        // Nothing of it was left to cancel (only the other tile's load, not drawn by the last frame).
        expect(f.cancelled).toEqual([tileUrl(t(5, 2, 2))]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('counts no failure for a load cancelled because the map moved', () => {
      try {
        const {f, cache, frame} = soonCache();
        frame();
        // A frame elsewhere cancels it; asked for again it starts afresh, and its first failure waits 5 seconds, not 15.
        cache.get(t(5, 2, 2));
        cache.settle();
        expect(f.cancelled).toEqual([url]);
        frame();
        f.fail(url, 'transient');
        vi.advanceTimersByTime(5000);
        frame();
        expect(f.started.filter((u) => u === url)).toHaveLength(3);
      } finally {
        vi.useRealTimers();
      }
    });

    it('wakes the map once for many tiles failing together, and asks again only for those still on screen', () => {
      try {
        const {f, seen, cache} = soonCache();
        const tiles = [1, 2, 3, 4].map((col) => t(5, 1, col));
        for (const tile of tiles) cache.get(tile);
        cache.settle();
        for (const tile of tiles) f.fail(tileUrl(tile), 'transient');
        vi.advanceTimersByTime(5000);
        expect(seen.changes).toBe(1);
        expect(vi.getTimerCount()).toBe(0);
        // Only the first two are still drawn.
        cache.get(tiles[0]!);
        cache.get(tiles[1]!);
        cache.settle();
        expect(f.started).toHaveLength(6);
      } finally {
        vi.useRealTimers();
      }
    });

    it('leaves no timer once disposed', () => {
      try {
        const {f, seen, cache, frame} = soonCache();
        frame();
        f.fail(url, 'transient');
        expect(vi.getTimerCount()).toBe(1);
        cache.dispose();
        expect(vi.getTimerCount()).toBe(0);
        vi.advanceTimersByTime(60_000);
        expect(seen.changes).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('keeps the wait of a failed tile that leaves the screen and comes back before it is up, whatever the policy', () => {
    vi.useFakeTimers();
    try {
      for (const retry of [undefined, {soon: [5000, 15_000, 45_000], later: 600_000, timeouts: 3}]) {
        const f = fakeLoader();
        let changes = 0;
        const cache = new TileCache(f.loader, () => changes++, undefined, 400, tileUrl, retry);
        const url = tileUrl(t(5, 1, 1));
        const frame = (tile = t(5, 1, 1)) => {
          cache.get(tile);
          cache.settle();
        };
        frame();
        f.fail(url, 'transient');
        // A pinch across a zoom level: a frame without it, then with it again, well inside its 5 seconds.
        frame(t(6, 2, 2));
        vi.advanceTimersByTime(2000);
        frame();
        frame(t(6, 2, 2));
        frame();
        expect(f.started.filter((u) => u === url)).toHaveLength(1);
        vi.advanceTimersByTime(3000);
        // Back on screen, the clouds' timer wakes the map for it again; EOX's next frame asks.
        if (retry) expect(changes).toBe(1);
        frame();
        expect(f.started.filter((u) => u === url)).toHaveLength(2);
        cache.dispose();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets go of a failed tile no frame drew once its wait is up: back on screen it starts afresh', () => {
    vi.useFakeTimers();
    try {
      const f = fakeLoader();
      const cache = new TileCache(f.loader, () => {}, undefined, 400, tileUrl, {soon: [5000, 15_000, 45_000], later: 600_000});
      const url = tileUrl(t(5, 1, 1));
      cache.get(t(5, 1, 1));
      cache.settle();
      f.fail(url, 'transient');
      vi.advanceTimersByTime(5000);
      // Off screen with its wait up: let go, so its next failure waits the first step again, not the second.
      cache.get(t(6, 2, 2));
      cache.settle();
      cache.get(t(5, 1, 1));
      cache.settle();
      f.fail(url, 'transient');
      vi.advanceTimersByTime(4999);
      cache.get(t(5, 1, 1));
      expect(f.started.filter((u) => u === url)).toHaveLength(2);
      vi.advanceTimersByTime(1);
      cache.get(t(5, 1, 1));
      expect(f.started.filter((u) => u === url)).toHaveLength(3);
      cache.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("retries EOX's imagery as before: by the next frame 5 seconds on, with no timer", () => {
    vi.useFakeTimers();
    try {
      const f = fakeLoader();
      let changes = 0;
      const cache = new TileCache(f.loader, () => changes++);
      cache.get(t(5, 1, 1));
      cache.settle();
      f.fail(tileUrl(t(5, 1, 1)));
      expect(vi.getTimerCount()).toBe(0);
      vi.advanceTimersByTime(5000);
      expect(changes).toBe(0);
      cache.get(t(5, 1, 1));
      expect(f.started).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a tile standing in for another as recently drawn, so the limit lets go of others first', () => {
    for (const via of ['get', 'peek'] as const) {
      const f = fakeLoader();
      const cache = new TileCache(f.loader, () => {}, () => 0, 2);
      const [a, b, c] = [t(4, 1, 1), t(4, 1, 2), t(4, 1, 3)];
      for (const tile of [a, b]) {
        cache.get(tile);
        f.finish(tileUrl(tile));
      }
      // A drawn as its child's stand-in (by the cache, or peeked at by a layer's own stand-in), B not drawn.
      if (via === 'get') expect(cache.get(t(5, 2, 2))?.image).toBe(`image of ${tileUrl(a)}`);
      else cache.peek(tileUrl(a));
      cache.get(c);
      f.finish(tileUrl(c));
      expect([cache.peek(tileUrl(a)), cache.peek(tileUrl(b))]).toEqual([`image of ${tileUrl(a)}`, undefined]);
    }
  });

  it('hears a loader that answers at once: a tile loaded or failed inside start has no load left to cancel', () => {
    const cancelled: string[] = [];
    const cache = new TileCache<string>(
      {
        start(url, loaded, failed) {
          if (url === tileUrl(t(5, 1, 1))) loaded('at once');
          else failed('transient');
          return () => cancelled.push(url);
        },
      },
      () => {},
    );
    cache.get(t(5, 1, 1));
    cache.get(t(5, 1, 2));
    cache.settle();
    // Neither is drawn now: the loaded image stays, and nothing is cancelled.
    cache.settle();
    expect(cancelled).toEqual([]);
    expect(cache.peek(tileUrl(t(5, 1, 1)))).toBe('at once');
  });

  it('lets go of the tiles drawn longest ago beyond its limit', () => {
    const f = fakeLoader();
    const cache = new TileCache(f.loader, () => {}, () => 0, 2);
    for (const col of [1, 2, 3]) {
      cache.get(t(5, 1, col));
      f.finish(tileUrl(t(5, 1, col)));
    }
    cache.get(t(5, 1, 1));
    expect(f.started).toHaveLength(4);
  });
});
