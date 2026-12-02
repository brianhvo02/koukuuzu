import 'fake-indexeddb/auto';
import {describe, expect, it} from 'vitest';
import type {AirportIndex} from './airport-index.ts';
import {fileIdentity, INDEX_FORMAT, loadStoredIndex, remoteIdentity, storeIndex} from './airport-store.ts';

const index = (): AirportIndex => ({airports: new Map([['KTST', {icao: 'KTST', name: 'Test', city: '', state: '', country: '', runways: [], frequencies: []}]]), others: new Map([['TST', [{icao: 'KTST', name: 'Test', city: '', state: '', country: '', runways: [], frequencies: []}]]])});

describe('airport index store', () => {
  it('gives back what it stored, for the same identity only', async () => {
    await storeIndex('apt.dat:10:5:f1', index());
    expect((await loadStoredIndex('apt.dat:10:5:f1'))?.airports.get('KTST')?.name).toBe('Test');
    expect((await loadStoredIndex('apt.dat:10:5:f1'))?.others.get('TST')?.[0]?.icao).toBe('KTST');
    expect(await loadStoredIndex('apt.dat:11:5:f1')).toBeUndefined();
  });

  it('keeps one index: a new file replaces the old', async () => {
    await storeIndex('a', index());
    await storeIndex('b', index());
    expect(await loadStoredIndex('a')).toBeUndefined();
    expect(await loadStoredIndex('b')).toBeDefined();
  });
});

describe('fileIdentity', () => {
  it('follows size, date and format', () => {
    const f = new File(['x'], 'apt.dat', {lastModified: 7});
    expect(fileIdentity(f)).toBe(`apt.dat:1:7:f${INDEX_FORMAT}`);
    expect(fileIdentity(new Blob(['x']))).toBeUndefined();
  });
});

describe('remoteIdentity', () => {
  const id = (v: string): string => `apt.dat:remote:${v}:f${INDEX_FORMAT}`;
  it('uses the ETag alone', () => expect(remoteIdentity(new Headers({ETag: '"abc"'}))).toBe(id('"abc"')));
  it('uses Last-Modified alone', () => expect(remoteIdentity(new Headers({'Last-Modified': 'Fri, 20 Nov 2026 00:00:00 GMT'}))).toBe(id('Fri, 20 Nov 2026 00:00:00 GMT')));
  it('prefers the ETag when both are present', () => expect(remoteIdentity(new Headers({ETag: '"abc"', 'Last-Modified': 'x'}))).toBe(id('"abc"')));
  it('is undefined with neither', () => expect(remoteIdentity(new Headers())).toBeUndefined());
});
