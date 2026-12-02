import 'fake-indexeddb/auto';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {fakeKuukouHandler, type FakeFolders} from 'kyouyuu/kuukou/fake-server';
import {declination, magneticToTrue} from 'kyouyuu/geo/magnetic';
import {buildFixtureFiles, FIXTURE} from '../../test/fixtures/build.ts';
import {APT_DAT_TEXT, XPLANE_TEXTS, xplaneFolder} from '../../test/fixtures/xplane.ts';
import {resolveDataFolder} from '../folder/resolve.ts';
import {detailAt} from '../map/detail.ts';
import {featherLabel} from '../map/approach.ts';
import {effectiveShow, type EffectiveShow} from '../map/layers.ts';
import {MORA_UNKNOWN, moraAt} from '../nav/mora.ts';
import {createChartApi, transferables} from './api.ts';

/** The layers Auto shows at a zoom (CSS px per NM), as the map requests them. */
const showAt = (pxPerNm: number) => effectiveShow(detailAt(pxPerNm), {}, pxPerNm);

function fixtureFolder() {
  const files = buildFixtureFiles().map(({path, bytes}) => ({path, file: new File([bytes], path.split('/').pop()!)}));
  return resolveDataFolder(files);
}

describe('ChartApi', () => {
  it('open then searchAirports', async () => {
    const api = createChartApi();
    expect(await api.open(fixtureFolder())).toEqual({airports: 2, charts: 9, missingFonts: true, missingLineStyles: false, missingSymbols: false, fontNames: [[19, 'Font15'], [31, 'Font65']]});
    expect((await api.searchAirports('ktst')).map((a) => a.icao)).toEqual(['KTST']);
    const groups = await api.chartsFor('KTST');
    expect(groups.flatMap((g) => g.charts.map((c) => [c.fileName, c.available]))).toEqual([
      ['ARRIVAL0001', false],
      [FIXTURE.goodChart, true],
      [FIXTURE.missingChart, false],
      [FIXTURE.truncatedChart, true],
      [FIXTURE.dashedChart, true],
      [FIXTURE.multiChart, true],
      [FIXTURE.symbolChart, true],
      [FIXTURE.approachA, true],
      [FIXTURE.approachB, true],
    ]);
  });

  it('open reports a missing or unreadable line-style or symbol file, since lines then lose their styles', async () => {
    const api = createChartApi();
    const absent = await api.open({...fixtureFolder(), tls: undefined, symbols: undefined});
    expect(absent).toMatchObject({missingLineStyles: true, missingSymbols: true});
    const garbage = new File([new Uint8Array([1, 2, 3])], 'x');
    const unreadable = await api.open({...fixtureFolder(), tls: garbage, symbols: garbage});
    expect(unreadable).toMatchObject({missingLineStyles: true, missingSymbols: true});
  });

  it('VFR charts: a VFR-only airfield is searchable, lists its chart in a VFR group, and the chart opens from VFRCharts.bin', async () => {
    const api = createChartApi();
    await api.open(fixtureFolder());
    expect((await api.searchAirports('kvfr')).map((a) => a.icao)).toEqual(['KVFR']);
    const groups = await api.chartsFor('KVFR');
    expect(groups.map((g) => [g.category, g.charts.map((c) => [c.fileName, c.source, c.available])])).toEqual([['VFR', [[FIXTURE.vfrChart, 'vfr', true]]]]);
    const list = await api.loadChart(FIXTURE.vfrChart, 1, 'vfr');
    expect(list.commands.some((c) => c.kind === 'fill')).toBe(true);
    // The same name isn't looked for in Charts.bin.
    await expect(api.loadChart(FIXTURE.vfrChart, 1, 'terminal')).rejects.toMatchObject({offset: null});
  });

  it('airportInfo gives the airport and its runways from the navigation database, with the cycle used', async () => {
    const api = createChartApi();
    await api.open(fixtureFolder());
    const info = await api.airportInfo('ktst');
    expect(info).toMatchObject({
      airport: {ident: 'KTST', name: 'TEST FIELD INTL', city: 'TESTVILLE', elevationFt: 412, magneticVariation: 13.5, iata: 'TST', lat: 37.5, lon: -122.25},
      runways: [{idents: '10/28', lengthFt: 7001, widthFt: 150}],
      frequencies: [{service: 'ATIS', callsign: '', mhz: [127.65]}, {service: 'Ground', callsign: 'TEST', mhz: [121.8]}, {service: 'Tower', callsign: 'TEST', mhz: [118.3, 120.1]}],
      ils: [{runway: '10', ident: 'ITST', mhz: 109.5, magneticCourse: 100, glideslope: 3, thresholdCrossingFt: 55}],
      cycle: {cycle: '2611', effective: '2026-10-29', expires: '2026-11-25'},
    });
    expect(await api.airportInfo('NONE')).toBeNull();
  });

  it('with the navigation database, search finds IATA codes and airports with no charts, which say so', async () => {
    const api = createChartApi();
    await api.open(fixtureFolder());
    expect((await api.searchAirports('tst'))[0]).toMatchObject({icao: 'KTST', iata: 'TST', hasCharts: true});
    expect(await api.searchAirports('quietville')).toEqual([{icao: 'KNOC', name: 'NO CHARTS FIELD', city: 'QUIETVILLE', region: 'CA', iata: 'NOC', hasCharts: false}]);
    expect(await api.searchAirports('farm strip')).toEqual([{icao: 'XX99', name: 'FARM STRIP', city: 'MEADOWTOWN', region: 'CA', iata: '', hasCharts: false}]);
    expect(await api.chartsFor('KNOC')).toEqual([]);
    expect(await api.airportInfo('XX99')).toMatchObject({airport: {ident: 'XX99', elevationFt: 900, magneticVariation: undefined}, runways: [], frequencies: [], ils: []});
  });

  it('mapData gives the airports within a radius of the selected one, with runway lines, in latitude and longitude', async () => {
    const api = createChartApi();
    await api.open(fixtureFolder());
    const map = await api.mapData('KTST', 40);
    expect(map?.centre).toEqual({lat: 37.5, lon: -122.25});
    // KTST is at the centre and KNOC 13 NM away; XX99 sits at 0°N 0°E in the fixture, far outside 40 NM.
    expect(map?.airports.map((a) => [a.ident, a.hasCharts])).toEqual([['KTST', true], ['KNOC', false]]);
    // One line per runway: from the 10 threshold due east (true 090°) for 7,001 ft.
    expect(map?.runways).toHaveLength(1);
    const [r] = map!.runways;
    expect(r!.from).toEqual({lat: 37.5, lon: -122.25});
    expect(r!.to.lat).toBeCloseTo(37.5, 6);
    expect((r!.to.lon - r!.from.lon) * 60 * Math.cos((37.5 * Math.PI) / 180)).toBeCloseTo(7001 / 6076.12, 3);
    expect(await api.mapData('NONE', 40)).toBeNull();
  });

  it('mapArea gives any area of the map, with less as it zooms out: charted airports alone at continent scale', async () => {
    const api = createChartApi();
    await api.open(fixtureFolder());
    const centre = {lat: 37.5, lon: -122.25};
    const close = await api.mapArea(centre, showAt(20), 40);
    expect(close?.airports.map((a) => a.ident)).toEqual(['KTST', 'KNOC']);
    expect([close?.vors.length, close?.ndbs.length, close?.waypoints.length, close?.airways.length, close?.runways.length]).toEqual([1, 2, 2, 2, 1]);
    expect(close?.airspaces.map((a) => [a.name, a.kind])).toEqual([['OAKLAND', 'fir'], ['TEST FIELD', 'D'], ['R-2501', 'restricted']]);
    // At a fifth of a pixel per NM the whole radius is thousands of miles: only airports with charts.
    const far = await api.mapArea(centre, showAt(0.2), 6000);
    expect(far?.centre).toEqual(centre);
    expect(far?.airports.map((a) => a.ident)).toEqual(['KTST']);
    expect([far?.vors.length, far?.ndbs.length, far?.waypoints.length, far?.airways.length, far?.runways.length]).toEqual([0, 0, 0, 0, 0]);
    // FIRs show at every zoom.
    expect(far?.airspaces.map((a) => [a.name, a.kind])).toEqual([['OAKLAND', 'fir']]);
  });

  it("notamsFor gives the airport's chart NOTAMs still in force and its country's country-wide ones", async () => {
    const api = createChartApi();
    await api.open(fixtureFolder());
    expect(await api.notamsFor('ktst')).toEqual({
      airport: [{text: '(10-9) TWY B CLSD for resurfacing.', charts: ['10-9'], from: '2026-06-28', untilFurtherNotice: true, immediate: false, temporary: true, source: 'terminal'}],
      country: {code: 'USA', name: 'United States', notams: [{text: 'FIS frequencies changed across the country.', charts: [], untilFurtherNotice: false, immediate: true, temporary: false, source: 'terminal'}]},
    });
    expect(await api.notamsFor('NONE')).toEqual({airport: []});
  });

  it('mora gives the 1° grid of minimum off-route altitudes, or null without one', async () => {
    const api = createChartApi();
    await api.open(fixtureFolder());
    const grid = await api.mora();
    expect(grid && [moraAt(grid, 37.5, -122.5), moraAt(grid, 37.5, -121.5), moraAt(grid, 0, 0)]).toEqual([45, 32, MORA_UNKNOWN]);
    const without = createChartApi();
    const folder = fixtureFolder();
    await without.open({...folder, nav: folder.nav.map((n) => ({...n, mora: undefined}))});
    expect(await without.mora()).toBeNull();
  });

  it('mapData gives the VORs, NDBs, waypoints and airway segments near the airport', async () => {
    const api = createChartApi();
    await api.open(fixtureFolder());
    const map = await api.mapData('KTST', 40);
    // Each fixture table has one record near KTST and one at 0°N 0°E.
    expect(map?.vors).toEqual([{ident: 'TST', name: 'TESTER', lat: expect.closeTo(37.6, 6), lon: expect.closeTo(-122.3, 6), mhz: 113.5, type: 'VOR/DME'}]);
    expect(map?.ndbs.map((n) => [n.ident, n.khz])).toEqual([['TS', 350], ['OT', 400]]);
    expect(map?.waypoints.map((w) => w.ident)).toEqual(['TERMI', 'ENRUT']);
    // A segment counts when either end is within the radius.
    expect(map?.airways.map((a) => a.ident)).toEqual(['V27', 'J1']);
  });

  it('mapData gives the outlines of the class B, C and D and special use airspace near the airport', async () => {
    const api = createChartApi();
    await api.open(fixtureFolder());
    const map = await api.mapData('KTST', 40);
    // The fixture has the FIR round KTST, KTST's class D circle, a class E around it (not drawn),
    // a restricted area to its north-west, and a class B and a warning area at 0°N 0°E (too far).
    expect(map?.airspaces.map((a) => [a.name, a.kind, a.rings.length, a.limits])).toEqual([
      ['OAKLAND', 'fir', 1, undefined],
      ['TEST FIELD', 'D', 1, 'SFC–2,500'],
      ['R-2501', 'restricted', 1, 'SFC–FL180'],
    ]);
    const [circle] = map!.airspaces[1]!.rings;
    for (const p of circle!) expect(Math.hypot(p.lat - 37.5, (p.lon + 122.25) * Math.cos((37.5 * Math.PI) / 180)) * 60).toBeCloseTo(4.3, 3);
    expect(map!.airspaces[2]!.rings[0]).toEqual([
      {lat: 37.7, lon: -122.4},
      {lat: 37.7, lon: -122.3},
      {lat: 37.6, lon: -122.3},
      {lat: 37.6, lon: -122.4},
    ].map(({lat, lon}) => ({lat: expect.closeTo(lat, 6), lon: expect.closeTo(lon, 6)})));
  });

  it('mapData has no airspace when the folder has no airspace tables', async () => {
    const api = createChartApi();
    const folder = fixtureFolder();
    await api.open({...folder, nav: folder.nav.map((n) => ({...n, airspace: [], fir: undefined}))});
    expect((await api.mapData('KTST', 40))?.airspaces).toEqual([]);
  });

  it('airportInfo is null when the folder has no navigation database', async () => {
    const api = createChartApi();
    await api.open({...fixtureFolder(), nav: []});
    expect(await api.airportInfo('KTST')).toBeNull();
  });

  it('nearestAirport finds the closest database airport within range, else null', async () => {
    const api = createChartApi();
    await api.open(fixtureFolder());
    expect(await api.nearestAirport(37.51, -122.25, 5)).toMatchObject({icao: 'KTST'});
    expect(await api.nearestAirport(45, -100, 50)).toBeNull();
  });

  it('search reads the folder open now, also when neither folder has a navigation database', async () => {
    const api = createChartApi();
    await api.open({...fixtureFolder(), nav: []});
    expect((await api.searchAirports('kvfr')).map((a) => a.icao)).toEqual(['KVFR']);
    // A second folder without the VFR charts: KVFR is gone, KTST is still there.
    await api.open({...fixtureFolder(), nav: [], vfr: undefined});
    expect(await api.searchAirports('kvfr')).toEqual([]);
    expect((await api.searchAirports('ktst')).map((a) => a.icao)).toEqual(['KTST']);
    await api.closeJeppesen();
    await api.open({...fixtureFolder(), nav: []});
    expect((await api.searchAirports('kvfr')).map((a) => a.icao)).toEqual(['KVFR']);
  });

  it('nearestAirport is null when the folder has no navigation database', async () => {
    const api = createChartApi();
    await api.open({...fixtureFolder(), nav: []});
    expect(await api.nearestAirport(37.5, -122.25, 50)).toBeNull();
  });

  it('loadChart returns the display list', async () => {
    const api = createChartApi();
    await api.open(fixtureFolder());
    const list = await api.loadChart(FIXTURE.goodChart);
    expect(list.bounds).toEqual({x: 99.5, y: 99.5, width: 1801, height: 2801});
    expect(list.commands.map((c) => c.kind)).toEqual(['style', 'polyline', 'polyline', 'text']);
  });

  it('loadChart applies the folder\'s line-style table', async () => {
    const api = createChartApi();
    await api.open(fixtureFolder());
    const list = await api.loadChart(FIXTURE.dashedChart);
    expect(list.commands.find((c) => c.kind === 'style')).toMatchObject({lineStyle: 19, dash: [16, 14]});
  });

  it('loadChart places the folder\'s symbol pictures along symbol-styled lines', async () => {
    const api = createChartApi();
    await api.open(fixtureFolder());
    const list = await api.loadChart(FIXTURE.symbolChart);
    const stamps = list.commands.find((c) => c.kind === 'stamps');
    // Lead 100 and period 600 at unit scale 2: 50, 350, … along an 1800-unit line.
    expect(stamps?.transforms).toHaveLength(6 * 6);
    expect(list.symbols[stamps!.symbol]!.map((c) => c.kind)).toEqual(['style', 'fill', 'polyline']);
  });

  it('a chart can be loaded again after its buffers were transferred away', async () => {
    // The symbol pictures are shared between charts, so their buffers must stay in the worker.
    const api = createChartApi();
    await api.open(fixtureFolder());
    const first = await api.loadChart(FIXTURE.symbolChart);
    const moved = transferables(first);
    const stamps = first.commands.find((c) => c.kind === 'stamps')!;
    expect(moved).toContain(stamps.transforms.buffer);
    for (const c of first.symbols.flat()) if (c.kind === 'fill' || c.kind === 'polyline') expect(moved).not.toContain(c.points.buffer);
  });

  it('loadChart on truncated chart rejects with name and offset', async () => {
    const api = createChartApi();
    await api.open(fixtureFolder());
    await expect(api.loadChart(FIXTURE.truncatedChart)).rejects.toMatchObject({name: FIXTURE.truncatedChart, offset: FIXTURE.truncatedOffset});
  });

  it('loadChart on a chart missing from Charts.bin rejects with a message', async () => {
    const api = createChartApi();
    await api.open(fixtureFolder());
    await expect(api.loadChart(FIXTURE.missingChart)).rejects.toMatchObject({name: FIXTURE.missingChart, offset: null});
  });

  it('api still answers after a failed loadChart', async () => {
    const api = createChartApi();
    await api.open(fixtureFolder());
    await api.loadChart(FIXTURE.truncatedChart).catch(() => undefined);
    expect((await api.loadChart(FIXTURE.goodChart)).commands).toHaveLength(4);
    expect(await api.searchAirports('KOTH')).toHaveLength(1);
  });

  it('with no folder open, every call answers empty, and loadChart says there is no chart folder', async () => {
    const api = createChartApi();
    expect(await api.searchAirports('K')).toEqual([]);
    expect(await api.chartsFor('KTST')).toEqual([]);
    expect(await api.mapArea({lat: 37.5, lon: -122.25}, showAt(20), 40)).toBeNull();
    await expect(api.loadChart(FIXTURE.goodChart)).rejects.toThrow('No chart folder is open.');
  });
});

