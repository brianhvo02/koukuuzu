import {describe, expect, it} from 'vitest';
import {loadVatspy, vatspyFileUrl, VATSPY_RELEASE_URL, type VatspyStore} from './vatspy-source.ts';

const DAT = `[Airports]
ZZZZ|Testville|10.0|20.0|ZZZ|ZZZ-FIR|0|ZZZZ

[FIRs]
ZZZZ|Test Centre|ZZZZ|ZZZZ|ZZZZ
`;
const GEO = JSON.stringify({type: 'FeatureCollection', features: []});
const DAY = 24 * 3_600_000;

function memoryStore(): VatspyStore & {data: Map<string, string>} {
  const data = new Map<string, string>();
  return {data, get: async (k) => data.get(k), set: async (k, v) => void data.set(k, v)};
}
function fakeFetch(routes: Record<string, string | Error>) {
  const calls: string[] = [];
  const fetchText = async (url: string) => {
    calls.push(url);
    const r = routes[url];
    if (r === undefined || r instanceof Error) throw r ?? new Error('404');
    return r;
  };
  return {calls, fetchText};
}
const release = (tag: string) => JSON.stringify({tag_name: tag});
const files = (tag: string) => ({[vatspyFileUrl(tag, 'VATSpy.dat')]: DAT, [vatspyFileUrl(tag, 'Boundaries.geojson')]: GEO});

describe('loadVatspy', () => {
  it('writes the tag and check time only when both files were kept', async () => {
    const data = new Map<string, string>();
    const store: VatspyStore = {get: async (k) => data.get(k), set: async (k, v) => { if (k === 'dat') throw new Error('quota'); data.set(k, v); }};
    const f = fakeFetch({[VATSPY_RELEASE_URL]: release('v2'), ...files('v2')});
    expect((await loadVatspy(f.fetchText, store, 1000))?.airports[0]?.icao).toBe('ZZZZ');
    expect(data.has('tag')).toBe(false);
    expect(data.has('checked')).toBe(false);
  });
  it('still returns freshly fetched data when the store rejects the writes', async () => {
    const store: VatspyStore = {get: async () => undefined, set: async () => { throw new Error('quota'); }};
    const f = fakeFetch({[VATSPY_RELEASE_URL]: release('v1'), ...files('v1')});
    expect((await loadVatspy(f.fetchText, store, 1000))?.airports[0]?.icao).toBe('ZZZZ');
  });
  it('fetches both files at the release tag and stores them with the tag and check time', async () => {
    const store = memoryStore();
    const f = fakeFetch({[VATSPY_RELEASE_URL]: release('v1'), ...files('v1')});
    const data = await loadVatspy(f.fetchText, store, 1000);
    expect(data?.airports[0]?.icao).toBe('ZZZZ');
    expect(f.calls).toEqual([VATSPY_RELEASE_URL, vatspyFileUrl('v1', 'VATSpy.dat'), vatspyFileUrl('v1', 'Boundaries.geojson')]);
    const values = [...store.data.values()];
    expect(values).toContain('v1');
    expect(values).toContain('1000');
    expect(values).toContain(DAT);
    expect(values).toContain(GEO);
  });
  it('asks nothing within 24 h of the check', async () => {
    const store = memoryStore();
    await loadVatspy(fakeFetch({[VATSPY_RELEASE_URL]: release('v1'), ...files('v1')}).fetchText, store, 1000);
    const f = fakeFetch({});
    const data = await loadVatspy(f.fetchText, store, 1000 + DAY - 1);
    expect(f.calls).toEqual([]);
    expect(data?.airports).toHaveLength(1);
  });
  it('after 24 h with the same tag asks only for the release', async () => {
    const store = memoryStore();
    await loadVatspy(fakeFetch({[VATSPY_RELEASE_URL]: release('v1'), ...files('v1')}).fetchText, store, 1000);
    const f = fakeFetch({[VATSPY_RELEASE_URL]: release('v1')});
    const data = await loadVatspy(f.fetchText, store, 1000 + DAY);
    expect(f.calls).toEqual([VATSPY_RELEASE_URL]);
    expect(data?.airports).toHaveLength(1);
    expect(store.data.get('checked')).toBe(String(1000 + DAY));
  });
  it('after 24 h with a new tag fetches the new files', async () => {
    const store = memoryStore();
    await loadVatspy(fakeFetch({[VATSPY_RELEASE_URL]: release('v1'), ...files('v1')}).fetchText, store, 1000);
    const f = fakeFetch({[VATSPY_RELEASE_URL]: release('v2'), ...files('v2')});
    await loadVatspy(f.fetchText, store, 1000 + DAY);
    expect(f.calls).toHaveLength(3);
    expect(store.data.get('tag')).toBe('v2');
  });
  it('uses master when the release is unreadable and nothing is cached', async () => {
    const f = fakeFetch({[VATSPY_RELEASE_URL]: new Error('403'), ...files('master')});
    const data = await loadVatspy(f.fetchText, memoryStore(), 1000);
    expect(data?.airports).toHaveLength(1);
    expect(f.calls[1]).toBe(vatspyFileUrl('master', 'VATSpy.dat'));
  });
  it('keeps the cached data, fetching no files, when the release is unreadable', async () => {
    const store = memoryStore();
    await loadVatspy(fakeFetch({[VATSPY_RELEASE_URL]: release('v1'), ...files('v1')}).fetchText, store, 1000);
    const f = fakeFetch({[VATSPY_RELEASE_URL]: new Error('403')});
    const data = await loadVatspy(f.fetchText, store, 1000 + 2 * DAY);
    expect(f.calls).toEqual([VATSPY_RELEASE_URL]);
    expect(data?.airports).toHaveLength(1);
  });
  it('keeps the cached data when a new tag cannot be fetched', async () => {
    const store = memoryStore();
    await loadVatspy(fakeFetch({[VATSPY_RELEASE_URL]: release('v1'), ...files('v1')}).fetchText, store, 1000);
    const data = await loadVatspy(fakeFetch({[VATSPY_RELEASE_URL]: release('v2')}).fetchText, store, 1000 + 2 * DAY);
    expect(data?.airports).toHaveLength(1);
    expect(store.data.get('tag')).toBe('v1');
  });
  it('gives undefined when the files fail and nothing is cached', async () => {
    const f = fakeFetch({[VATSPY_RELEASE_URL]: release('v1')});
    expect(await loadVatspy(f.fetchText, memoryStore(), 1000)).toBeUndefined();
  });
});
