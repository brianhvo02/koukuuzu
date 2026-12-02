import {afterEach, expect, it, vi} from 'vitest';
import {RemoteAptDat} from './aptdat-source.ts';
import {remoteIdentity} from './airport-store.ts';

afterEach(() => vi.unstubAllGlobals());

it('reports the identity of the copy it read, which may be newer than the one first asked about', async () => {
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) =>
    init?.method === 'HEAD' ? new Response(null, {headers: {ETag: '"old"'}}) : new Response('A\n', {headers: {ETag: '"new"'}})));
  const source = new RemoteAptDat('http://server/apt.dat');
  expect(await source.identity()).toBe(remoteIdentity(new Headers({ETag: '"old"'})));
  let read: string | undefined;
  const chunks: string[] = [];
  for await (const chunk of source.text(() => {}, (identity) => (read = identity))) chunks.push(chunk);
  expect(chunks.join('')).toBe('A\n');
  expect(read).toBe(remoteIdentity(new Headers({ETag: '"new"'})));
});
