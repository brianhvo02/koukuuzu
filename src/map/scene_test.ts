import {describe, expect, it} from 'vitest';
import type {MapData, ProcedureView} from '../worker/api.ts';
import {airportAt, anchorFix, flightLineScene, procedureFixAt, insidePoint, layersAt, mapScene, placeLabels, procedureScene} from './scene.ts';
import {toScreen} from '../render/view.ts';

const data: MapData = {
  centre: {lat: 40, lon: -73},
  airports: [
    {ident: 'KAAA', name: 'A FIELD', lat: 40, lon: -73, hasCharts: true},
    {ident: 'KBBB', name: 'B FIELD', lat: 40.5, lon: -73, hasCharts: false},
  ],
  runways: [{from: {lat: 40, lon: -73}, to: {lat: 40.1, lon: -73}}],
  // Runway 36 with an ILS (flown north to the threshold), and its other end without one.
  approaches: [
    {threshold: {lat: 40, lon: -73}, courseTrue: 360, ils: 'IAAA 110.3 360°'},
    {threshold: {lat: 40.1, lon: -73}, courseTrue: 180},
  ],
  vors: [
    {ident: 'VVV', name: 'VICTOR', lat: 39.5, lon: -73, mhz: 113, type: 'VORTAC'},
    {ident: 'LSV', name: 'NELLIS', lat: 39.5, lon: -72, mhz: 135.5, type: 'TACAN'},
  ],
  ndbs: [{ident: 'NN', name: 'NOVEMBER', lat: 40, lon: -72, khz: 350}],
  waypoints: [{ident: 'WAYPT', lat: 40.25, lon: -73}],
  airways: [{ident: 'V1', from: {lat: 40, lon: -73}, to: {lat: 41, lon: -73}}],
  airspaces: [{name: 'R-1', kind: 'restricted', limits: 'SFC–UNL', rings: [[{lat: 40, lon: -73}, {lat: 40.5, lon: -73}]]}],
  obstacles: [{lat: 40.1, lon: -73, msl: 1806, agl: 1792, lit: true}],
  holds: [{lat: 40.25, lon: -73, inboundMagnetic: 45, inboundTrue: 32, turn: 'L', legMinutes: 1}],
  msa: [{centre: {lat: 40, lon: -73}, bearingRef: 'M', variation: 10, sectors: [{fromDeg: 0, toDeg: 360, altitudeFt: 3000, radiusNm: 25}]}],
};

