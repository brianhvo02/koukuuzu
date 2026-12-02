import {afterEach, describe, expect, it, vi} from 'vitest';
import type {DirHandle, FileHandle} from '../folder/pick.ts';
import type {XplaneFolder} from '../folder/xplane.ts';
import {resolveXplaneFolderWithRoot} from '../folder/xplane.ts';
import {cifpSource, permissionLost} from './cifp-source.ts';

const folder = (extra: Partial<XplaneFolder> = {}): XplaneFolder => ({base: '', navDat: new File([''], 'earth_nav.dat'), cifp: new Map(), ...extra});

function fakeDir(name: string, calls: string[], entries: Record<string, DirHandle | File | Error> = {}): DirHandle {
  const pull = (kind: string, n: string) => {
    calls.push(`${kind}:${n}`);
    const hit = entries[n];
    if (hit instanceof Error) throw hit;
    if (hit === undefined) throw new DOMException('not found', 'NotFoundError');
    return hit;
  };
  return {
    kind: 'directory',
    name,
    async *values() {
      for (const [n, v] of Object.entries(entries)) {
        if (v instanceof File) yield {kind: 'file', name: n, getFile: async () => v} satisfies FileHandle;
        else if (!(v instanceof Error)) yield v;
      }
    },
    getDirectoryHandle: async (n) => pull('dir', n) as DirHandle,
    getFileHandle: async (n) => ({kind: 'file', name: n, getFile: async () => pull('file', n) as File}),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('cifpSource', () => {
  it('reads an airport from the picked list', async () => {
    const file = new File(['SID'], 'KTST.dat');
    const read = cifpSource(folder({cifp: new Map([['KTST', file]])}));
    expect(await read('ktst')).toBe(file);
  });

  it('reads from the base directory handle: CIFP, then the file', async () => {
    const calls: string[] = [];
    const file = new File(['SID'], 'KTST.dat');
    const baseDir = fakeDir('base', calls, {CIFP: fakeDir('CIFP', calls, {'KTST.dat': file})});
    expect(await cifpSource(folder({baseDir}))('KTST')).toBe(file);
    expect(calls).toEqual(['dir:CIFP', 'file:KTST.dat']);
  });

  it('calls getDirectoryHandle then getFileHandle', async () => {
    const order: string[] = [];
    const file = new File(['x'], 'KTST.dat');
    const cifp = {...fakeDir('CIFP', []), getFileHandle: async (n: string) => (order.push(`file:${n}`), {kind: 'file' as const, name: n, getFile: async () => file})};
    const baseDir = {...fakeDir('base', []), getDirectoryHandle: async (n: string) => (order.push(`dir:${n}`), cifp)};
    await cifpSource(folder({baseDir}))('KTST');
    expect(order).toEqual(['dir:CIFP', 'file:KTST.dat']);
  });

  it('gives undefined for a missing airport without losing permission', async () => {
    const baseDir = fakeDir('base', [], {CIFP: fakeDir('CIFP', [], {})});
    expect(await cifpSource(folder({baseDir}))('KNOP')).toBeUndefined();
    expect(permissionLost()).toBe(false);
  });

  it('gives undefined and flags permissionLost on NotAllowedError', async () => {
    const baseDir = fakeDir('base', [], {CIFP: new DOMException('denied', 'NotAllowedError') as unknown as Error});
    expect(await cifpSource(folder({baseDir}))('KTST')).toBeUndefined();
    expect(permissionLost()).toBe(true);
    cifpSource(folder()); // a new source starts clean
    expect(permissionLost()).toBe(false);
  });

  it('fetches from the server beside the app when a remote is given', async () => {
    const fetchMock = vi.fn(async () => new Response('SID'));
    vi.stubGlobal('fetch', fetchMock);
    const blob = await cifpSource(folder(), {appRoot: 'https://host.test/koukuuzu/'})('KTST');
    expect(await blob?.text()).toBe('SID');
    expect(fetchMock).toHaveBeenCalledWith('https://host.test/kuukou/api/files/xplane/CIFP/KTST.dat');
  });

  it('gives undefined when the server lacks the airport or the fetch fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', {status: 404})));
    expect(await cifpSource(folder(), {appRoot: 'https://host.test/koukuuzu/'})('KNOP')).toBeUndefined();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    expect(await cifpSource(folder(), {appRoot: 'https://host.test/koukuuzu/'})('KNOP')).toBeUndefined();
  });

  it('has nothing to read from without a list, handle or remote', async () => {
    expect(await cifpSource(folder())('KTST')).toBeUndefined();
  });
});

describe('resolveXplaneFolderWithRoot', () => {
  const nav = {path: 'Custom Data/earth_nav.dat', file: new File([''], 'earth_nav.dat')};
  it('finds only the chosen base under the picked root', async () => {
    const calls: string[] = [];
    const custom = fakeDir('Custom Data', calls);
    const root = fakeDir('X-Plane 12', calls, {'Custom Data': custom, Resources: fakeDir('Resources', calls)});
    const resolved = await resolveXplaneFolderWithRoot([nav], root);
    expect(resolved.base).toBe('Custom Data/');
    expect(resolved.baseDir).toBe(custom);
    expect(calls).toEqual(['dir:Custom Data']);
  });

  it('walks nested base segments, case-insensitively when the exact name throws', async () => {
    const data = fakeDir('default data', []);
    const resources = fakeDir('resources', [], {'default data': data});
    const root = fakeDir('root', [], {resources});
    const resolved = await resolveXplaneFolderWithRoot([{path: 'resources/default data/earth_nav.dat', file: nav.file}], root);
    expect(resolved.baseDir).toBe(data);
  });

  it('uses the root itself for the base \'\' and leaves baseDir off without a root', async () => {
    const root = fakeDir('Custom Data', []);
    expect((await resolveXplaneFolderWithRoot([{path: 'earth_nav.dat', file: nav.file}], root)).baseDir).toBe(root);
    expect((await resolveXplaneFolderWithRoot([{path: 'earth_nav.dat', file: nav.file}])).baseDir).toBeUndefined();
  });
});
