import {describe, expect, it} from 'vitest';
import type {PlacedStation} from '../online/vatspy.ts';
import {atcEmptyNote, atcRows} from './online-atc.tsx';

const square = (lat: number, lon: number) => [{lat, lon}, {lat, lon: lon + 1}, {lat: lat + 1, lon: lon + 1}, {lat: lat + 1, lon}];
const st = (callsign: string, kind: PlacedStation['kind'], airport?: string, ring?: {lat: number; lon: number}[]): PlacedStation => ({callsign, kind, frequency: '121.400', airport, ...(ring ? {sectors: [{name: 'Test', polygons: [[ring]]}]} : {})});
/** KXYZ sits at 0.5, 0.5, inside the square at 0, 0. */
const kxyz = {lat: 0.5, lon: 0.5, fir: 'KXZ'};

describe('atcRows', () => {
  it('orders ATIS, DEL, GND, TWR, APP for the airport, then CTR', () => {
    const all = [st('KXYZ_APP', 'app', 'KXYZ'), st('KXYZ_TWR', 'twr', 'KXYZ'), st('KXZ_CTR', 'ctr', undefined, square(0, 0)), st('KXYZ_ATIS', 'atis', 'KXYZ'), st('KXYZ_GND', 'gnd', 'KXYZ'), st('KXYZ_DEL', 'del', 'KXYZ')];
    expect(atcRows(all, 'KXYZ', kxyz).map((s) => s.callsign)).toEqual(['KXYZ_ATIS', 'KXYZ_DEL', 'KXYZ_GND', 'KXYZ_TWR', 'KXYZ_APP', 'KXZ_CTR']);
  });
  it('leaves out other airports and centres whose sectors are elsewhere', () => {
    const all = [st('KABC_TWR', 'twr', 'KABC'), st('KXYZ_TWR', 'twr', 'KXYZ'), st('KQQQ_CTR', 'ctr', undefined, square(5, 5))];
    expect(atcRows(all, 'KXYZ', kxyz).map((s) => s.callsign)).toEqual(['KXYZ_TWR']);
  });
  it('lists the sub-sector over the airport and not its sibling', () => {
    const all = [{...st('TSX_S_CTR', 'ctr', undefined, square(0, 0)), firs: ['XTST-S']}, {...st('TSX_N_CTR', 'ctr', undefined, square(2, 0)), firs: ['XTST-N']}];
    expect(atcRows(all, 'KXYZ', {...kxyz, fir: 'XTST'}).map((s) => s.callsign)).toEqual(['TSX_S_CTR']);
  });
  it('is empty when nobody is online, and lists no centre before VATSpy places the airport', () => {
    expect(atcRows([], 'KXYZ', kxyz)).toEqual([]);
    expect(atcRows([st('KXZ_CTR', 'ctr', undefined, square(0, 0))], 'KXYZ')).toEqual([]);
  });
});

describe('atcEmptyNote', () => {
  const o = (status: 'loading' | 'ready' | 'stale' | 'unavailable', mapData: 'loading' | 'ready' | 'unavailable') => ({status, atc: {mapData}});
  it('says the feed is coming or gone before anything else', () => {
    expect(atcEmptyNote(o('loading', 'loading'))).toBe('Loading controllers.');
    expect(atcEmptyNote(o('unavailable', 'ready'))).toBe('VATSIM unavailable.');
  });
  it('does not claim nobody is on while the sector data loads or after it failed', () => {
    expect(atcEmptyNote(o('ready', 'loading'))).toBe('Loading sector data…');
    expect(atcEmptyNote(o('stale', 'unavailable'))).toBe('Sector data unavailable.');
    expect(atcEmptyNote(o('ready', 'ready'))).toBe('No controllers online here.');
  });
});