describe('mapScene', () => {
  it('places an MSA with its bearings made true (magnetic + variation) and the magnetic north tick', () => {
    const [m] = mapScene(data).msa;
    expect(m!.x).toBeCloseTo(0);
    // Magnetic north (magnetic bearing 0) lies at true bearing 0 + variation: 010° with 10°E.
    expect(m!.magneticNorth).toBe(10);
    expect(m!.sectors).toEqual([{fromTrue: 10, toTrue: 370, altitudeFt: 3000, radiusNm: 25}]);
  });

  it('lays an ILS out as a feather where the approach comes from, and gives a runway end without one a centreline', () => {
    const s = mapScene(data);
    expect(s.feathers).toHaveLength(1);
    const [tx, ty, lx, ly, nx, ny, rx, ry] = s.feathers[0]!.points;
    expect(s.feathers[0]!.label).toBe('IAAA 110.3 360°');
    // Tip at the threshold (the centre); flown north, so the feather lies to the south (y grows south).
    expect([tx, ty]).toEqual([0, 0]);
    expect(nx).toBeCloseTo(0);
    expect(ny).toBeGreaterThan(9);
    // Flying north, left is west and right is east.
    expect(lx).toBeLessThan(0);
    expect(rx).toBeGreaterThan(0);
    expect(ly).toBeGreaterThan(ny);
    expect(ry).toBeGreaterThan(ny);
    // The other end is flown south, so its centreline runs out to the north of its threshold.
    expect(s.centrelines).toHaveLength(1);
    const [x1, y1, x2, y2] = s.centrelines[0]!;
    expect(x1).toBeCloseTo(0);
    expect(x2).toBeCloseTo(0);
    expect(y2).toBeLessThan(y1);
  });

  it('places everything in chart units from the centre, north up (y grows south); x is 60 per degree of longitude, y by Mercator', () => {
    const s = mapScene(data);
    // 0.5° north of 40° is 39.31 chart units up under Mercator (a degree stretches with latitude).
    expect(s.airports.map((a) => [a.ident, a.x, a.charted])).toEqual([
      ['KAAA', 0, true],
      ['KBBB', 0, false],
    ]);
    expect(s.airports[0]!.y).toBe(0);
    expect(s.airports[1]!.y).toBeCloseTo(-39.3068073327149, 6);
    expect(s.runways[0]).toEqual([0, 0, 0, expect.closeTo(-7.838188652576726, 6)]);
    // A hold: its fix, inbound true course, turn and leg (a minute drawn as 3.5 NM).
    expect(s.holds).toEqual([{x: 0, y: expect.closeTo(-19.617105287352942, 6), inboundTrue: 32, turn: 'L', legNm: 3.5}]);
    expect(s.obstacles).toEqual([{x: 0, y: expect.closeTo(-7.838188652576726, 6), msl: 1806, agl: 1792, lit: true}]);
    expect(s.vors[0]).toMatchObject({
      ident: 'VVV',
      x: 0,
      y: expect.closeTo(39.020024192965714, 6),
      label: 'VICTOR 113.00',
      type: 'VORTAC',
    });
    // A TACAN is labelled with its channel, not the frequency paired with it.
    expect(s.vors[1]).toMatchObject({ident: 'LSV', label: 'NELLIS CH 12X', type: 'TACAN'});
    expect(s.ndbs[0]).toMatchObject({
      ident: 'NN',
      y: 0,
      label: 'NOVEMBER 350',
    });
    // A degree of longitude is 60 chart units at every latitude under constant-R Mercator.
    expect(s.ndbs[0]!.x).toBeCloseTo(60, 9);
    expect(s.waypoints[0]).toMatchObject({ident: 'WAYPT', x: 0, y: expect.closeTo(-19.617105287352942, 6)});
    expect(s.airways[0]).toEqual({ident: 'V1', x1: 0, y1: 0, x2: 0, y2: expect.closeTo(-78.9076827253247, 6)});
    // Airspace rings as flat x, y lists.
    expect(s.airspaces).toEqual([{name: 'R-1', kind: 'restricted', limits: 'SFC–UNL', rings: [[0, 0, 0, expect.closeTo(-39.3068073327149, 6)]], inside: undefined}]);
  });
});

describe('rings across 180°', () => {
  it('stay in one piece: each point follows on from the one before rather than jumping to the far side', () => {
    // Fiji's FIR, seen from a map centred on 0°: 175°E is 175° east, and 175°W carries on east
    // to 185°, rather than jumping back to 175° west across the whole map.
    const fiji: MapData = {...data, centre: {lat: -17, lon: 0}, airspaces: [{name: 'NADI', kind: 'fir', rings: [[{lat: -10, lon: 175}, {lat: -10, lon: -175}, {lat: -20, lon: -175}, {lat: -20, lon: 175}]]}]};
    const [ring] = mapScene(fiji).airspaces[0]!.rings;
    const xs = ring!.filter((_, i) => i % 2 === 0);
    // x is 60 chart units per degree of longitude at every latitude under constant-R Mercator.
    expect(xs.map((x) => x / 60)).toEqual([175, 185, 185, 175].map((d) => expect.closeTo(d, 6)));
  });
});