const KTST = {lat: 37.5, lon: -122.25};
/** Every layer on, the three that are off by default as given. */
const all = (extra: Partial<EffectiveShow> = {}): EffectiveShow => ({allAirports: true, runways: true, approaches: true, vors: true, ndbs: true, airways: true, airspace: true, waypoints: true, holds: true, obstacleAgl: 100, firs: true, classA: false, sectors: false, msa: false, ...extra});

describe('ChartApi with an X-Plane folder', () => {
  it('opens with the cycle, the airport count and the missing files', async () => {
    const api = createChartApi();
    expect(await api.openXplane(xplaneFolder({drop: ['earth_hold.dat']}))).toEqual({cycle: '2611', airports: 2, missing: ['earth_hold.dat']});
    expect(await api.aptMeta('ktst')).toMatchObject({region: 'K2', lat: 37.4, lon: -122.2, transitionAltitudeFt: 18000});
    expect(await api.aptMeta('NONE')).toBeNull();
  });

  it('alone: search finds its airports; charts, NOTAMs, airport details and procedures are empty', async () => {
    const api = createChartApi();
    await api.openXplane(xplaneFolder({drop: ['apt.dat']}));
    expect(await api.searchAirports('KTST')).toEqual([{icao: 'KTST', name: '', city: '', region: 'K2', hasCharts: false}]);
    expect(await api.chartsFor('KTST')).toEqual([]);
    expect(await api.notamsFor('KTST')).toEqual({airport: []});
    expect(await api.airportInfo('NONE')).toBeNull();
    expect(await api.procedures('KTST')).toEqual([]);
    await expect(api.loadChart(FIXTURE.goodChart)).rejects.toThrow('No chart folder is open.');
    expect(await api.nearestAirport(37.41, -122.2, 5)).toMatchObject({icao: 'KTST', lat: 37.4, lon: -122.2});
    expect(await api.fixesNear([{name: 'XFIXA', near: KTST}, {name: 'NOPE', near: KTST}])).toEqual({XFIXA: {lat: 37.55, lon: -122.35}});
    const grid = await api.mora();
    expect(grid && moraAt(grid, 37.5, -121.5)).toBe(50);
  });

  it('alone: an enroute chart keeps only its own level of airways', async () => {
    const api = createChartApi();
    const awy = ['I', '1100 Version - test', '', 'XFIXA K2 11 XFIXB K2 11 N 1 50 180 V99', 'XFIXA K2 11 XFIXB K2 11 N 2 180 450 J99', '99'].join('\n');
    await api.openXplane(xplaneFolder({replace: {'earth_awy.dat': awy}}));
    const idents = async (airwayLevel?: 'high' | 'low') => (await api.mapArea(KTST, all(airwayLevel ? {airwayLevel} : {}), 40))?.airways.map((a) => a.ident);
    expect(await idents()).toEqual(['V99', 'J99']);
    expect(await idents('high')).toEqual(['J99']);
    expect(await idents('low')).toEqual(['V99']);
  });

  it('alone: each enroute chart draws its own airspace', async () => {
    const api = createChartApi();
    await api.openXplane(xplaneFolder());
    const kinds = async (chart: 'ifr-high' | 'ifr-low' | 'vfr') => [...new Set((await api.mapArea(KTST, effectiveShow(detailAt(10), {}, 10, chart), 40))?.airspaces.map((a) => a.kind))].sort();
    expect(await kinds('ifr-high')).toEqual(['A', 'sector']);
    expect(await kinds('ifr-low')).toEqual(['D', 'ctr']);
    expect(await kinds('vfr')).toEqual(['D', 'ctr']);
  });

  it('alone: IFR high keeps restricted and other special-use areas, which reach the flight levels, and drops B/C/D', async () => {
    const api = createChartApi();
    const withR = XPLANE_TEXTS['airspaces/airspace.txt'] + '\n' + ['AC R', 'AN R-2601', 'AL GND', 'AH 60000 MSL', 'DP 37:26:00 N 122:16:00 W', 'DP 37:30:00 N 122:16:00 W', 'DP 37:30:00 N 122:12:00 W'].join('\n');
    await api.openXplane(xplaneFolder({replace: {'airspaces/airspace.txt': withR}}));
    const kinds = async (chart: 'ifr-high' | 'ifr-low') => [...new Set((await api.mapArea(KTST, effectiveShow(detailAt(10), {}, 10, chart), 40))?.airspaces.map((a) => a.kind))].sort();
    expect(await kinds('ifr-high')).toEqual(['A', 'restricted', 'sector']);
    expect(await kinds('ifr-low')).toEqual(['D', 'ctr', 'restricted']);
  });

  it('IFR high keeps the FIR boundaries, which are their own layer', async () => {
    const api = createChartApi();
    await api.open(fixtureFolder());
    const kinds = (await api.mapArea(KTST, effectiveShow(detailAt(10), {}, 10, 'ifr-high'), 40))?.airspaces.map((a) => a.kind);
    expect(kinds).toContain('fir');
    expect(kinds).not.toContain('D');
  });

  it('with Jeppesen alone, airways have no level, so an enroute chart keeps them all', async () => {
    const api = createChartApi();
    await api.open(fixtureFolder());
    expect((await api.mapArea(KTST, all({airwayLevel: 'high'}), 40))?.airways.map((a) => a.ident)).toEqual(['V27', 'J1']);
  });

  it('alone: mapArea draws its airports, navaids, airways, holds and airspace, a CTR among them', async () => {
    const api = createChartApi();
    await api.openXplane(xplaneFolder());
    const map = await api.mapArea(KTST, all(), 40);
    expect(map?.airports).toEqual([{ident: 'KTST', name: '', lat: 37.4, lon: -122.2, hasCharts: false}, {ident: 'KXPO', name: '', lat: 37.6, lon: -122.1, hasCharts: false}]);
    expect(map?.airspaces.map((a) => [a.name, a.kind])).toEqual([['TEST FIELD', 'D'], ['TEST CTR', 'ctr']]);
    expect([map?.vors.map((v) => v.ident), map?.ndbs.map((n) => n.ident), map?.waypoints.map((w) => w.ident), map?.airways.map((a) => a.ident)]).toEqual([['XTS'], ['XN'], ['XFIXA', 'XFIXB'], ['V99']]);
    // X-Plane's holds: 090 magnetic, turned true with the model's declination at the fix.
    expect(map?.holds).toMatchObject([{lat: 37.55, lon: -122.35, inboundMagnetic: 90, inboundTrue: expect.closeTo(magneticToTrue(90, declination(37.55, -122.35)), 5)}]);
    expect([map?.runways, map?.approaches, map?.obstacles, map?.msa]).toEqual([[], [], [], []]);
    // Without allAirports, only airports with charts: none here.
    expect((await api.mapArea(KTST, all({allAirports: false}), 40))?.airports).toEqual([]);
  });

  it('transition altitude: the nearest X-Plane airport in the area that has one; absent without X-Plane or with none', async () => {
    const api = createChartApi();
    await api.openXplane(xplaneFolder());
    expect((await api.mapArea(KTST, all(), 40))?.transitionAltitudeFt).toBe(18000);
    // KXPO (no TA) is nearer a centre beside it; KTST's is still the nearest one that has one.
    expect((await api.mapArea({lat: 37.6, lon: -122.1}, all(), 40))?.transitionAltitudeFt).toBe(18000);
    // A nearer airport with its own TA wins.
    const aptmeta = ['I', '1200 Version - test', '', 'KTST K2 37.4 -122.2 412 C 7001 X 18000 FL180', 'KNER K2 37.41 -122.2 20 P 2000 X 6000 FL060', '99'].join('\n');
    const two = createChartApi();
    await two.openXplane(xplaneFolder({replace: {'earth_aptmeta.dat': aptmeta}}));
    expect((await two.mapArea({lat: 37.409, lon: -122.2}, all(), 40))?.transitionAltitudeFt).toBe(6000);
    // None in the area.
    expect((await api.mapArea({lat: 10, lon: 10}, all(), 40))?.transitionAltitudeFt).toBeUndefined();
    const jep = createChartApi();
    await jep.open(fixtureFolder());
    expect((await jep.mapArea(KTST, all(), 40))?.transitionAltitudeFt).toBeUndefined();
  });

  it('alone: the big civil airports (civil or joint use, a runway of 8,000 ft or more) show with allAirports off; small, military and private ones do not', async () => {
    const aptmeta = ['I', '1200 Version - test', '', 'KBIG K2 37.45 -122.30 10 C 8000 X -1 -1', 'KJNT K2 37.55 -122.20 10 J 12000 X -1 -1', 'KSML K2 37.50 -122.25 10 C 7999 X -1 -1', 'KMIL K2 37.52 -122.28 10 M 12000 X -1 -1', 'KPRV K2 37.48 -122.22 10 P 9000 X -1 -1', '99'].join('\n');
    const api = createChartApi();
    await api.openXplane(xplaneFolder({replace: {'earth_aptmeta.dat': aptmeta}}));
    const idents = async (show: Partial<EffectiveShow>) => (await api.mapArea(KTST, all(show), 40))?.airports.map((a) => a.ident).sort();
    expect(await idents({allAirports: false})).toEqual(['KBIG', 'KJNT']);
    expect(await idents({allAirports: true})).toEqual(['KBIG', 'KJNT', 'KMIL', 'KPRV', 'KSML']);
  });

  it('with Jeppesen open the has-charts rule is unchanged: a big civil airport without charts stays hidden with allAirports off', async () => {
    const aptmeta = ['I', '1200 Version - test', '', 'KBIG K2 37.45 -122.30 10 C 12000 X -1 -1', '99'].join('\n');
    const api = createChartApi();
    await api.open(fixtureFolder());
    await api.openXplane(xplaneFolder({replace: {'earth_aptmeta.dat': aptmeta}}));
    const map = await api.mapArea(KTST, all({allAirports: false}), 40);
    expect(map?.airports.map((a) => a.ident)).not.toContain('KBIG');
    expect(map?.airports.length).toBeGreaterThan(0);
  });

  it('gates class A on its own switch and the centre sectors on theirs, never on airspace', async () => {
    const api = createChartApi();
    await api.openXplane(xplaneFolder());
    const kinds = async (show: Partial<EffectiveShow>) => (await api.mapArea(KTST, all(show), 40))?.airspaces.map((a) => a.kind);
    expect(await kinds({})).toEqual(['D', 'ctr']);
    expect(await kinds({classA: true})).toEqual(['D', 'ctr', 'A']);
    expect(await kinds({sectors: true})).toEqual(['D', 'ctr', 'sector']);
    expect(await kinds({airspace: false, classA: true, sectors: true})).toEqual(['A', 'sector']);
  });

  it("draws the selected airport's MSAs near the centre, only when asked for", async () => {
    const api = createChartApi();
    await api.openXplane(xplaneFolder());
    const msa = async (show: Partial<EffectiveShow>, icao?: string, centre = KTST) => (await api.mapArea(centre, all(show), 40, icao))?.msa;
    expect(await msa({msa: true}, 'KTST')).toMatchObject([{centre: {lat: 37.55, lon: -122.35}, bearingRef: 'M', variation: expect.closeTo(declination(37.55, -122.35), 5)}]);
    expect(await msa({msa: true}, 'KTST')).toHaveLength(1);
    expect(await msa({msa: false}, 'KTST')).toEqual([]);
    expect(await msa({msa: true})).toEqual([]);
    expect(await msa({msa: true}, 'KTST', {lat: 45, lon: -100})).toEqual([]);
  });

  it('with Jeppesen too: one source per layer, the airspace merged, airports in both at X-Plane\'s position', async () => {
    const jeppesen = createChartApi();
    await jeppesen.open(fixtureFolder());
    const before = await jeppesen.mapArea(KTST, all(), 40);
    const api = createChartApi();
    await api.open(fixtureFolder());
    await api.openXplane(xplaneFolder({drop: ['apt.dat']}));
    const map = await api.mapArea(KTST, all(), 40);
    // Jeppesen's class D is the same area as X-Plane's, so it is drawn once; its restricted area X-Plane lacks is added; FIRs stay Jeppesen's.
    expect(map?.airspaces.map((a) => [a.name, a.kind])).toEqual([['OAKLAND', 'fir'], ['TEST FIELD', 'D'], ['TEST CTR', 'ctr'], ['R-2501', 'restricted']]);
    expect(map?.obstacles).toEqual(before?.obstacles);
    expect(map?.obstacles.length).toBeGreaterThan(0);
    // X-Plane's holds while both are open (Jeppesen's differ); runways and approaches stay Jeppesen's.
    expect(before?.holds).toHaveLength(1);
    expect(map?.holds).toHaveLength(1);
    expect(map?.holds).not.toEqual(before?.holds);
    expect(map?.holds).toMatchObject([{lat: 37.55, lon: -122.35, inboundMagnetic: 90, inboundTrue: expect.closeTo(magneticToTrue(90, declination(37.55, -122.35)), 5)}]);
    expect([map?.runways, map?.approaches]).toEqual([before?.runways, before?.approaches]);
    // Navaids, waypoints and airways come from X-Plane alone.
    expect([map?.vors.map((v) => v.ident), map?.waypoints.map((w) => w.ident), map?.airways.map((a) => a.ident)]).toEqual([['XTS'], ['XFIXA', 'XFIXB'], ['V99']]);
    expect(map?.airports).toEqual([
      {ident: 'KTST', name: 'TEST FIELD INTL', lat: 37.4, lon: -122.2, hasCharts: true},
      {ident: 'KXPO', name: '', lat: 37.6, lon: -122.1, hasCharts: false},
      {ident: 'KNOC', name: 'NO CHARTS FIELD', lat: expect.any(Number), lon: expect.any(Number), hasCharts: false},
    ]);
    // The MORA grid is X-Plane's (Jeppesen's has 32 there).
    const grid = await api.mora();
    expect(grid && moraAt(grid, 37.5, -121.5)).toBe(50);
    expect((await api.searchAirports('KTST'))[0]).toMatchObject({icao: 'KTST', name: 'TEST FIELD', hasCharts: true});
    expect(await api.searchAirports('KXPO')).toEqual([{icao: 'KXPO', name: '', city: '', region: 'K2', hasCharts: false}]);
  });

  it('after closeXplane, mapArea is the Jeppesen-only answer again', async () => {
    const jeppesen = createChartApi();
    await jeppesen.open(fixtureFolder());
    const api = createChartApi();
    await api.open(fixtureFolder());
    await api.openXplane(xplaneFolder());
    await api.closeXplane();
    for (const show of [all({classA: true, sectors: true, msa: true}), showAt(20), showAt(0.2)]) {
      expect(await api.mapArea(KTST, show, 40, 'KTST')).toEqual(await jeppesen.mapArea(KTST, show, 40, 'KTST'));
    }
    expect(await api.aptMeta('KTST')).toBeNull();
    expect(await api.searchAirports('KXPO')).toEqual([]);
  });

  it('with Jeppesen too: a matched X-Plane area carries Jeppesen\'s limits text, an unmatched one keeps its own', async () => {
    const api = createChartApi();
    await api.open(fixtureFolder());
    // The class D's floor is written as 0 ft MSL here and Jeppesen's twin says SFC: the same figures, so matched, and Jeppesen's text wins.
    const airspace = XPLANE_TEXTS['airspaces/airspace.txt']!.replace('AL GND', 'AL 0 MSL');
    await api.openXplane(xplaneFolder({replace: {'airspaces/airspace.txt': airspace}}));
    const map = await api.mapArea(KTST, all(), 40);
    expect(map?.airspaces.filter((a) => a.kind === 'D' || a.kind === 'ctr').map((a) => [a.name, a.limits])).toEqual([['TEST FIELD', 'SFC–2,500'], ['TEST CTR', 'SFC–1,500']]);
    const alone = createChartApi();
    await alone.openXplane(xplaneFolder({replace: {'airspaces/airspace.txt': airspace}}));
    expect((await alone.mapArea(KTST, all(), 40))?.airspaces.find((a) => a.name === 'TEST FIELD')?.limits).toBe('0–2,500');
  });

  it('after closeJeppesen, only X-Plane answers', async () => {
    const api = createChartApi();
    await api.open(fixtureFolder());
    await api.openXplane(xplaneFolder());
    await api.closeJeppesen();
    expect(await api.chartsFor('KTST')).toEqual([]);
    expect(await api.searchAirports('KTST')).toEqual([{icao: 'KTST', name: '', city: '', region: 'K2', hasCharts: false}]);
    const map = await api.mapArea(KTST, all(), 40);
    expect(map?.airspaces.map((a) => a.kind)).toEqual(['D', 'ctr']);
    expect(map?.obstacles).toEqual([]);
    expect(map?.holds).toMatchObject([{inboundTrue: expect.closeTo(magneticToTrue(90, declination(37.55, -122.35)), 5)}]);
  });
});

