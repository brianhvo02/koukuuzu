// Where VATSpy Data Project files come from: GitHub's latest release tag (read at most once a day), then the two files at
// that tag, kept in the browser's Cache API. Nothing is committed or shipped; each user's browser fetches its own copy.
import {parseBoundaries, parseVatspyDat, type VatspyData} from './vatspy.ts';

export const VATSPY_RELEASE_URL = 'https://api.github.com/repos/vatsimnetwork/vatspy-data-project/releases/latest';
export const vatspyFileUrl = (tag: string, file: 'VATSpy.dat' | 'Boundaries.geojson') => `https://raw.githubusercontent.com/vatsimnetwork/vatspy-data-project/${tag}/${file}`;

export interface VatspyStore {get(key: string): Promise<string | undefined>; set(key: string, value: string): Promise<void>}

const CACHE_NAME = 'koukuuzu-vatspy';
const CHECK_EVERY_MS = 24 * 3_600_000;

/** The Cache API as a small key/value store; a no-op store when the browser has none. */
export function cacheStore(): VatspyStore {
  if (typeof caches === 'undefined') return {get: async () => undefined, set: async () => {}};
  const request = (key: string) => new Request(`${location.origin}/__koukuuzu-vatspy/${key}`);
  return {
    async get(key) {
      try {
        const hit = await (await caches.open(CACHE_NAME)).match(request(key));
        return hit ? await hit.text() : undefined;
      } catch {
        return undefined;
      }
    },
    async set(key, value) {
      try {
        await (await caches.open(CACHE_NAME)).put(request(key), new Response(value));
      } catch {
        // Not kept; it still applies now.
      }
    },
  };
}

function parse(dat: string, geo: string): VatspyData | undefined {
  try {
    return {...parseVatspyDat(dat), boundaries: parseBoundaries(JSON.parse(geo))};
  } catch {
    return undefined;
  }
}

/** Writes to the store; a write that fails is not kept, and never costs the caller the data it already has. */
async function keep(store: VatspyStore, entries: readonly (readonly [string, string])[]): Promise<void> {
  await Promise.allSettled(entries.map(async ([k, v]) => store.set(k, v)));
}

/** The VATSpy data, or undefined when it cannot be had. Keys held: tag, checked (ms the tag was last read), dat, geo. */
export async function loadVatspy(fetchText: (url: string) => Promise<string>, store: VatspyStore, now: number): Promise<VatspyData | undefined> {
  const [tag, checked, dat, geo] = await Promise.all(['tag', 'checked', 'dat', 'geo'].map((k) => store.get(k)));
  const cached = dat !== undefined && geo !== undefined ? parse(dat, geo) : undefined;
  if (cached && checked !== undefined && now - Number(checked) < CHECK_EVERY_MS && now >= Number(checked)) return cached;

  let latest: string | undefined;
  try {
    const name = (JSON.parse(await fetchText(VATSPY_RELEASE_URL)) as {tag_name?: unknown}).tag_name;
    if (typeof name === 'string' && /^[\w.-]+$/.test(name)) latest = name;
  } catch {
    // Unreadable: keep what is cached, or start from master.
  }
  if (latest === undefined && cached) return cached;
  if (latest !== undefined && cached && latest === tag) {
    await keep(store, [['checked', String(now)]]);
    return cached;
  }
  const useTag = latest ?? 'master';
  try {
    const [newDat, newGeo] = await Promise.all([fetchText(vatspyFileUrl(useTag, 'VATSpy.dat')), fetchText(vatspyFileUrl(useTag, 'Boundaries.geojson'))]);
    const data = parse(newDat, newGeo);
    if (!data) return cached;
    // The files first: tag and check time are written only once both are kept, so a failed file write can't label old files with the new tag.
    const files = await Promise.allSettled([store.set('dat', newDat), store.set('geo', newGeo)]);
    if (files.every((r) => r.status === 'fulfilled')) await keep(store, [['tag', useTag], ['checked', latest !== undefined ? String(now) : '0']]);
    return data;
  } catch {
    return cached;
  }
}
