import {describe, expect, it} from 'vitest';
import {buildJ3n, j3nRecord} from '../../test/fixtures/build.ts';
import {openJ3n} from './j3n.ts';
import {decodeLeg, groupProcedures, legsFor, pathTerm, routeGeometry} from './procedure.ts';

/** A SIDPathTerm/STARPathTerm record: airport, its key, the runway, the fix, the course ×10, and the three names. */
const leg = (o: {airport?: string; runway?: number; fix?: [number, number]; course?: number; transition?: string; name: string; runwayTransition?: string}) =>
  j3nRecord(120, [
    [4, 'u32', 24],
    [8, 'i32', -1],
    [16, 'ascii', o.airport ?? 'KJFK'],
    [24, 'u32', 9058],
    [28, 'u32', 5],
    [32, 'i32', o.runway ?? -1],
    [36, 'i32', o.runway === undefined ? -1 : 6],
    [40, 'i32', o.fix?.[0] ?? -1],
    [44, 'i32', o.fix?.[1] ?? -1],
    ...([48, 52, 56, 60] as const).map((at): [number, 'i32', number] => [at, 'i32', -1]),
    [80, 'u8', o.fix ? 7 : 19],
    [86, 'u16', (o.course ?? 0) * 10],
    [90, 'ascii', o.transition ?? ''],
    [96, 'ascii', o.name],
    [103, 'ascii', o.runwayTransition ?? ''],
  ]);