describe('insidePoint', () => {
  it('is the centre of a convex outline', () => {
    expect(insidePoint([[0, 0, 10, 0, 10, 10, 0, 10]])).toEqual([5, 5]);
  });

  it('stays inside a C-shaped sector whose centre is outside it', () => {
    // A C open to the east: the box centre (5, 5) is in the gap.
    const c = [0, 0, 10, 0, 10, 2, 2, 2, 2, 8, 10, 8, 10, 10, 0, 10];
    const [x, y] = insidePoint([c])!;
    const inside = (x >= 0 && x <= 2) || ((y <= 2 || y >= 8) && x <= 10);
    expect(inside && y >= 0 && y <= 10).toBe(true);
  });

  it('uses the largest ring, and is undefined with no area', () => {
    expect(insidePoint([[0, 0, 1, 0, 1, 1, 0, 1], [20, 20, 40, 20, 40, 40, 20, 40]])).toEqual([30, 30]);
    expect(insidePoint([[0, 0, 0, -30]])).toBeUndefined();
  });
});

describe('airportAt', () => {
  const view = {scale: 10, offsetX: 500, offsetY: 400, dpr: 1, fitScale: 10};
  const s = mapScene(data);

  it('finds the airport under the pointer, within a few pixels', () => {
    expect(airportAt(s, view, 503, 398)?.ident).toBe('KAAA');
    // KBBB is 0.5° north of the centre: 39.3 chart units up, so 7 px from the top at scale 10.
    expect(airportAt(s, view, 500, 7)?.ident).toBe('KBBB');
  });

  it('is undefined away from every airport', () => {
    expect(airportAt(s, view, 600, 400)).toBeUndefined();
  });

  it('under a track-up bearing, hits the rotated screen position, not the un-rotated one', () => {
    const aaa = s.airports.find((a) => a.ident === 'KAAA')!;
    const bbb = s.airports.find((a) => a.ident === 'KBBB')!;
    // Rotate about KAAA's screen position (the pivot — as the centred ownship would be).
    const pivot = {x: aaa.x * view.scale + view.offsetX, y: aaa.y * view.scale + view.offsetY};
    const rview = {...view, bearing: Math.PI / 2, pivot};
    // KBBB drawn position is now its rotated screen point: airportAt must find it there.
    const r = toScreen(bbb.x, bbb.y, rview);
    expect(airportAt(s, rview, r.x, r.y)?.ident).toBe('KBBB');
    // Its OLD un-rotated position (far from everything under 90°) selects nothing.
    expect(airportAt(s, rview, bbb.x * view.scale + view.offsetX, bbb.y * view.scale + view.offsetY)).toBeUndefined();
  });
});

describe('placeLabels', () => {
  it('keeps labels in the order given and drops any that would overlap one already kept', () => {
    const kept = placeLabels([
      {text: 'FIRST', x: 0, y: 0, width: 40, height: 10},
      {text: 'OVERLAPS', x: 30, y: 5, width: 40, height: 10},
      {text: 'CLEAR', x: 100, y: 0, width: 40, height: 10},
      {text: 'TOUCHES', x: 140, y: 0, width: 10, height: 10},
    ]);
    expect(kept.map((l) => l.text)).toEqual(['FIRST', 'CLEAR', 'TOUCHES']);
  });
});

describe('layersAt', () => {
  it('procedure labels: none from the world to a region, names at the cockpit zoom, full chart labels zoomed in', () => {
    expect([0.05, 2, 5.9, 6, 19.9, 20, 40].map((z) => layersAt(z).procedureLabels)).toEqual(['none', 'none', 'none', 'names', 'names', 'full', 'full']);
  });

  it('shows waypoints, then their names and airway names, only once zoomed in enough to read them', () => {
    expect(layersAt(2)).toMatchObject({waypoints: false, waypointNames: false, airwayNames: false, otherAirportNames: false, airspaceLimits: false});
    expect(layersAt(5)).toMatchObject({airspaceLimits: true});
    expect(layersAt(12)).toMatchObject({waypoints: true, waypointNames: false, airwayNames: true, otherAirportNames: true});
    expect(layersAt(40)).toMatchObject({waypoints: true, waypointNames: true, airwayNames: true});
    // An obstacle's height above ground beside its top's elevation, once close in.
    expect(layersAt(10)).toMatchObject({obstacleHeights: false});
    expect(layersAt(20)).toMatchObject({obstacleHeights: true});
  });

  it('zoomed out to a continent airports are dots, and across the world they lose their names', () => {
    expect(layersAt(0.1)).toMatchObject({airportDots: true, airportNames: false});
    expect(layersAt(0.5)).toMatchObject({airportDots: true, airportNames: true});
    expect(layersAt(5)).toMatchObject({airportDots: false, airportNames: true});
  });
});

