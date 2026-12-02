import {describe, expect, it} from 'vitest';
import {inForce, namedFixes, parseCoordinate, parseFlyChartsTracks, parseNatTracks, trackLines, tracksSummary} from './oceanic-tracks.ts';

const NOW = Date.parse('2026-11-18T12:00:00Z');

const FLYCHARTS = [
  {type: 'P', bound: 'W', code: 'E', location: 'ZAK', route: ['FULMR', 'FASEL', '49N140W', '51N150W', '53N160W', 'RADIC'], altitudes: [], valid_from: '2026-11-18T19:00:00.000Z', valid_to: '2026-11-19T08:00:00.000Z'},
  {type: 'P', bound: 'E', code: '14', location: 'RJJJ', route: ['40N160E', '42N170E', '42N180E', '43N170W', '44N160W'], altitudes: [], valid_from: '2026-11-18T07:00:00.000Z', valid_to: '2026-11-18T21:00:00.000Z'},
  {type: 'P', bound: 'E', code: '2', location: 'RJJJ', route: ['42N160E', '44N170E'], altitudes: [], valid_from: '2026-11-18T07:00:00.000Z', valid_to: '2026-11-18T21:00:00.000Z'},
  {type: 'N', bound: 'W', code: 'A', location: 'EGGX', route: ['59/20', '5930/30', '59/40', '5730/50'], altitudes: [34000, 35000, 37000], valid_from: '2026-11-18T11:30:00.000Z', valid_to: '2026-11-18T19:00:00.000Z'},
  // Left over from earlier days, as the service keeps them.
  {type: 'N', bound: 'W', code: 'J', location: 'EGGX', route: ['53/20', '5430/30'], altitudes: [34000], valid_from: '2026-10-10T11:30:00.000Z', valid_to: '2026-10-10T19:00:00.000Z'},
  {type: 'N', bound: 'E', code: 'Z', location: 'CZQX', route: ['42/50', '43/40', 'ETIKI'], altitudes: [33000, 39000], valid_from: '2026-11-18T01:00:00.000Z', valid_to: '2026-11-18T08:00:00.000Z'},
  // Not a track at all.
  {type: 'X', code: 'Q', route: ['A', 'B']},
  {type: 'N', code: 'B', route: ['ONLY']},
];

const VATSIM = [
  {identifier: 'B', active: true, last_routeing: 'SUNOT 58/20 5830/30 58/40 5630/50 IRLOK', valid_from: '2026-11-18T11:30:00.000000Z', valid_to: '2026-11-18T19:00:00.000000Z', flight_levels: [34000, 35000, 36000], direction: 'west'},
  {identifier: 'A', active: true, last_routeing: 'GOMUP 59/20 5930/30 59/40 5730/50 ENNSO', valid_from: '2026-11-18T11:30:00.000000Z', valid_to: '2026-11-18T19:00:00.000000Z', flight_levels: [34000, 40000], direction: 'west'},
  {identifier: 'Z', active: false, last_routeing: 'AAAAA 50/20 BBBBB', direction: 'east'},
];

describe('parseCoordinate', () => {
  it('reads the North Atlantic form: whole and half degrees, north and west', () => {
    expect(parseCoordinate('59/20')).toEqual({lat: 59, lon: -20});
    expect(parseCoordinate('5930/30')).toEqual({lat: 59.5, lon: -30});
    expect(parseCoordinate('59/2030')).toEqual({lat: 59, lon: -20.5});
    expect(parseCoordinate('45/050')).toEqual({lat: 45, lon: -50});
  });

  it('reads the Pacific form, either side of the date line and the equator', () => {
    expect(parseCoordinate('49N140W')).toEqual({lat: 49, lon: -140});
    expect(parseCoordinate('32N180E')).toEqual({lat: 32, lon: 180});
    expect(parseCoordinate('25N160E')).toEqual({lat: 25, lon: 160});
    expect(parseCoordinate('4930N14030W')).toEqual({lat: 49.5, lon: -140.5});
    expect(parseCoordinate('10S170W')).toEqual({lat: -10, lon: -170});
  });

  it('is undefined for a named fix or nonsense', () => {
    for (const t of ['GOMUP', '', '5/2', '99/20', '5970/30', 'N59W020', '59-20', '49N190W', '49N14W', '49X140W']) expect(parseCoordinate(t)).toBeUndefined();
  });
});

describe('inForce', () => {
  const t = (from: string, to: string) => ({validFromMs: Date.parse(from), validToMs: Date.parse(to)});
  it('keeps a track in force now or starting within twelve hours, and drops one that has ended or is further off', () => {
    expect(inForce(t('2026-11-18T11:30Z', '2026-11-18T19:00Z'), NOW)).toBe(true);
    expect(inForce(t('2026-11-18T19:00Z', '2026-11-19T08:00Z'), NOW)).toBe(true);
    expect(inForce(t('2026-11-18T01:00Z', '2026-11-18T08:00Z'), NOW)).toBe(false);
    expect(inForce(t('2026-11-19T01:00Z', '2026-11-19T08:00Z'), NOW)).toBe(false);
    expect(inForce({validFromMs: 0, validToMs: 0}, NOW)).toBe(true);
  });
});