describe('SIDs and STARs', () => {
  it('a leg: its airport, runway, fix (key and table), course, and the procedure and transition names', () => {
    expect(decodeLeg(leg({runway: 21446, course: 44, transition: 'CANDR', name: 'DEEZZ6', runwayTransition: 'RW04L'}))).toEqual({
      airport: 'KJFK',
      runway: 21446,
      fix: undefined,
      code: 19,
      altitudeFt: undefined,
      navaid: undefined,
      centre: undefined,
      course: 44,
      transition: 'CANDR',
      name: 'DEEZZ6',
      runwayTransition: 'RW04L',
    });
    expect(decodeLeg(leg({fix: [51151, 4], name: 'DEEZZ6'}))).toMatchObject({runway: undefined, fix: {key: 51151, table: 4}, course: undefined});
  });

  it('legs grouped by procedure, then by route (its transitions), in order', () => {
    const legs = [
      leg({runway: 21446, course: 44, transition: 'CANDR', name: 'DEEZZ6', runwayTransition: 'RW04L'}),
      leg({runway: 21446, fix: [51151, 4], transition: 'CANDR', name: 'DEEZZ6', runwayTransition: 'RW04L'}),
      leg({fix: [51151, 4], transition: 'CANDR', name: 'DEEZZ6', runwayTransition: 'RW13B'}),
      leg({fix: [50732, 4], transition: 'CANDR', name: 'DEEZZ6', runwayTransition: 'RW13B'}),
      leg({fix: [1, 4], name: 'JFK5', runwayTransition: 'RW31L'}),
    ].map(decodeLeg);
    const procs = groupProcedures(legs);
    expect(procs.map((p) => [p.name, p.routes.map((r) => [r.transition, r.runwayTransition, r.legs.length])])).toEqual([
      ['DEEZZ6', [['CANDR', 'RW04L', 2], ['CANDR', 'RW13B', 2]]],
      ['JFK5', [['', 'RW31L', 1]]],
    ]);
  });

  it("an airport's legs, found by binary search in the table sorted by airport ident", async () => {
    const airports = ['05U', 'EGLL', 'KJFK', 'KJFK', 'KJFK', 'KLGA', 'ZYYJ'];
    const file = new Blob([buildJ3n({table: 24, recordSize: 120, key: 'Airport Ident', records: airports.map((airport, i) => leg({airport, fix: [i, 4], name: `P${i}`}))})]);
    const table = await openJ3n(file);
    expect((await legsFor(table, file, 'KJFK')).map((l) => l.name)).toEqual(['P2', 'P3', 'P4']);
    expect(await legsFor(table, file, 'KXXX')).toEqual([]);
    expect((await legsFor(table, file, 'ZYYJ')).map((l) => l.name)).toEqual(['P6']);
  });

  it('pathTerm maps Jeppesen codes to ARINC terminators', () => {
    const table = {IF: 5, FA: 3, AF: 1, RF: 18, CA: 8, VA: 19, CD: 9, VD: 20, CR: 11, VR: 23, CI: 10, VI: 21, VM: 22, TF: 7, DF: 13};
    for (const [term, code] of Object.entries(table)) expect(pathTerm(code)).toBe(term);
    expect([14, 15, 16].map(pathTerm)).toEqual(['HA', 'HF', 'HM']);
    expect([12, 17].map(pathTerm)).toEqual(['CF', 'CF']);
    expect(pathTerm(99)).toBeUndefined();
  });

  describe('the route drawn', () => {
    const nm = (a: {lat: number; lon: number}, b: {lat: number; lon: number}) => Math.hypot((b.lat - a.lat) * 60, (b.lon - a.lon) * 60 * Math.cos((a.lat * Math.PI) / 180));
    const runway = {lat: 40.62, lon: -73.78};

    it('a SID: from the runway along the heading (magnetic, made true) until the altitude at 300 ft a mile, then direct to the fix', () => {
      const fix = {ident: 'DEEZZ', lat: 41.11, lon: -73.78};
      const g = routeGeometry([{path: 'VA', course: 44, altitudeFt: 520}, {path: 'DF', fix}], {start: runway, variation: -13, elevationFt: 13});
      expect(g.pieces).toHaveLength(1);
      const [from, climbed, to] = g.pieces[0]!.points;
      expect(from).toEqual(runway);
      expect(nm(runway, climbed!)).toBeCloseTo(507 / 300, 2);
      // 044° magnetic with 13° W is 031° true.
      const bearing = (Math.atan2((climbed!.lon - runway.lon) * Math.cos((runway.lat * Math.PI) / 180), climbed!.lat - runway.lat) * 180) / Math.PI;
      expect(bearing).toBeCloseTo(31, 1);
      expect(to).toEqual(fix);
      expect(g.pieces[0]!.dashed).toBe(false);
    });

    it('a leg with no fix and a course (an unknown Jeppesen code is mapped to CF) draws a 3 NM stub', () => {
      const fix = {ident: 'A', lat: 40, lon: -73};
      const g = routeGeometry([{path: 'IF', fix}, {path: 'CF', course: 90}], {variation: 0, elevationFt: 0});
      expect(g.pieces).toHaveLength(1);
      expect(nm(fix, g.pieces[0]!.points[1]!)).toBeCloseTo(3, 3);
      expect(g.pieces[0]!.dashed).toBe(false);
    });

    it('vectors at the end: a dashed line 5 NM along the heading from the last fix', () => {
      const fix = {ident: 'A', lat: 40, lon: -73};
      const g = routeGeometry([{path: 'IF', fix}, {path: 'VM', course: 90}], {variation: 0, elevationFt: 0});
      expect(g.pieces.map((p) => p.dashed)).toEqual([true]);
      expect(nm(fix, g.pieces[0]!.points[1]!)).toBeCloseTo(5, 3);
      expect(g.pieces[0]!.points[1]!.lon).toBeGreaterThan(-73);
    });

    it('an arc about its centre (RF) or its DME (AF), the short way round, ending at the fix', () => {
      const centre = {lat: 40, lon: -73};
      const east = {ident: 'E', lat: 40, lon: -73 + 30 / (60 * Math.cos((40 * Math.PI) / 180))};
      for (const leg of [{path: 'RF', fix: east, centre}, {path: 'AF', fix: east, navaid: centre}] as const) {
        const g = routeGeometry([{path: 'IF', fix: {ident: 'N', lat: 40.5, lon: -73}}, leg], {variation: 0, elevationFt: 0});
        const points = g.pieces[0]!.points;
        expect(points.length).toBeGreaterThan(8);
        expect(points.at(-1)).toEqual(east);
        for (const p of points) expect(nm(centre, p)).toBeCloseTo(30, 0);
        // The short way: through the north-east, never west of the centre.
        expect(points.every((p) => p.lon >= -73 - 1e-9)).toBe(true);
      }
    });

    it('fix to fix legs join; an IF starts again; a hold is drawn at its fix with its inbound course made true', () => {
      const [a, b, c] = [{ident: 'A', lat: 40, lon: -73}, {ident: 'B', lat: 40.2, lon: -73}, {ident: 'C', lat: 41, lon: -72}];
      const g = routeGeometry([{path: 'IF', fix: a}, {path: 'TF', fix: b}, {path: 'HM', fix: b, course: 200}, {path: 'IF', fix: c}, {path: 'TF', fix: a}], {variation: -10, elevationFt: 0});
      expect(g.pieces.map((p) => p.points.map((q) => (q as {ident?: string}).ident))).toEqual([
        ['A', 'B'],
        ['C', 'A'],
      ]);
      expect(g.holds).toEqual([{lat: 40.2, lon: -73, inboundTrue: 190, turn: 'R', legNm: 4}]);
    });

    describe('every ARINC leg type', () => {
      const o = {variation: 0, elevationFt: 0};
      const kx = Math.cos((40 * Math.PI) / 180);
      /** A point `east` NM east and `north` NM north of 40N 73W. */
      const at = (east: number, north: number) => ({lat: 40 + north / 60, lon: -73 + east / (60 * kx)});
      const xy = (p: {lat: number; lon: number}) => ({x: (p.lon + 73) * 60 * kx, y: (p.lat - 40) * 60});
      const origin = {ident: 'O', ...at(0, 0)};
      const start = [{path: 'IF', fix: origin}] as const;

      it('TF, CF and DF go to the fix', () => {
        for (const path of ['TF', 'CF', 'DF'] as const) {
          const fix = {ident: 'F', ...at(5, 5)};
          const g = routeGeometry([...start, {path, fix, course: 45}], o);
          expect(g.pieces.map((p) => p.points)).toEqual([[origin, fix].map(({lat, lon}) => expect.objectContaining({lat, lon}))]);
          expect(g.pieces[0]!.missed).toBe(false);
        }
      });

      it('FC: from the fix on the course for the distance', () => {
        const g = routeGeometry([{path: 'FC', fix: origin, course: 90, distanceNm: 6}], o);
        expect(g.pieces[0]!.points).toHaveLength(2);
        expect(nm(origin, g.pieces[0]!.points[1]!)).toBeCloseTo(6, 3);
        expect(g.pieces[0]!.points[1]!.lon).toBeGreaterThan(origin.lon);
        expect(g.pieces[0]!.dashed).toBe(false);
      });

      it('FD, CD and VD: on the course until the DME distance from the navaid, else the distance, else 3 NM', () => {
        const navaid = at(10, 0);
        for (const path of ['FD', 'CD', 'VD'] as const) {
          const leg = {path, course: 90, navaid, rhoNm: 4, ...(path === 'FD' ? {fix: origin} : {})} as const;
          const g = routeGeometry([...(path === 'FD' ? [] : start), leg], o);
          const end = g.pieces[0]!.points.at(-1)!;
          expect(nm(navaid, end)).toBeCloseTo(4, 3);
          expect(xy(end).x).toBeCloseTo(6, 2);
          expect(g.pieces[0]!.dashed).toBe(path === 'VD');
        }
        const far = routeGeometry([...start, {path: 'CD', course: 90, distanceNm: 7}], o);
        expect(nm(origin, far.pieces[0]!.points.at(-1)!)).toBeCloseTo(7, 3);
        const none = routeGeometry([...start, {path: 'CD', course: 90}], o);
        expect(nm(origin, none.pieces[0]!.points.at(-1)!)).toBeCloseTo(3, 3);
      });

      it('FM and VM: a 5 NM dashed stub', () => {
        for (const path of ['FM', 'VM'] as const) {
          const g = routeGeometry([...start, {path, course: 0}], o);
          expect(g.pieces.map((p) => p.dashed)).toEqual([true]);
          expect(nm(origin, g.pieces[0]!.points[1]!)).toBeCloseTo(5, 3);
        }
      });

      it('CR and VR: on the course until the radial from the navaid is crossed, else 3 NM; VR is dashed', () => {
        // Navaid 10 NM east; the 360 radial from it is the line x = 10, y > 0. Flying 090 from y = 2 crosses it at x = 10.
        const navaid = at(10, 0);
        const from = {ident: 'S', ...at(0, 2)};
        for (const path of ['CR', 'VR'] as const) {
          const g = routeGeometry([{path: 'IF', fix: from}, {path, course: 90, navaid, thetaDeg: 0}], o);
          const end = xy(g.pieces[0]!.points.at(-1)!);
          expect(end.x).toBeCloseTo(10, 2);
          expect(end.y).toBeCloseTo(2, 2);
          expect(g.pieces[0]!.dashed).toBe(path === 'VR');
        }
        // The 180 radial is south of the navaid, behind the track: never crossed, so 3 NM.
        const g = routeGeometry([{path: 'IF', fix: from}, {path: 'CR', course: 90, navaid, thetaDeg: 180}], o);
        expect(nm(from, g.pieces[0]!.points.at(-1)!)).toBeCloseTo(3, 3);
      });

      it('VI draws no line', () => {
        const g = routeGeometry([...start, {path: 'VI', course: 90}], o);
        expect(g.pieces).toEqual([]);
      });

      it('AF: an arc about the navaid at the DME distance, in the turn direction, every point on the radius', () => {
        const navaid = at(0, 0);
        const from = {ident: 'S', ...at(0, 10)};
        const to = {ident: 'T', ...at(0, -10)};
        for (const [turn, side] of [['R', 1], ['L', -1]] as const) {
          const g = routeGeometry([{path: 'IF', fix: from}, {path: 'AF', fix: to, navaid, rhoNm: 10, turn}], o);
          const points = g.pieces[0]!.points;
          expect(points.length).toBeGreaterThan(8);
          for (const p of points) expect(Math.abs(nm(navaid, p) - 10)).toBeLessThan(0.05);
          // A right turn from the north goes round through the east.
          expect(Math.sign(xy(points[Math.floor(points.length / 2)]!).x)).toBe(side);
        }
        const straight = routeGeometry([{path: 'IF', fix: from}, {path: 'AF', fix: to, rhoNm: 10}], o);
        expect(straight.pieces[0]!.points).toHaveLength(2);
      });

      it('CI then AF: the course is flown out to the arc, and the arc starts where it meets it, not at the start fix\'s bearing', () => {
        const navaid = at(0, 0);
        // 3 NM north of the navaid, flying 090: the 10 NM arc is met at x = sqrt(91), y = 3, about 072 from the navaid.
        const from = {ident: 'S', ...at(0, 3)};
        const to = {ident: 'T', ...at(0, -10)};
        for (const path of ['CI', 'VI'] as const) {
          const g = routeGeometry([{path: 'IF', fix: from}, {path, course: 90}, {path: 'AF', fix: to, navaid, rhoNm: 10, turn: 'R'}], o);
          expect(g.pieces).toHaveLength(1);
          const points = g.pieces[0]!.points;
          expect(points[0]).toEqual(from);
          expect(xy(points[1]!).x).toBeCloseTo(Math.sqrt(91), 1);
          expect(xy(points[1]!).y).toBeCloseTo(3, 2);
          // Every point after the intercept is on the arc, and none lies back toward the start fix's bearing (north).
          for (const p of points.slice(1)) expect(Math.abs(nm(navaid, p) - 10)).toBeLessThan(0.05);
          const bearings = points.slice(1).map((p) => (Math.atan2(xy(p).x, xy(p).y) * 180) / Math.PI);
          expect(Math.min(...bearings.map((b) => (b + 360) % 360))).toBeGreaterThan(70);
          expect(points.at(-1)).toEqual(to);
        }
      });

      it('CI then AF from the navaid itself: out along the course to the arc, then round it', () => {
        const navaid = at(0, 0);
        const from = {ident: 'V', ...navaid};
        const to = {ident: 'T', ...at(0, -10)};
        const g = routeGeometry([{path: 'IF', fix: from}, {path: 'CI', course: 0}, {path: 'AF', fix: to, navaid, rhoNm: 10, turn: 'R'}], o);
        const points = g.pieces[0]!.points;
        expect(xy(points[1]!).x).toBeCloseTo(0, 2);
        expect(xy(points[1]!).y).toBeCloseTo(10, 2);
        for (const p of points.slice(1)) expect(Math.abs(nm(navaid, p) - 10)).toBeLessThan(0.05);
        // A right turn from the north goes round through the east to the south.
        expect(points.slice(1).some((p) => xy(p).x > 6 && xy(p).y > 6)).toBe(true);
        expect(points.at(-1)).toEqual(to);
      });

      it('VD to a DME distance then AF: the dashed heading ends on the arc and the arc is drawn from there', () => {
        const navaid = at(0, 0);
        const from = {ident: 'S', ...at(0, 3)};
        const to = {ident: 'T', ...at(0, -10)};
        const g = routeGeometry([{path: 'IF', fix: from}, {path: 'VD', course: 90, navaid, rhoNm: 10}, {path: 'AF', fix: to, navaid, rhoNm: 10, turn: 'R'}], o);
        expect(g.pieces.map((p) => p.dashed)).toEqual([true, false]);
        const end = g.pieces[0]!.points.at(-1)!;
        expect(g.pieces[1]!.points[0]).toEqual(end);
        for (const p of g.pieces[1]!.points) expect(Math.abs(nm(navaid, p) - 10)).toBeLessThan(0.05);
        expect(g.pieces[1]!.points.at(-1)).toEqual(to);
      });

      it('RF: an arc about the centre at its radius, the way the turn says, the long way round if need be', () => {
        const centre = at(0, 0);
        const from = {ident: 'S', ...at(0, 5)};
        const to = {ident: 'T', ...at(5, 0)};
        // North to east: a right turn is the short way (through the north-east), a left turn the long way (through the west and south).
        const right = routeGeometry([{path: 'IF', fix: from}, {path: 'RF', fix: to, centre, arcRadiusNm: 5, turn: 'R'}], o).pieces[0]!.points;
        const left = routeGeometry([{path: 'IF', fix: from}, {path: 'RF', fix: to, centre, arcRadiusNm: 5, turn: 'L'}], o).pieces[0]!.points;
        for (const p of [...right, ...left]) expect(Math.abs(nm(centre, p) - 5)).toBeLessThan(0.05);
        expect(right.every((p) => xy(p).x >= -1e-6 && xy(p).y >= -1e-6)).toBe(true);
        expect(left.some((p) => xy(p).x < -4)).toBe(true);
        expect(left.some((p) => xy(p).y < -4)).toBe(true);
        expect(left.length).toBeGreaterThan(right.length);
        expect(left.at(-1)).toEqual(to);
      });

      it('HA, HF and HM: a racetrack at the fix, with the leg\'s turn and length (distance, else minutes at 200 kt, else 4 NM)', () => {
        for (const path of ['HA', 'HF', 'HM'] as const) {
          const g = routeGeometry([...start, {path, fix: origin, course: 90, turn: 'L', distanceNm: 6}], o);
          expect(g.holds).toEqual([{lat: origin.lat, lon: origin.lon, inboundTrue: 90, turn: 'L', legNm: 6}]);
        }
        expect(routeGeometry([...start, {path: 'HM', fix: origin, course: 90, holdMinutes: 1.5}], o).holds[0]).toMatchObject({turn: 'R', legNm: 5});
        expect(routeGeometry([...start, {path: 'HM', fix: origin, course: 90}], o).holds[0]).toMatchObject({turn: 'R', legNm: 4});
      });

      it('PI: out on the course, a 45 degree turn away and back to the fix, on the turn\'s side', () => {
        for (const [turn, side] of [['R', -1], ['L', 1]] as const) {
          // Course 090: right is south (y < 0).
          const g = routeGeometry([...start, {path: 'PI', fix: origin, course: 90, turn, distanceNm: 4}], o);
          const points = g.pieces[0]!.points;
          expect(points[0]).toEqual(origin);
          expect(points.at(-1)).toEqual(origin);
          expect(xy(points[1]!).x).toBeCloseTo(4, 2);
          expect(points.slice(1).some((p) => Math.sign(xy(p).y) === side && Math.abs(xy(p).y) > 1)).toBe(true);
          expect(points.every((p) => Math.sign(xy(p).y) !== -side || Math.abs(xy(p).y) < 1e-6)).toBe(true);
        }
      });

      it('Jeppesen-shaped legs draw as before: VD with only a course is a solid 3 NM stub the route continues from; VR with a fix goes to it; RF keeps its interpolated radius', () => {
        const next = {ident: 'N', ...at(0, 10)};
        const g = routeGeometry([...start, {path: 'VD', course: 90}, {path: 'TF', fix: next}], o);
        expect(g.pieces.map((p) => p.dashed)).toEqual([false]);
        expect(nm(origin, g.pieces[0]!.points[1]!)).toBeCloseTo(3, 3);
        expect(g.pieces[0]!.points.at(-1)).toEqual(next);
        const fix = {ident: 'F', ...at(4, 4)};
        const vr = routeGeometry([...start, {path: 'VR', fix, course: 90}], o);
        expect(vr.pieces.map((p) => [p.dashed, p.points.length])).toEqual([[false, 2]]);
        expect(vr.pieces[0]!.points[1]).toEqual(fix);
        // Ends 4 and 8 NM from the centre: the radius grows steadily along the arc.
        const centre = at(0, 0);
        const rf = routeGeometry([{path: 'IF', fix: {ident: 'S', ...at(0, 4)}}, {path: 'RF', fix: {ident: 'T', ...at(8, 0)}, centre}], o).pieces[0]!.points;
        const mid = rf[Math.floor(rf.length / 2) - 1]!;
        expect(nm(centre, mid)).toBeGreaterThan(5);
        expect(nm(centre, mid)).toBeLessThan(7);
      });

      it('a VM with no course keeps the line drawn so far', () => {
        const [a, b] = [{ident: 'A', ...at(0, 0)}, {ident: 'B', ...at(0, 5)}];
        const g = routeGeometry([{path: 'IF', fix: a}, {path: 'TF', fix: b}, {path: 'VM'}], o);
        expect(g.pieces.map((p) => p.points.length)).toEqual([2]);
      });

      it('missed approach legs go into their own pieces, marked, starting where the approach ended', () => {
        const [a, b, c] = [{ident: 'A', ...at(0, 0)}, {ident: 'B', ...at(0, 5)}, {ident: 'C', ...at(5, 10)}];
        const g = routeGeometry([{path: 'IF', fix: a}, {path: 'TF', fix: b}, {path: 'DF', fix: c, missed: true}, {path: 'VM', course: 0, missed: true}], o);
        expect(g.pieces.map((p) => [p.missed, p.dashed])).toEqual([[false, false], [true, false], [true, true]]);
        expect(g.pieces[1]!.points[0]).toEqual(b);
        expect(g.pieces[1]!.points.at(-1)).toEqual(c);
      });

      it('a hold in the missed approach is marked missed; one before it is not', () => {
        const [a, b, c] = [{ident: 'A', ...at(0, 0)}, {ident: 'B', ...at(0, 5)}, {ident: 'C', ...at(5, 10)}];
        const g = routeGeometry([{path: 'IF', fix: a}, {path: 'HF', fix: a, course: 0}, {path: 'TF', fix: b}, {path: 'DF', fix: c, missed: true}, {path: 'HM', fix: c, course: 90, missed: true}], o);
        expect(g.holds.map((h) => h.missed ?? false)).toEqual([false, true]);
      });
    });
  });
});
