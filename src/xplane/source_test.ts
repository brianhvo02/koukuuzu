import {describe, expect, it} from 'vitest';
import {declination, magneticToTrue} from 'kyouyuu/geo/magnetic';
import {XPLANE_TEXTS, xplaneFolder} from '../../test/fixtures/xplane.ts';
import {moraAt} from '../nav/mora.ts';
import {loadXplaneNav} from './source.ts';

describe('loadXplaneNav', () => {
  it('opens with the cycle, the airports from aptmeta and the list of missing files', async () => {
    const nav = await loadXplaneNav(xplaneFolder());
    expect(nav.cycle).toBe('2611');
    expect([...nav.airports.keys()]).toEqual(['KTST', 'KXPO']);
    expect(nav.airports.get('KTST')).toMatchObject({region: 'K2', lat: 37.4, lon: -122.2});
    expect(nav.missing).toEqual([]);
  });

  it('gives the airspaces it draws (class E left out) and the centre sectors', async () => {
    const nav = await loadXplaneNav(xplaneFolder());
    expect((await nav.airspaces()).map((a) => [a.name, a.kind, a.limits])).toEqual([
      ['TEST FIELD', 'D', 'SFC–2,500'],
      ['TEST CTR', 'ctr', 'SFC–1,500'],
      ['TEST A', 'A', 'FL180–FL600'],
    ]);
    expect((await nav.sectors()).map((s) => [s.name, s.kind])).toEqual([['Test Center 127.800', 'sector']]);
  });

  it('puts a missing atc.dat in missing and gives no sectors', async () => {
    const nav = await loadXplaneNav(xplaneFolder({drop: ['1200 atc data/Earth nav data/atc.dat']}));
    expect(nav.missing).toEqual(['atc.dat']);
    expect(await nav.sectors()).toEqual([]);
  });

  it('gives empty lists for garbage text, never a throw', async () => {
    const garbage = 'not a navigation file\n\u0000\u0001 at all';
    const replace = Object.fromEntries(Object.keys(XPLANE_TEXTS).filter((p) => p !== 'cycle.json').map((p) => [p, garbage]));
    const nav = await loadXplaneNav(xplaneFolder({replace}));
    expect(nav.airports.size).toBe(0);
    expect(await nav.airspaces()).toEqual([]);
    expect(await nav.sectors()).toEqual([]);
    expect(await nav.points()).toMatchObject({vors: [], ndbs: [], waypoints: []});
    expect(await nav.airways()).toEqual([]);
    expect(await nav.holds()).toEqual([]);
    expect(await nav.msa()).toEqual([]);
  });

  it('counts a file that cannot be read as missing', async () => {
    const folder = xplaneFolder();
    const broken = new File(['x'], 'earth_aptmeta.dat');
    broken.text = () => Promise.reject(new Error('gone'));
    const nav = await loadXplaneNav({...folder, aptmetaDat: broken});
    expect(nav.missing).toEqual(['earth_aptmeta.dat']);
    expect(nav.airports.size).toBe(0);
  });

  it('reads navaids, fixes, airways, holds, MSAs and the MORA grid as map records', async () => {
    const nav = await loadXplaneNav(xplaneFolder());
    const points = await nav.points();
    expect(points.vors).toEqual([{ident: 'XTS', name: 'XTEST VOR/DME', lat: 37.6, lon: -122.3, mhz: 113.5, type: 'VOR/DME'}]);
    expect(points.ndbs.map((n) => [n.ident, n.khz])).toEqual([['XN', 350]]);
    expect(points.waypoints.map((w) => w.ident)).toEqual(['XFIXA', 'XFIXB']);
    expect(points.index.get('XFIXA:K2')).toEqual({lat: 37.55, lon: -122.35});
    expect(await nav.airways()).toEqual([{ident: 'V99', from: {lat: 37.55, lon: -122.35}, to: {lat: 37.4, lon: -122.1}, high: false}]);
    // Magnetic 090 turned true with the model's declination at the fix.
    expect(await nav.holds()).toMatchObject([{lat: 37.55, lon: -122.35, inboundMagnetic: 90, inboundTrue: expect.closeTo(magneticToTrue(90, declination(37.55, -122.35)), 5), turn: 'R', legMinutes: 1}]);
    expect((await nav.msa()).map((m) => [m.ident, m.sectors.length])).toEqual([['XFIXA', 2]]);
    const grid = await nav.mora();
    expect(grid && [moraAt(grid, 37.5, -122.5), moraAt(grid, 37.5, -121.5)]).toEqual([45, 50]);
  });

  it('gives no MORA grid without earth_mora.dat', async () => {
    const nav = await loadXplaneNav(xplaneFolder({drop: ['earth_mora.dat']}));
    expect(nav.missing).toEqual(['earth_mora.dat']);
    expect(await nav.mora()).toBeNull();
  });
});