describe('procedureScene', () => {
  it("a procedure's routes as lines in nautical miles from the centre, and each fix once with its name", () => {
    const s = procedureScene(
      {
        kind: 'STAR',
        name: 'CAMRN5',
        source: 'jeppesen',
        routes: [
          {transition: 'A', runwayTransition: 'ALL', part: 'route', points: [{ident: 'ONE', lat: 39.5, lon: -73, role: null, flyOver: false}, {ident: 'TWO', lat: 40, lon: -73, role: null, flyOver: false}], pieces: [{dashed: false, missed: false, points: [{lat: 39.5, lon: -73}, {lat: 40, lon: -73}]}], holds: [{lat: 40, lon: -73, inboundTrue: 190, turn: 'R', legNm: 4}]},
          {transition: 'B', runwayTransition: 'ALL', part: 'route', points: [{ident: 'TRI', lat: 40, lon: -72, role: null, flyOver: false}, {ident: 'TWO', lat: 40, lon: -73, role: null, flyOver: false}], pieces: [{dashed: true, missed: false, points: [{lat: 40, lon: -72}, {lat: 40, lon: -73}]}], holds: []},
        ],
      },
      {lat: 40, lon: -73},
    );
    expect(s.lines.map((l) => [l.dashed, l.points.map(Math.round)])).toEqual([
      [false, [0, 39, 0, 0]],
      [true, [60, 0, 0, 0]],
    ]);
    expect(s.holds).toEqual([{x: 0, y: 0, inboundTrue: 190, turn: 'R', legNm: 4}]);
    expect(s.fixes.map((f) => f.ident)).toEqual(['ONE', 'TWO', 'TRI']);
  });
});

describe('procedureScene for approaches', () => {
  const fix = (ident: string, lat: number, extra = {}) => ({ident, lat, lon: -73, role: null, flyOver: false, ...extra});
  const approach: ProcedureView = {
    kind: 'APPROACH',
    name: 'I28',
    source: 'cifp',
    final: {verticalAngleDeg: 3},
    routes: [
      {transition: 'AAA', runwayTransition: 'ALL', part: 'transition', points: [fix('AAA', 40.3, {role: 'IAF'}), fix('FAFXX', 40.1)], pieces: [{dashed: false, missed: false, points: [{lat: 40.3, lon: -73}, {lat: 40.1, lon: -73}]}], holds: []},
      {transition: 'BBB', runwayTransition: 'ALL', part: 'transition', points: [fix('BBB', 40.2, {role: 'IAF'}), fix('FAFXX', 40.1)], pieces: [{dashed: false, missed: false, points: [{lat: 40.2, lon: -73}, {lat: 40.1, lon: -73}]}], holds: []},
      {transition: 'ALL', runwayTransition: 'ALL', part: 'final', points: [fix('FAFXX', 40.1, {role: 'FAF', alt: {kind: 'at', ft: 2600}, speedKt: 170, glideSlopeFt: 2600}), fix('RWXX', 40)], pieces: [{dashed: false, missed: false, points: [{lat: 40.1, lon: -73}, {lat: 40, lon: -73}]}], holds: []},
      {transition: 'ALL', runwayTransition: 'ALL', part: 'missed', points: [fix('MAXX', 39.9)], pieces: [{dashed: false, missed: true, points: [{lat: 40, lon: -73}, {lat: 39.9, lon: -73}]}], holds: []},
    ],
  };
  const centre = {lat: 40, lon: -73};

  it('marks the missed approach, the transitions not chosen, the role of the scene and the glide path', () => {
    const s = procedureScene(approach, centre, {role: 'plan', transition: 'AAA'});
    expect(s.role).toBe('plan');
    expect(s.lines.map((l) => [!!l.missed, !!l.faint])).toEqual([[false, false], [false, true], [false, false], [true, false]]);
    expect(s.finalLabel).toBe('3.00°');
    expect(s.finalLabelAt?.y).toBeCloseTo(-3.9, 0);
    const faf = s.fixes.find((f) => f.ident === 'FAFXX')!;
    expect(faf).toMatchObject({role: 'FAF', alt: {kind: 'at', ft: 2600}, speedKt: 170, glideSlopeFt: 2600});
    expect(faf.faint).toBeUndefined();
    expect(s.fixes.find((f) => f.ident === 'BBB')!.faint).toBe(true);
  });

  it("marks a hold in the missed approach missed, and one on a transition not chosen faint", () => {
    const hold = (lat: number, missed?: true) => ({lat, lon: -73, inboundTrue: 0, turn: 'R' as const, legNm: 4, ...(missed && {missed})});
    const routes = approach.routes.map((r) => (r.transition === 'BBB' ? {...r, holds: [hold(40.2)]} : r.part === 'missed' ? {...r, holds: [hold(39.9, true)]} : r.transition === 'AAA' ? {...r, holds: [hold(40.3)]} : r));
    const s = procedureScene({...approach, routes}, centre, {transition: 'AAA'});
    expect(s.holds.map((h) => [!!h.missed, !!h.faint])).toEqual([[false, false], [false, true], [true, false]]);
  });

  it('draws every transition alike when none is chosen, and is picked by default', () => {
    const s = procedureScene(approach, centre);
    expect(s.role).toBe('picked');
    expect(s.lines.some((l) => l.faint)).toBe(false);
  });
});

