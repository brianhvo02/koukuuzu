import {afterEach, describe, expect, it, vi} from 'vitest';
import {NoRemoteFolderError, RemoteFile, remoteFolder} from './remote.ts';
import {resolveXplaneFolder} from './xplane.ts';

const BODY = 'abcdefghij';

/** A stand-in server for one file: plain GETs give the whole body, a Range header the bytes it names. */
function stubServer() {
  const calls: {url: string; range: string | null}[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const range = new Headers(init?.headers).get('Range');
    calls.push({url: String(input), range});
    const m = range ? /^bytes=(\d+)-(\d+)$/.exec(range) : null;
    if (m) return new Response(BODY.slice(Number(m[1]), Number(m[2]) + 1), {status: 206});
    return new Response(BODY);
  });
  vi.stubGlobal('fetch', fetch);
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('RemoteFile', () => {
  it('has the size and the base name of its URL', () => {
    const f = new RemoteFile('http://host/kuukou/api/files/xplane/Custom%20Data/earth_nav.dat', 10);
    expect([f.size, f.name]).toEqual([10, 'earth_nav.dat']);
  });

  it('reads the whole file with a plain GET', async () => {
    const calls = stubServer();
    const f = new RemoteFile('http://host/a.dat', BODY.length);
    expect(await f.text()).toBe(BODY);
    expect(new TextDecoder().decode(await f.arrayBuffer())).toBe(BODY);
    expect(calls.map((c) => c.range)).toEqual([null, null]);
  });

  it('reads a slice, and a slice of a slice, with a Range header and fetches nothing until asked', async () => {
    const calls = stubServer();
    const f = new RemoteFile('http://host/a.dat', BODY.length);
    const slice = f.slice(2, 8);
    expect(slice.size).toBe(6);
    expect(calls).toEqual([]);
    expect(new TextDecoder().decode(await slice.arrayBuffer())).toBe('cdefgh');
    expect(await slice.slice(1, 3).text()).toBe('de');
    // A slice past the end is cut at the end; a negative start counts from it.
    expect(await f.slice(-3).text()).toBe('hij');
    expect(calls.map((c) => c.range)).toEqual(['bytes=2-7', 'bytes=3-4', 'bytes=7-9']);
    expect(await f.slice(5, 5).arrayBuffer()).toHaveProperty('byteLength', 0);
    expect(calls).toHaveLength(3);
  });

  it('takes the bytes it asked for when the server ignores the Range header', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(BODY)));
    expect(await new RemoteFile('http://host/a.dat', BODY.length).slice(2, 4).text()).toBe('cd');
  });

  it('rejects when the server answers with an error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('no', {status: 404})));
    await expect(new RemoteFile('http://host/a.dat', 10).text()).rejects.toThrow(/404/);
  });
});

describe('remoteFolder', () => {
  it("turns the server's manifest into picked files that resolveXplaneFolder accepts", async () => {
    vi.stubGlobal('location', {href: 'http://host/koukuuzu/'});
    const fetch = vi.fn(async () => Response.json([{path: 'earth_nav.dat', size: 100}, {path: '1200 atc data/Earth nav data/atc.dat', size: 50}]));
    vi.stubGlobal('fetch', fetch);
    const files = await remoteFolder('xplane');
    expect(fetch).toHaveBeenCalledWith('http://host/kuukou/api/files/xplane/?manifest');
    expect(files.map((f) => [f.path, f.file.size, f.file.name])).toEqual([['earth_nav.dat', 100, 'earth_nav.dat'], ['1200 atc data/Earth nav data/atc.dat', 50, 'atc.dat']]);
    expect((files[1]!.file as unknown as RemoteFile).url).toBe('http://host/kuukou/api/files/xplane/1200%20atc%20data/Earth%20nav%20data/atc.dat');
    const folder = resolveXplaneFolder(files);
    expect(folder.navDat.size).toBe(100);
    expect(folder.atcDat?.size).toBe(50);
  });

  it('rejects when the server has no folder of that kind', async () => {
    vi.stubGlobal('location', {href: 'http://host/koukuuzu/'});
    vi.stubGlobal('fetch', vi.fn(async () => new Response('none', {status: 404})));
    await expect(remoteFolder('jeppesen')).rejects.toThrow(NoRemoteFolderError);
  });

  it('rejects with the status when the manifest fails otherwise', async () => {
    vi.stubGlobal('location', {href: 'http://host/koukuuzu/'});
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', {status: 503})));
    const failed = remoteFolder('xplane');
    await expect(failed).rejects.toThrow(/503/);
    await expect(failed).rejects.not.toThrow(NoRemoteFolderError);
  });

  it('resolves against a given app root rather than the location, as a worker under assets/ needs', async () => {
    vi.stubGlobal('location', {href: 'http://host/koukuuzu/assets/worker.js'});
    const fetch = vi.fn(async () => Response.json([{path: 'earth_nav.dat', size: 1}]));
    vi.stubGlobal('fetch', fetch);
    const files = await remoteFolder('xplane', 'http://host/koukuuzu/');
    expect(fetch).toHaveBeenCalledWith('http://host/kuukou/api/files/xplane/?manifest');
    expect((files[0]!.file as unknown as RemoteFile).url).toBe('http://host/kuukou/api/files/xplane/earth_nav.dat');
  });
});