describe('parseFlyChartsTracks', () => {
  it('reads both oceans, in force only, ordered by system, direction and code (numbers in number order)', () => {
    const tracks = parseFlyChartsTracks(FLYCHARTS, NOW);
    expect(tracks.map((t) => `${t.system} ${t.direction} ${t.id}`)).toEqual(['NAT west A', 'PACOTS east 2', 'PACOTS east 14', 'PACOTS west E']);
    const a = tracks[0]!;
    expect(a.levels).toEqual([340, 350, 370]);
    expect(a.route[1]).toEqual({name: '5930/30', lat: 59.5, lon: -30});
    const e = tracks[3]!;
    expect(e.levels).toEqual([]);
    expect(e.route[0]).toEqual({name: 'FULMR'});
    expect(e.route[2]).toEqual({name: '49N140W', lat: 49, lon: -140});
  });

  it('keeps the later of a track listed twice', () => {
    const twice = [
      {type: 'N', bound: 'W', code: 'A', route: ['50/20', '50/30'], valid_from: '2026-11-18T11:30:00Z', valid_to: '2026-11-18T19:00:00Z'},
      {type: 'N', bound: 'W', code: 'A', route: ['51/20', '51/30'], valid_from: '2026-11-18T12:30:00Z', valid_to: '2026-11-18T19:00:00Z'},
    ];
    const tracks = parseFlyChartsTracks(twice, NOW);
    expect(tracks).toHaveLength(1);
    expect(tracks[0]!.route[0]!.name).toBe('51/20');
  });

  it('never throws on junk', () => {
    for (const junk of [null, {}, 'x', [null, 5, {}, {type: 'N', code: 'A'}]]) expect(parseFlyChartsTracks(junk, NOW)).toEqual([]);
  });
});

describe('parseNatTracks (the stand-in source)', () => {
  it('reads the active North Atlantic tracks, by letter', () => {
    const tracks = parseNatTracks(VATSIM);
    expect(tracks.map((t) => `${t.system} ${t.id}`)).toEqual(['NAT A', 'NAT B']);
    expect(tracks[0]!.levels).toEqual([340, 400]);
    expect(tracks[0]!.route.map((p) => p.name)).toEqual(['GOMUP', '59/20', '5930/30', '59/40', '5730/50', 'ENNSO']);
  });

  it('never throws on junk', () => {
    for (const junk of [null, {}, [null, {identifier: 'AA', last_routeing: 'A B'}, {identifier: 'C', last_routeing: 'ONLY'}]]) expect(parseNatTracks(junk)).toEqual([]);
  });
});

describe('placing tracks', () => {
  it('lists each named fix once, with a coordinate of its own track to look near', () => {
    const fixes = namedFixes(parseFlyChartsTracks(FLYCHARTS, NOW));
    expect(fixes.map((f) => f.name)).toEqual(['FULMR', 'FASEL', 'RADIC']);
    expect(fixes[0]!.near).toEqual({lat: 49, lon: -140});
  });

  it('draws a track through its coordinates and the fixes that were found, skipping one that was not', () => {
    const lines = trackLines(parseNatTracks(VATSIM), {GOMUP: {lat: 59.5, lon: -10}, SUNOT: {lat: 58, lon: -10}, IRLOK: {lat: 56, lon: -57}});
    const a = lines.find((l) => l.track.id === 'A')!;
    // ENNSO wasn't found: the line stops at the last coordinate.
    expect(a.points.map((p) => p.name)).toEqual(['GOMUP', '59/20', '5930/30', '59/40', '5730/50']);
    expect(lines.find((l) => l.track.id === 'B')!.points).toHaveLength(6);
  });

  it('carries a track across the date line as one line: longitudes run on past 180', () => {
    const lines = trackLines(parseFlyChartsTracks(FLYCHARTS, NOW), {});
    const east = lines.find((l) => l.track.id === '14')!;
    // 160E, 170E, 180E, then 170W and 160W continue as 190 and 200.
    expect(east.points.map((p) => p.lon)).toEqual([160, 170, 180, 190, 200]);
    // Westbound from 140W the other way round stays negative.
    const west = trackLines(parseFlyChartsTracks([{type: 'P', bound: 'W', code: 'H', route: ['48N140W', '36N170W', '32N180E', '29N170E'], valid_from: '', valid_to: ''}], NOW), {})[0]!;
    expect(west.points.map((p) => p.lon)).toEqual([-140, -170, -180, -190]);
  });
});

describe('tracksSummary', () => {
  it('says, for each system and direction, which tracks, when valid and at which levels', () => {
    expect(tracksSummary(parseFlyChartsTracks(FLYCHARTS, NOW))).toBe('NAT A westbound, 1130Z to 1900Z, FL340 to FL370. PACOTS E westbound, 1900Z to 0800Z; 2 14 eastbound, 0700Z to 2100Z');
  });

  it("doesn't quote one window for tracks whose times differ", () => {
    const mixed = [
      {type: 'P', bound: 'W', code: 'A', route: ['24N170W', '28N180E'], valid_from: '2026-11-18T19:00:00Z', valid_to: '2026-11-19T08:00:00Z'},
      {type: 'P', bound: 'W', code: 'J', route: ['42N130W', '42N140W'], valid_from: '2026-11-18T05:00:00Z', valid_to: '2026-11-18T21:00:00Z'},
    ];
    expect(tracksSummary(parseFlyChartsTracks(mixed, NOW))).toBe('PACOTS A J westbound, times vary');
  });

  it('names a single level once', () => {
    expect(tracksSummary(parseNatTracks([{identifier: 'B', active: true, last_routeing: '50/20 50/30', valid_from: '2026-11-18T11:30:00Z', valid_to: '2026-11-18T19:00:00Z', flight_levels: [35000], direction: 'west'}]))).toBe('NAT B westbound, 1130Z to 1900Z, FL350');
  });

  it('says so when none are in force', () => {
    expect(tracksSummary([])).toBe('No tracks in force');
  });
});