describe('flightLineScene', () => {
  it('one polyline through every plan point in order, a fix each, the origin and destination marked', () => {
    const s = flightLineScene(
      {
        origin: 'KAAA',
        dest: 'KBBB',
        points: [
          {ident: 'KAAA', kind: 'airport', lat: 40, lon: -73, via: 'ADEP', altitudeFt: 0},
          {ident: 'MID', kind: 'fix', lat: 40, lon: -72, via: 'DRCT', altitudeFt: 0},
          {ident: 'KBBB', kind: 'airport', lat: 39.5, lon: -72, via: 'ADES', altitudeFt: 0},
        ],
        airports: ['KAAA', 'KBBB'],
      },
      {lat: 40, lon: -73},
    );
    expect(s.line.map(Math.round)).toEqual([0, 0, 60, 0, 60, 39]);
    expect(s.fixes.map((f) => [f.ident, f.role])).toEqual([
      ['KAAA', 'origin'],
      ['MID', 'fix'],
      ['KBBB', 'dest'],
    ]);
    expect(s.fixes[1]!.x).toBeCloseTo(60, 6);
  });
});

describe('the date line', () => {
  const across = (lon: number, at: {lat: number; lon: number}) => ({lat: at.lat, lon});
  const maxStepDeg = (xs: number[]) => Math.max(...xs.slice(1).map((x, i) => Math.abs(x - xs[i]!) / 60));

  it('a flight plan across it is one line however far away the map is centred', () => {
    const plan = {
      origin: 'KSFO',
      dest: 'RJTT',
      points: [
        {ident: 'KSFO', kind: 'airport' as const, lat: 37.62, lon: -122.38, via: 'ADEP', altitudeFt: 0},
        {ident: 'A', kind: 'fix' as const, lat: 48, lon: -179, via: 'DRCT', altitudeFt: 0},
        {ident: 'B', kind: 'fix' as const, lat: 48, lon: 178, via: 'DRCT', altitudeFt: 0},
        {ident: 'RJTT', kind: 'airport' as const, lat: 35.55, lon: 139.78, via: 'ADES', altitudeFt: 0},
      ],
      airports: ['KSFO', 'RJTT'],
    };
    for (const lon of [-122.38, -0.45, 55]) {
      const s = flightLineScene(plan, {lat: 51, lon});
      const xs = s.line.filter((_, i) => i % 2 === 0);
      expect(maxStepDeg(xs), `centre ${lon}`).toBeLessThan(60);
      expect(s.fixes.map((f) => f.x)).toEqual(xs);
    }
  });

  it('a procedure across it stays in one piece, its fixes and holds with it', () => {
    const s = procedureScene(
      {
        kind: 'STAR',
        name: 'DATE1',
        source: 'jeppesen',
        routes: [
          {
            transition: 'ALL',
            runwayTransition: 'ALL',
            part: 'route',
            points: [{ident: 'WEST', lat: 10, lon: 179.8, role: null, flyOver: false}, {ident: 'EAST', lat: 10, lon: -179.8, role: null, flyOver: false}],
            pieces: [{dashed: false, missed: false, points: [{lat: 10, lon: 179.8}, {lat: 10, lon: -179.8}]}],
            holds: [{lat: 10, lon: -179.8, inboundTrue: 90, turn: 'R', legNm: 4}],
          },
        ],
      },
      across(0, {lat: 10, lon: 0}),
    );
    const [a, b] = [s.lines[0]!.points[0]!, s.lines[0]!.points[2]!];
    expect(Math.abs(b - a) / 60).toBeCloseTo(0.4, 6);
    expect(s.fixes.find((f) => f.ident === 'EAST')!.x).toBeCloseTo(b, 6);
    expect(s.holds[0]!.x).toBeCloseTo(b, 6);
  });
});