const APT_UNAVAILABLE = "apt.dat isn't available from Kakunōko yet";

describe('ChartApi served by Kakunōko', () => {
  /** kyouyuu's stand-in server answering the worker's fetches, holding the given folders. */
  function serve(folders: FakeFolders) {
    const handle = fakeKuukouHandler(folders);
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => handle(new Request(input, init)));
  }
  const jeppesenFiles = () => Object.fromEntries(buildFixtureFiles().map(({path, bytes}) => [path.replace(/^Jeppesen\//, ''), bytes]));

  afterEach(() => vi.unstubAllGlobals());

  it('opens both folders from the server, its URLs resolved against the app root', async () => {
    serve({jeppesen: jeppesenFiles(), xplane: XPLANE_TEXTS});
    const api = createChartApi();
    const opened = await api.openServerFolders('http://127.0.0.1/koukuuzu/');
    expect(opened.errors).toEqual([]);
    expect(opened.jeppesen).toMatchObject({airports: 2, charts: 9});
    expect(opened.xplane).toEqual({cycle: '2611', airports: 2, missing: [APT_UNAVAILABLE]});
    expect((await api.loadChart(FIXTURE.goodChart)).commands.length).toBeGreaterThan(0);
    expect(await api.aptMeta('KTST')).toMatchObject({transitionAltitudeFt: 18000});
  });

  it('leaves out a folder the server does not hold', async () => {
    serve({xplane: XPLANE_TEXTS});
    const opened = await createChartApi().openServerFolders('http://127.0.0.1/koukuuzu/');
    expect(opened).toEqual({xplane: {cycle: '2611', airports: 2, missing: [APT_UNAVAILABLE]}, errors: []});
  });

  it('names a folder the server holds but that cannot be opened, and still opens the other', async () => {
    serve({jeppesen: {'Common/TerminalCharts/charts.dbf': 'x'}, xplane: XPLANE_TEXTS});
    const opened = await createChartApi().openServerFolders('http://127.0.0.1/koukuuzu/');
    expect(opened.jeppesen).toBeUndefined();
    expect(opened.xplane).toMatchObject({cycle: '2611'});
    expect(opened.errors).toEqual(["Kakunōko's Jeppesen folder is missing Charts.bin, ctypes.dbf, Airports.dbf."]);
  });
});

describe('ChartApi airport index', () => {
  const encode = (text: string) => new TextEncoder().encode(text);
  /** An apt.dat File whose stream waits for `release()`, and counts how often it was read. */
  function aptDat(options: {lastModified: number; text?: string; gated?: boolean; fail?: boolean}) {
    const file = new File([options.text ?? APT_DAT_TEXT], 'apt.dat', {lastModified: options.lastModified});
    let release: () => void = () => {};
    const gate = options.gated ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve();
    const counter = {reads: 0};
    file.stream = () => {
      counter.reads++;
      return new ReadableStream<Uint8Array<ArrayBuffer>>({
        async start(controller) {
          await gate;
          if (options.fail) controller.error(new Error('the disk went away'));
          else {
            controller.enqueue(encode(options.text ?? APT_DAT_TEXT));
            controller.close();
          }
        },
      });
    };
    return {file, release: () => release(), counter};
  }
  const withAptDat = (aptDat: File) => ({...xplaneFolder({drop: ['apt.dat']}), aptDat});

  it('builds in the background: openXplane resolves first, then building, then ready', async () => {
    const api = createChartApi();
    const {file, release} = aptDat({lastModified: 101, gated: true});
    await api.openXplane(withAptDat(file));
    await vi.waitFor(async () => expect(await api.airportIndexStatus()).toMatchObject({state: 'building'}));
    release();
    await vi.waitFor(async () => expect(await api.airportIndexStatus()).toEqual({state: 'ready', airports: 1, stored: false}));
  });

  it('is building at once after openXplane returns when an apt.dat is present', async () => {
    const api = createChartApi();
    await api.openXplane(withAptDat(aptDat({lastModified: 108}).file));
    expect(await api.airportIndexStatus()).toEqual({state: 'building', fraction: 0});
  });

  it('loads the stored index for the same file, without reading it', async () => {
    const api = createChartApi();
    await api.openXplane(withAptDat(aptDat({lastModified: 102}).file));
    await vi.waitFor(async () => expect(await api.airportIndexStatus()).toMatchObject({state: 'ready'}));
    const again = aptDat({lastModified: 102});
    await api.openXplane(withAptDat(again.file));
    await vi.waitFor(async () => expect(await api.airportIndexStatus()).toEqual({state: 'ready', airports: 1, stored: true}));
    expect(again.counter.reads).toBe(0);
  });

  it('closeXplane during a build leaves none, and the superseded build stores nothing', async () => {
    const api = createChartApi();
    const slow = aptDat({lastModified: 103, gated: true});
    await api.openXplane(withAptDat(slow.file));
    await vi.waitFor(async () => expect(await api.airportIndexStatus()).toMatchObject({state: 'building'}));
    await api.closeXplane();
    slow.release();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(await api.airportIndexStatus()).toEqual({state: 'none'});
    // Nothing was stored: the same file is built again, not loaded.
    const again = aptDat({lastModified: 103});
    await api.openXplane(withAptDat(again.file));
    await vi.waitFor(async () => expect(await api.airportIndexStatus()).toMatchObject({state: 'ready'}));
    expect(again.counter.reads).toBe(1);
  });

  it('replacing the folder during a build: the new one\'s status wins and the old one is not stored', async () => {
    const api = createChartApi();
    const a = aptDat({lastModified: 106, gated: true});
    await api.openXplane(withAptDat(a.file));
    await vi.waitFor(async () => expect(await api.airportIndexStatus()).toMatchObject({state: 'building'}));
    await api.openXplane(withAptDat(aptDat({lastModified: 107}).file));
    await vi.waitFor(async () => expect(await api.airportIndexStatus()).toEqual({state: 'ready', airports: 1, stored: false}));
    a.release();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(await api.airportIndexStatus()).toEqual({state: 'ready', airports: 1, stored: false});
    const again = aptDat({lastModified: 106});
    await api.openXplane(withAptDat(again.file));
    await vi.waitFor(async () => expect(await api.airportIndexStatus()).toMatchObject({state: 'ready'}));
    expect(again.counter.reads).toBe(1);
  });

  it('stays none for a folder without apt.dat', async () => {
    const api = createChartApi();
    await api.openXplane(xplaneFolder({drop: ['apt.dat']}));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(await api.airportIndexStatus()).toEqual({state: 'none'});
  });

  it('fails with the stream\'s message', async () => {
    const api = createChartApi();
    await api.openXplane(withAptDat(aptDat({lastModified: 105, fail: true}).file));
    await vi.waitFor(async () => expect(await api.airportIndexStatus()).toEqual({state: 'failed', message: 'the disk went away'}));
  });

  describe('from Kakunōko', () => {
    afterEach(() => vi.unstubAllGlobals());
    /** The fake server's folders, plus the /api/server flag and the apt.dat the real server will add. */
    function serveAptDat(options: {airportsOk: boolean; headers?: Record<string, string>}) {
      const handle = fakeKuukouHandler({xplane: XPLANE_TEXTS});
      const seen: string[] = [];
      vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        const {pathname} = new URL(request.url);
        if (pathname === '/kuukou/api/server') return Response.json({folders: {xplane: {ok: true}, 'xplane-airports': {ok: options.airportsOk}}});
        if (pathname === '/kuukou/api/files/xplane-airports/apt.dat') {
          seen.push(request.method);
          const length = String(encode(APT_DAT_TEXT).byteLength);
          return request.method === 'HEAD' ? new Response(null, {headers: options.headers}) : new Response(APT_DAT_TEXT, {headers: {'Content-Length': length}});
        }
        return handle(request);
      });
      return seen;
    }

    it('streams and stores the server\'s apt.dat, keyed by its ETag', async () => {
      const seen = serveAptDat({airportsOk: true, headers: {ETag: '"abc"'}});
      const api = createChartApi();
      const opened = await api.openServerFolders('http://127.0.0.1/koukuuzu/');
      expect(opened.xplane?.missing).toEqual([]);
      await vi.waitFor(async () => expect(await api.airportIndexStatus()).toEqual({state: 'ready', airports: 1, stored: false}));
      expect(seen).toEqual(['HEAD', 'GET']);
      // The second visit loads the stored index and never fetches the file.
      const again = serveAptDat({airportsOk: true, headers: {ETag: '"abc"'}});
      await createChartApi().openServerFolders('http://127.0.0.1/koukuuzu/');
      await vi.waitFor(() => expect(again).toEqual(['HEAD']));
    });

    it('builds but does not store when the server sends no ETag or Last-Modified', async () => {
      serveAptDat({airportsOk: true});
      const api = createChartApi();
      await api.openServerFolders('http://127.0.0.1/koukuuzu/');
      await vi.waitFor(async () => expect(await api.airportIndexStatus()).toEqual({state: 'ready', airports: 1, stored: false}));
    });

    it('says apt.dat is not available yet when the server does not flag it', async () => {
      serveAptDat({airportsOk: false});
      const api = createChartApi();
      const opened = await api.openServerFolders('http://127.0.0.1/koukuuzu/');
      expect(opened.xplane?.missing).toEqual([APT_UNAVAILABLE]);
      expect(await api.airportIndexStatus()).toEqual({state: 'none'});
    });
  });
});

describe('ChartApi procedures from CIFP', () => {
  const FIXES = [...XPLANE_TEXTS['earth_fix.dat']!.split('\n').slice(0, -1), '37.40000000 -122.00000000 TFIXA KTST K2', '37.40000000 -122.10000000 TFIXB KTST K2', '99'].join('\n');
  // One STAR and one ILS, hand-written in CIFP's layout round the made-up KTST.
  const cifp = (name: string) =>
    ['I', '1200 Version - test', '', 'RWY:RW28L,,,0012;N37240000,W122120000;', `STAR:010,1,${name},,TFIXA,K2,0,0, E  ,,,IF;`, `STAR:020,1,${name},,TFIXB,K2,0,0, E  ,,,TF;`, 'APPCH:010,I,I28L,,TFIXA,K2,0,0, EEB,,,IF;', 'APPCH:020,I,I28L,,TFIXB,K2,0,0, EEF,,,TF;', 'APPCH:030,I,I28L,,RW28L,K2,0,0, EE ,,,TF;'].join('\n');
  const folderWith = (files: Record<string, string>) => xplaneFolder({replace: {'earth_fix.dat': FIXES, ...files}});
  const jeppesenFolder = () => fixtureFolder();

  it('with both folders and an airport that has CIFP: only CIFP views, SIDs from Jeppesen left out', async () => {
    const api = createChartApi();
    await api.open(jeppesenFolder());
    await api.openXplane(folderWith({'CIFP/KTST.dat': cifp('TEST2')}));
    const list = await api.procedures('KTST');
    expect(list.map((p) => [p.kind, p.name, p.source])).toEqual([['STAR', 'TEST2', 'cifp'], ['APPROACH', 'I28L', 'cifp']]);
    const final = list[1]!.routes.find((r) => r.part === 'final')!;
    expect(final.points.map((p) => p.ident)).toEqual(['TFIXA', 'TFIXB', 'RW28L']);
    expect(final.points.at(-1)!.toThresholdNm).toBe(0);
    expect(list[1]!.final).toEqual({threshold: {lat: 37.4, lon: -122.2, elevationFt: 12}});
  });

  it('with X-Plane alone and an airport that has CIFP: its views', async () => {
    const api = createChartApi();
    await api.openXplane(folderWith({'CIFP/KTST.dat': cifp('TEST2')}));
    expect((await api.procedures('ktst')).map((p) => p.name)).toEqual(['TEST2', 'I28L']);
  });

  it('with both folders but no CIFP for the airport: the Jeppesen SIDs, as before', async () => {
    const api = createChartApi();
    await api.open(jeppesenFolder());
    await api.openXplane(folderWith({'CIFP/KXPO.dat': cifp('OTHER1')}));
    const list = await api.procedures('KTST');
    expect(list.map((p) => [p.kind, p.name, p.source])).toEqual([['SID', 'TEST1', 'jeppesen']]);
    expect(list[0]!.routes[0]!.part).toBe('route');
    expect(list[0]!.routes[0]!.points.every((p) => p.role === null && p.flyOver === false)).toBe(true);
  });

  it('a CIFP file with no procedures leaves the Jeppesen ones; X-Plane alone with none gives nothing', async () => {
    const empty = ['I', '1200 Version - test', '', 'RWY:RW28L,,,0012;N37240000,W122120000;'].join('\n');
    const both = createChartApi();
    await both.open(jeppesenFolder());
    await both.openXplane(folderWith({'CIFP/KTST.dat': empty}));
    expect((await both.procedures('KTST')).map((p) => p.source)).toEqual(['jeppesen']);
    const alone = createChartApi();
    await alone.openXplane(folderWith({'CIFP/KTST.dat': empty}));
    expect(await alone.procedures('KTST')).toEqual([]);
    const without = createChartApi();
    await without.openXplane(folderWith({}));
    expect(await without.procedures('KTST')).toEqual([]);
  });

  it('keeps 30 parsed airports, the least recently used going first', async () => {
    const files = new Map<string, File>();
    const reads = new Map<string, number>();
    for (let i = 0; i < 31; i++) {
      const icao = `K${String(i).padStart(3, '0')}`;
      const file = new File([cifp(`P${i}`)], `${icao}.dat`);
      const text = file.text.bind(file);
      file.text = () => (reads.set(icao, (reads.get(icao) ?? 0) + 1), text());
      files.set(icao, file);
    }
    const api = createChartApi();
    await api.openXplane({...folderWith({}), cifp: files});
    for (const icao of files.keys()) await api.procedures(icao);
    await api.procedures('K030');
    await api.procedures('K001');
    await api.procedures('K000');
    // K000 was the oldest of 31 and dropped; K001 and K030 were still held.
    expect([reads.get('K000'), reads.get('K001'), reads.get('K030')]).toEqual([2, 1, 1]);
  });

  /** A CIFP file whose text waits for `release`, counting its reads; `reading` settles once it is first read. */
  const heldFile = (text: string) => {
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const reading = new Promise<void>((r) => (started = r));
    const file = new File([text], 'KTST.dat');
    const read = file.text.bind(file);
    const held = {file, release, reading, reads: 0};
    file.text = async () => {
      held.reads++;
      started();
      await gate;
      return read();
    };
    return held;
  };

  it('two calls for an airport not yet read parse its file once', async () => {
    const held = heldFile(cifp('TEST2'));
    const api = createChartApi();
    await api.openXplane({...folderWith({}), cifp: new Map([['KTST', held.file]])});
    const both = Promise.all([api.procedures('KTST'), api.procedures('KTST')]);
    await held.reading;
    held.release();
    const [a, b] = await both;
    expect(a.map((p) => p.name)).toEqual(['TEST2', 'I28L']);
    expect(b.map((p) => p.name)).toEqual(['TEST2', 'I28L']);
    expect(held.reads).toBe(1);
  });

  it('a read still going when another X-Plane folder opens (or the folder closes) is not kept for the new one', async () => {
    for (const change of ['open', 'close'] as const) {
      const old = heldFile(cifp('OLD1'));
      const api = createChartApi();
      await api.openXplane({...folderWith({}), cifp: new Map([['KTST', old.file]])});
      const first = api.procedures('KTST');
      await old.reading;
      if (change === 'open') await api.openXplane({...folderWith({}), cifp: new Map([['KTST', new File([cifp('NEW1')], 'KTST.dat')]])});
      else await api.closeXplane();
      old.release();
      // The call that straddled the change answers for the folder open now.
      expect((await first).map((p) => p.name)).toEqual(change === 'open' ? ['NEW1', 'I28L'] : []);
      expect((await api.procedures('KTST')).map((p) => p.name)).toEqual(change === 'open' ? ['NEW1', 'I28L'] : []);
    }
  });

  it('says when the folder handle lost its permission while a CIFP file was read', async () => {
    const api = createChartApi();
    expect(await api.cifpPermissionLost()).toBe(false);
    const denied = async () => {
      throw new DOMException('gone', 'NotAllowedError');
    };
    await api.openXplane({...folderWith({}), baseDir: {kind: 'directory', name: 'X-Plane', values: async function* () {}, getDirectoryHandle: denied, getFileHandle: denied}});
    expect(await api.cifpPermissionLost()).toBe(false);
    expect(await api.procedures('KTST')).toEqual([]);
    expect(await api.cifpPermissionLost()).toBe(true);
  });
});

describe('ChartApi airport details from X-Plane', () => {
  // KTST's two runway ends in CIFP's layout (apt.dat has the same runway, 150 ft wide, asphalt), a localizer with its glide slope, and one more localizer.
  const CIFP = ['I', '1200 Version - test', '', 'RWY:RW10,,,0412;N37300000,W122093600;', 'RWY:RW28,,,0412;N37300000,W122084000;'].join('\n');
  const NAV = [...XPLANE_TEXTS['earth_nav.dat']!.split('\n').slice(0, -1), '4 37.50 -122.16 412 11090 18 36100.000 ITST KTST K2 10 ILS-cat-I', '6 37.50 -122.17 412 11090 10 300100.000 ITST KTST K2 10 GS', '99'].join('\n');
  const folder = (extra: Record<string, string> = {}) => xplaneFolder({replace: {'earth_nav.dat': NAV, 'CIFP/KTST.dat': CIFP, ...extra}});
  const indexReady = (api: ReturnType<typeof createChartApi>) => vi.waitFor(async () => expect(await api.airportIndexStatus()).toMatchObject({state: 'ready'}));

  it('alone: the airport panel has its names, runways, ILS, frequencies and transition', async () => {
    const api = createChartApi();
    await api.openXplane(folder());
    await indexReady(api);
    const info = await api.airportInfo('ktst');
    expect(info).toMatchObject({
      source: 'xplane',
      fromAptDat: true,
      airport: {ident: 'KTST', name: 'Test Intl', city: 'Testville', lat: 37.4, lon: -122.2, elevationFt: 412},
      runways: [{idents: '10/28', surface: 'asphalt', widthFt: 150, ends: [{ident: '10'}, {ident: '28'}]}],
      frequencies: [{service: 'ATIS', callsign: 'TEST ATIS', mhz: [118.25]}],
      ils: [{runway: '10', ident: 'ITST', mhz: 110.9, magneticCourse: 100, glideslope: 3}],
      transition: {altitudeFt: 18000, levelFt: 18000},
      cycle: {cycle: '2611'},
    });
    expect(info?.runways).toHaveLength(1);
    expect(await api.airportInfo('NONE')).toBeNull();
  });

  it('an apt.dat airport with the same ident far away gives no name, frequencies or sizes, in the panel, search or map', async () => {
    const api = createChartApi();
    const far = APT_DAT_TEXT.replace('1302 datum_lat 37.4', '1302 datum_lat 47.4').replaceAll(' 37.5 -122.1', ' 47.5 -122.1');
    await api.openXplane({...folder(), aptDat: new File([far], 'apt.dat', {lastModified: 202})});
    await indexReady(api);
    const info = await api.airportInfo('KTST');
    expect(info).toMatchObject({source: 'xplane', fromAptDat: false, airport: {name: '', city: ''}, frequencies: [], runways: [{idents: '10/28'}]});
    expect(info?.runways[0]?.surface).toBeUndefined();
    expect(await api.searchAirports('Testville')).toEqual([]);
    expect((await api.mapArea(KTST, all(), 40))?.runways).toEqual([]);
    await api.closeXplane();
  });

  it('alone, before the index is ready: runways from CIFP and the ILS, no name', async () => {
    const api = createChartApi();
    const slow = new File([APT_DAT_TEXT], 'apt.dat', {lastModified: 201});
    slow.stream = () => new ReadableStream<Uint8Array<ArrayBuffer>>({start() {}});
    await api.openXplane({...folder(), aptDat: slow});
    const info = await api.airportInfo('KTST');
    expect(info).toMatchObject({source: 'xplane', fromAptDat: false, airport: {name: '', city: ''}, runways: [{idents: '10/28'}], ils: [{runway: '10', ident: 'ITST'}]});
    expect(info?.runways[0]?.surface).toBeUndefined();
    await api.closeXplane();
  });

  it('with both folders, an airport in the Jeppesen data answers as without the X-Plane folder', async () => {
    const jeppesen = createChartApi();
    await jeppesen.open(fixtureFolder());
    const api = createChartApi();
    await api.open(fixtureFolder());
    await api.openXplane(folder());
    await indexReady(api);
    expect(await api.airportInfo('KTST')).toEqual(await jeppesen.airportInfo('KTST'));
  });

  it('mapArea alone: a runway line and the ILS feather from CIFP, apt.dat and earth_nav.dat', async () => {
    const api = createChartApi();
    await api.openXplane(folder());
    await indexReady(api);
    const map = await api.mapArea(KTST, all(), 40, 'KTST');
    expect(map?.runways).toHaveLength(1);
    expect(map?.runways[0]?.from.lat).toBeCloseTo(37.5, 4);
    expect(map?.approaches).toHaveLength(2);
    const ils = map?.approaches.find((a) => a.ils);
    expect(ils).toMatchObject({threshold: {lat: expect.closeTo(37.5, 4), lon: expect.closeTo(-122.16, 4)}, ils: featherLabel({ident: 'ITST', mhz: 110.9, magneticCourse: 100})});
  });

  it('mapArea with both folders draws the airport once, from X-Plane', async () => {
    const jeppesen = createChartApi();
    await jeppesen.open(fixtureFolder());
    const before = await jeppesen.mapArea(KTST, all(), 40, 'KTST');
    const api = createChartApi();
    await api.open(fixtureFolder());
    await api.openXplane(folder());
    await indexReady(api);
    const map = await api.mapArea(KTST, all(), 40, 'KTST');
    expect(before?.runways).toHaveLength(1);
    expect(map?.runways).toHaveLength(1);
    expect(map?.runways).not.toEqual(before?.runways);
    expect(map?.runways[0]?.from.lon).toBeCloseTo(-122.16, 4);
    expect(map?.approaches.filter((a) => a.ils)).toHaveLength(1);
  });

  it('search finds an airport by its apt.dat city once the index is ready', async () => {
    const api = createChartApi();
    const gated = new File([APT_DAT_TEXT], 'apt.dat', {lastModified: 202});
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    gated.stream = () =>
      new ReadableStream<Uint8Array<ArrayBuffer>>({
        async start(controller) {
          await gate;
          controller.enqueue(new TextEncoder().encode(APT_DAT_TEXT));
          controller.close();
        },
      });
    await api.openXplane({...folder(), aptDat: gated});
    expect(await api.searchAirports('testville')).toEqual([]);
    release();
    await indexReady(api);
    expect(await api.searchAirports('testville')).toEqual([{icao: 'KTST', name: 'Test Intl', city: 'Testville', region: 'K2', hasCharts: false}]);
  });
});