describe('loadXplaneNav terminal navaids', () => {
  it("gives an airport its own NDB, VOR and DME, ahead of an enroute one of the same ident and region", async () => {
    const navText = ['I', '1150 Version - test', '', '2 10.00000000 20.00000000 0 350 50 0.000 QQ ENRT K2 FAR NDB', '2 37.45000000 -122.15000000 0 350 50 0.000 QQ KTST K2 NEAR NDB', '13 37.30000000 -122.00000000 0 11500 130 0.000 DD KTST K2 NEAR DME', '4 37.4 -122.2 12 11000 18 0 IXX KTST K2 28L ILS-cat-I', '99'].join('\n');
    const nav = await loadXplaneNav(xplaneFolder({replace: {'earth_nav.dat': navText}}));
    const terminal = await nav.terminal('KTST');
    expect(terminal.get('QQ:K2')).toEqual({lat: 37.45, lon: -122.15});
    expect(terminal.get('DD:K2')).toEqual({lat: 37.3, lon: -122});
    expect(terminal.has('IXX:K2')).toBe(false);
    expect((await nav.points()).index.get('QQ:K2')).toEqual({lat: 10, lon: 20});
  });
});

describe('loadXplaneNav terminal fixes', () => {
  it("gives one airport's earth_fix rows by ident and region, lazily grouped", async () => {
    const fixes = ['I', '1101 Version - test', '', '37.50000000 -122.00000000 AAAAA KTST K2', '37.60000000 -122.00000000 BBBBB KXPO K2', '37.55000000 -122.35000000 ENRTA ENRT K2', '99'].join('\n');
    const nav = await loadXplaneNav(xplaneFolder({replace: {'earth_fix.dat': fixes}}));
    expect([...(await nav.terminal('ktst'))]).toEqual([['AAAAA:K2', {lat: 37.5, lon: -122}]]);
    expect([...(await nav.terminal('KXPO')).keys()]).toEqual(['BBBBB:K2']);
    expect((await nav.terminal('KNONE')).size).toBe(0);
    // Enroute fixes still go in the general index.
    expect((await nav.points()).index.get('ENRTA:K2')).toEqual({lat: 37.55, lon: -122.35});
  });

  it("gathers each airport's localizer, ILS and glide-slope rows", async () => {
    const nav = [
      'I', '1150 Version - test', '',
      '4 37.50 -122.20 412 11090 18 100.180 ITST KTST K2 10 ILS-cat-I',
      '6 37.50 -122.21 412 11090 10 300180.000 ITST KTST K2 10 GS',
      '5 37.50 -122.15 412 10950 18 280.000 ILOC KTST K2 28 LOC',
      '7 37.50 -122.30 400 0 10 100.000 OM KTST K2 10 OM',
      '3 37.60 -122.30 100 11350 130 15.0 XTS ENRT K2 XTEST VOR/DME',
      '99',
    ].join('\n');
    const loaded = await loadXplaneNav(xplaneFolder({replace: {'earth_nav.dat': nav}}));
    expect((await loaded.ils('ktst')).map((n) => [n.kind, n.ident, n.runway])).toEqual([['loc-ils', 'ITST', '10'], ['gs', 'ITST', '10'], ['loc', 'ILOC', '28']]);
    expect(await loaded.ils('KXPO')).toEqual([]);
  });
});
