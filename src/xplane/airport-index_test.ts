import {expect, it} from 'vitest';
import type {AptDatAirport} from 'kyouyuu/xplane/aptdat';
import {buildAirportIndex, lookupAirport, surfaceWord} from './airport-index.ts';

const HERE = {lat: 37, lon: -122};
const FAR = {lat: 40, lon: -100};
const at = (p: {lat: number; lon: number}) => ({datum_lat: String(p.lat), datum_lon: String(p.lon)});
const apt = (over: Partial<AptDatAirport>): AptDatAirport => ({kind: 'land', ident: 'KTST', name: 'Test Intl', elevationFt: 0, meta: at(HERE), runways: [], frequencies: [], ...over});
async function* list(...a: AptDatAirport[]) { yield* a; }

it('keys by icao_code and finds the airport by its other codes', async () => {
  const index = await buildAirportIndex(list(apt({ident: 'TST', meta: {...at(HERE), icao_code: 'KTST', faa_code: 'TST', local_code: 'T1', city: 'Testville'}})));
  expect(lookupAirport(index, 'KTST', HERE)?.city).toBe('Testville');
  expect(lookupAirport(index, 'tst', HERE)?.icao).toBe('KTST');
  expect(lookupAirport(index, 'T1', HERE)?.icao).toBe('KTST');
  expect(lookupAirport(index, 'NONE', HERE)).toBeUndefined();
});
it('keeps the header ident as key without icao_code, and the first of two airports with one key at the same place', async () => {
  const index = await buildAirportIndex(list(apt({ident: 'XYZW', name: 'First'}), apt({ident: 'XYZW', name: 'Second'})));
  expect(lookupAirport(index, 'XYZW', HERE)?.name).toBe('First');
});
it('gives the airport sharing a code that lies at the asked position', async () => {
  const index = await buildAirportIndex(list(
    apt({ident: 'A1', name: 'Far', meta: {...at(FAR), icao_code: 'KAAA', local_code: 'SHR'}}),
    apt({ident: 'B1', name: 'Near', meta: {...at(HERE), icao_code: 'KBBB', local_code: 'SHR'}}),
  ));
  expect(lookupAirport(index, 'SHR', HERE)?.name).toBe('Near');
  expect(lookupAirport(index, 'SHR', FAR)?.name).toBe('Far');
});
it('gives no airport when the only one with the code is far from the asked position', async () => {
  const index = await buildAirportIndex(list(apt({ident: 'KTST', meta: at(FAR)}), apt({ident: 'X1', meta: {...at(FAR), faa_code: 'T2'}})));
  expect(lookupAirport(index, 'KTST', HERE)).toBeUndefined();
  expect(lookupAirport(index, 'T2', HERE)).toBeUndefined();
});
it('finds a later airport whose ident another airport took first, at its own position', async () => {
  const index = await buildAirportIndex(list(apt({ident: 'XYZW', name: 'First', meta: at(FAR)}), apt({ident: 'XYZW', name: 'Second'})));
  expect(lookupAirport(index, 'XYZW', HERE)?.name).toBe('Second');
  expect(lookupAirport(index, 'XYZW', FAR)?.name).toBe('First');
});
it('places an airport without a datum by its runway ends, and refuses one with neither', async () => {
  const end = (ident: string, lon: number) => ({ident, lat: 37, lon, displacedM: 0});
  const index = await buildAirportIndex(list(
    apt({ident: 'KRWY', meta: {}, runways: [{widthM: 30, surface: 1, ends: [end('09', -122.05), end('27', -122.03)]}]}),
    apt({ident: 'KNON', meta: {}}),
  ));
  expect(lookupAirport(index, 'KRWY', HERE)?.icao).toBe('KRWY');
  expect(lookupAirport(index, 'KNON', HERE)).toBeUndefined();
});
it('turns runways into feet and surface words, and frequencies into services', async () => {
  const index = await buildAirportIndex(list(apt({
    runways: [{widthM: 45.72, surface: 1, ends: [{ident: '09L', lat: 37, lon: -122, displacedM: 30.48}, {ident: '27R', lat: 37, lon: -121.98, displacedM: 0}]}],
    frequencies: [{code: 1054, mhz: 118.3, name: 'TEST TWR'}, {code: 50, mhz: 127.1, name: 'ATIS'}],
  })));
  const a = lookupAirport(index, 'KTST', HERE)!;
  expect(a.runways[0]).toEqual({widthFt: 150, surface: 'asphalt', ends: [{ident: '09L', lat: 37, lon: -122, displacedFt: 100}, {ident: '27R', lat: 37, lon: -121.98, displacedFt: 0}]});
  expect(a.frequencies).toEqual([{service: 'Tower', name: 'TEST TWR', mhz: 118.3}, {service: 'ATIS', name: 'ATIS', mhz: 127.1}]);
});
it('names surfaces', () => {
  expect([1, 2, 3, 5, 13, 25, 55, 99].map(surfaceWord)).toEqual(['asphalt', 'concrete', 'grass', 'gravel', 'water', 'asphalt', 'concrete', 'other']);
});