describe('procedureFixAt', () => {
  const scene = (x: number, ident: string) => ({role: 'picked' as const, source: 'cifp' as const, lines: [], holds: [], fixes: [{ident, x, y: 0}]});
  const view = {scale: 10, offsetX: 100, offsetY: 100, dpr: 1, fitScale: 10};
  it('finds the fix within 12 px, the nearest across both procedures, and nothing farther', () => {
    const scenes = [scene(0, 'ONE'), {...scene(1, 'TWO'), role: 'plan' as const}];
    // ONE is drawn at 100, TWO at 110.
    expect(procedureFixAt(scenes, view, 108, 100, 10)?.fix.ident).toBe('TWO');
    expect(procedureFixAt(scenes, view, 108, 100, 10)?.scene.role).toBe('plan');
    expect(procedureFixAt(scenes, view, 94, 106, 10)?.fix.ident).toBe('ONE');
    expect(procedureFixAt(scenes, view, 130, 100, 10)).toBeUndefined();
  });
  it('skips a Jeppesen-source scene', () => {
    expect(procedureFixAt([{...scene(0, 'ONE'), source: 'jeppesen' as const}], view, 100, 100, 10)).toBeUndefined();
  });
  it('finds nothing zoomed out where the fixes are not labelled (under 6 px a mile), so a tap goes on to the airport', () => {
    expect(procedureFixAt([scene(0, 'ONE')], view, 100, 100, 5.9)).toBeUndefined();
    expect(procedureFixAt([scene(0, 'ONE')], view, 100, 100, 6)?.fix.ident).toBe('ONE');
  });
});

describe('anchorFix', () => {
  const fix = {x: 0, y: 0};
  const view = {scale: 10, offsetX: 100, offsetY: 100, dpr: 1, fitScale: 10};
  it('follows the fix when the view pans, and flips toward the middle near an edge', () => {
    expect(anchorFix(fix, view, 800, 600)).toEqual({x: 100, y: 100, left: false, up: false});
    expect(anchorFix(fix, {...view, offsetX: 400, offsetY: 200}, 800, 600)).toEqual({x: 400, y: 200, left: false, up: false});
    expect(anchorFix(fix, {...view, offsetX: 700, offsetY: 550}, 800, 600)).toMatchObject({left: true, up: true});
  });
  it('is null once the fix is off the map by more than the margin', () => {
    expect(anchorFix(fix, {...view, offsetX: -30}, 800, 600)).not.toBeNull();
    expect(anchorFix(fix, {...view, offsetX: -50}, 800, 600)).toBeNull();
    expect(anchorFix(fix, {...view, offsetY: 700}, 800, 600)).toBeNull();
  });
});
