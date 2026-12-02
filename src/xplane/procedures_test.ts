import {describe, expect, it} from 'vitest';
import {parseCifp} from 'kyouyuu/xplane/cifp';
import {cifpProcedures} from './procedures.ts';

// Synthetic CIFP lines, in the layout parseCifp reads, round a made-up KTST. Nothing here is real data.
interface L {
  seq: number;
  type: string;
  proc: string;
  route?: string;
  fix?: string;
  region?: string;
  desc?: string;
  turn?: string;
  path: string;
  navaid?: string;
  arcRadius?: string;
  theta?: string;
  rho?: string;
  course?: string;
  distance?: string;
  altDesc?: string;
  alt1?: string;
  alt2?: string;
  speed?: string;
  vertical?: string;
  centre?: string;
  kind?: 'SID' | 'STAR' | 'APPCH';
}

function line(l: L): string {
  const f = Array<string>(39).fill('');
  f[0] = String(l.seq).padStart(3, '0');
  f[1] = l.type;
  f[2] = l.proc;
  f[3] = l.route ?? '';
  f[4] = l.fix ?? '';
  f[5] = l.region ?? 'K2';
  f[8] = l.desc ?? ' E  ';
  f[9] = l.turn ?? '';
  f[11] = l.path;
  f[13] = l.navaid ?? '';
  f[14] = l.navaid ? 'K2' : '';
  f[17] = l.arcRadius ?? '';
  f[18] = l.theta ?? '';
  f[19] = l.rho ?? '';
  f[20] = l.course ?? '';
  f[21] = l.distance ?? '';
  f[22] = l.altDesc ?? '';
  f[23] = l.alt1 ?? '';
  f[24] = l.alt2 ?? '';
  f[27] = l.speed ?? '';
  f[28] = l.vertical ?? '';
  f[30] = l.centre ?? '';
  f[31] = l.centre ? 'K2' : '';
  return `${l.kind ?? 'APPCH'}:${f.join(',')};`;
}

const runway = (ident: string, lat: string, lon: string, elevation: string) => `RWY:RW${ident},,,${elevation};${lat},${lon};`;

// KTST's runway 28L threshold at 37.40N 122.20W; made-up fixes to the east of it.
const RUNWAYS = [runway('28L', 'N37240000', 'W122120000', '0012'), runway('28R', 'N37180000', 'W122120000', '0013')].join('\n');

const text = (...rows: string[]) => ['I', '1200 Version - test', '', RUNWAYS, ...rows].join('\n');

const terminal = new Map([
  ['AAAAA:K2', {lat: 37.4, lon: -122.0}],
  ['BBBBB:K2', {lat: 37.4, lon: -122.05}],
  ['CCCCC:K2', {lat: 37.4, lon: -122.1}],
]);
const points = new Map([
  ['DDDDD:K2', {lat: 37.5, lon: -122.0}],
  ['AAAAA:K2', {lat: 10, lon: 10}],
]);
const ctx: {terminal: typeof terminal; points: typeof points; declinationAt: (p: {lat: number; lon: number}) => number; elevationFt: number} = {terminal, points, declinationAt: () => 0, elevationFt: 12};
const run = (cifp: string, over: Partial<typeof ctx> = {}) => cifpProcedures(parseCifp(cifp), {...ctx, ...over});

describe('cifpProcedures: kinds', () => {
  const cifp = text(
    line({kind: 'SID', seq: 10, type: '1', proc: 'ALPHA1', route: 'RW28L', path: 'CA', course: '2800', altDesc: '+', alt1: '01000'}),
    line({kind: 'SID', seq: 20, type: '1', proc: 'ALPHA1', route: 'RW28L', fix: 'AAAAA', path: 'TF', desc: ' E  ', altDesc: '+', alt1: '03000', speed: '210'}),
    line({kind: 'STAR', seq: 10, type: '1', proc: 'BRAVO2', route: 'DDDDD', fix: 'DDDDD', path: 'IF'}),
    line({kind: 'STAR', seq: 20, type: '1', proc: 'BRAVO2', route: 'DDDDD', fix: 'AAAAA', path: 'TF'}),
    line({seq: 10, type: 'I', proc: 'I28L', fix: 'AAAAA', desc: ' EEA', path: 'IF'}),
    line({seq: 20, type: 'I', proc: 'I28L', fix: 'BBBBB', desc: ' EEF', path: 'TF', altDesc: 'G', alt1: '02600', alt2: '02700', vertical: '-300'}),
    line({seq: 30, type: 'I', proc: 'I28L', fix: 'RW28L', desc: ' EE ', path: 'TF'}),
  );

  it('gives a SID, a STAR and an approach, with their kinds and approach details', () => {
    const list = run(cifp);
    expect(list.map((p) => [p.kind, p.name, p.source])).toEqual([['SID', 'ALPHA1', 'cifp'], ['STAR', 'BRAVO2', 'cifp'], ['APPROACH', 'I28L', 'cifp']]);
    expect(list[2]).toMatchObject({approachType: 'ILS', runway: '28L'});
    expect(list[0]!.routes.map((r) => [r.part, r.runwayTransition, r.transition])).toEqual([['route', 'RW28L', '']]);
    expect(list[1]!.routes.map((r) => [r.part, r.transition, r.runwayTransition])).toEqual([['route', 'DDDDD', '']]);
  });

  it('carries fix data: role, altitude, speed, glide slope, fly-over', () => {
    const [sid, , approach] = run(cifp);
    expect(sid!.routes[0]!.points).toEqual([{ident: 'AAAAA', lat: 37.4, lon: -122.0, role: null, alt: {kind: 'at-or-above', ft: 3000}, speedKt: 210, flyOver: false}]);
    const final = approach!.routes.find((r) => r.part === 'final')!;
    expect(final.points.map((p) => [p.ident, p.role])).toEqual([['AAAAA', 'IAF'], ['BBBBB', 'FAF'], ['RW28L', null]]);
    expect(final.points[1]).toMatchObject({alt: {kind: 'at', ft: 2600}, glideSlopeFt: 2700});
  });

  it('a SID starts at its runway and draws from there', () => {
    const [sid] = run(cifp);
    // The CA leg climbs from the 28L threshold, then the line goes on to AAAAA.
    const pts = sid!.routes[0]!.pieces.flatMap((p) => p.points);
    expect(pts[0]).toMatchObject({lat: 37.4, lon: -122.2});
    expect(pts.at(-1)).toMatchObject({lat: 37.4, lon: -122.0});
  });
});

describe('cifpProcedures: placement', () => {
  const star = (fix: string) =>
    text(line({kind: 'STAR', seq: 10, type: '2', proc: 'PLACE1', fix, path: 'IF'}), line({kind: 'STAR', seq: 20, type: '2', proc: 'PLACE1', fix: 'RW28L', path: 'TF'}));
  const first = (cifp: string, over?: Partial<typeof ctx>) => run(cifp, over)[0]!.routes[0]!.points;

  it('tries the runway, then the airport terminal fixes, then the point index', () => {
    expect(first(star('RW28R'))[0]).toMatchObject({ident: 'RW28R', lat: expect.closeTo(37.3, 6), lon: expect.closeTo(-122.2, 6)});
    // AAAAA is in both maps: the terminal one wins.
    expect(first(star('AAAAA'))[0]).toMatchObject({lat: 37.4, lon: -122.0});
    expect(first(star('DDDDD'))[0]).toMatchObject({lat: 37.5, lon: -122.0});
  });

  it('a fix found nowhere ends the line there, with gap', () => {
    const cifp = text(
      line({kind: 'STAR', seq: 10, type: '2', proc: 'GAPPY1', fix: 'AAAAA', path: 'IF'}),
      line({kind: 'STAR', seq: 20, type: '2', proc: 'GAPPY1', fix: 'NOWHR', path: 'TF'}),
      line({kind: 'STAR', seq: 30, type: '2', proc: 'GAPPY1', fix: 'BBBBB', path: 'TF'}),
    );
    const route = run(cifp)[0]!.routes[0]!;
    expect(route.gap).toBe(true);
    expect(route.points.map((p) => p.ident)).toEqual(['AAAAA']);
    expect(route.pieces).toEqual([]);
  });

  it('a vector leg that names a fix found nowhere (an airport, say) is still drawn, without gap', () => {
    const cifp = text(
      line({kind: 'STAR', seq: 10, type: '2', proc: 'VECT1', fix: 'AAAAA', path: 'IF'}),
      line({kind: 'STAR', seq: 20, type: '2', proc: 'VECT1', fix: 'KTST', path: 'VM', course: '2800'}),
    );
    const route = run(cifp)[0]!.routes[0]!;
    expect(route.gap).toBeUndefined();
    expect(route.points.map((p) => p.ident)).toEqual(['AAAAA']);
  });

  it('a route placed whole has no gap', () => {
    expect(run(star('AAAAA'))[0]!.routes[0]!.gap).toBeUndefined();
  });
});

describe('cifpProcedures: courses', () => {
  const sid = (course: string) => text(line({kind: 'SID', seq: 10, type: '2', proc: 'CRS1', route: 'RW28L', path: 'CA', course, altDesc: '+', alt1: '01000'}));
  const bearing = (cifp: string, declinationAt: (p: {lat: number; lon: number}) => number) => {
    const pts = run(cifp, {declinationAt})[0]!.routes[0]!.pieces.flatMap((p) => p.points);
    const [a, b] = [pts[0]!, pts.at(-1)!];
    return ((Math.atan2((b.lon - a.lon) * Math.cos((a.lat * Math.PI) / 180), b.lat - a.lat) * 180) / Math.PI + 360) % 360;
  };

  it('turns a magnetic course true with the declination', () => {
    expect(bearing(sid('0900'), () => 10)).toBeCloseTo(100, 0);
  });

  it('leaves a true course as written', () => {
    expect(bearing(sid('090T'), () => 10)).toBeCloseTo(90, 0);
  });

  it('asks the declination at the leg fix, or at the airport when the leg has none', () => {
    const asked: {lat: number; lon: number}[] = [];
    run(
      text(
        line({kind: 'SID', seq: 10, type: '2', proc: 'DEC1', route: 'RW28L', path: 'CA', course: '2800', altDesc: '+', alt1: '01000'}),
        line({kind: 'SID', seq: 20, type: '2', proc: 'DEC1', route: 'RW28L', fix: 'AAAAA', path: 'TF'}),
      ),
      {declinationAt: (p) => (asked.push(p), 0)},
    );
    // The CA leg has no fix: the airport, the middle of its runways.
    expect(asked[0]!.lat).toBeCloseTo(37.35, 6);
    expect(asked[0]!.lon).toBeCloseTo(-122.2, 6);
    expect(asked).toContainEqual({lat: 37.4, lon: -122.0});
  });

  it("turns a radial (CR) true with the declination at its navaid, not at the leg's fix or the airport", () => {
    // From the runway (37.4N 122.2W) on 090 to the 180 radial of DDDDD (37.5N 122.0W). 20 degrees east at the navaid makes
    // it the 200 radial, crossed some 2.2 NM west of the navaid; with the airport's 0 it would be crossed at the navaid's longitude.
    const navaid = {lat: 37.5, lon: -122.0};
    const declinationAt = (p: {lat: number; lon: number}) => (p.lat === navaid.lat && p.lon === navaid.lon ? 20 : 0);
    const cifp = text(line({kind: 'SID', seq: 10, type: '2', proc: 'RAD1', route: 'RW28L', path: 'CR', course: '0900', navaid: 'DDDDD', theta: '1800'}));
    const end = run(cifp, {declinationAt})[0]!.routes[0]!.pieces[0]!.points.at(-1)!;
    const westNm = (navaid.lon - end.lon) * 60 * Math.cos((37.4 * Math.PI) / 180);
    expect(westNm).toBeCloseTo(6 * Math.tan((20 * Math.PI) / 180), 1);
  });
});

describe('cifpProcedures: approach parts', () => {
  const cifp = text(
    // Transition CCCCC, then the final from AAAAA to the runway and a missed approach with a hold.
    line({seq: 10, type: 'A', proc: 'R28LY', route: 'DDDDD', fix: 'DDDDD', desc: ' EEA', path: 'IF'}),
    line({seq: 20, type: 'A', proc: 'R28LY', route: 'DDDDD', fix: 'AAAAA', desc: ' EEB', path: 'TF'}),
    line({seq: 10, type: 'R', proc: 'R28LY', fix: 'AAAAA', desc: ' EEB', path: 'IF'}),
    line({seq: 20, type: 'R', proc: 'R28LY', fix: 'BBBBB', desc: ' EEF', path: 'TF'}),
    line({seq: 30, type: 'R', proc: 'R28LY', fix: 'RW28L', desc: ' E M', path: 'TF'}),
    line({seq: 40, type: 'R', proc: 'R28LY', fix: 'AAAAA', desc: ' EM ', path: 'TF'}),
    line({seq: 50, type: 'R', proc: 'R28LY', fix: 'AAAAA', desc: ' EM ', path: 'HM', turn: 'R', course: '2800', distance: 'T010'}),
    line({seq: 10, type: 'I', proc: 'I28R', fix: 'BBBBB', desc: ' EEF', path: 'IF'}),
    line({seq: 20, type: 'I', proc: 'I28R', fix: 'RW28R', desc: ' E M', path: 'TF'}),
    line({seq: 30, type: 'I', proc: 'I28R', desc: ' EM ', path: 'CA', course: '2800', altDesc: '+', alt1: '02000'}),
  );
  const approaches = run(cifp);

  it('splits the transitions (route type A), the final and the missed part', () => {
    const rnav = approaches.find((p) => p.name === 'R28LY')!;
    expect(rnav).toMatchObject({kind: 'APPROACH', approachType: 'RNAV', runway: '28L', variant: 'Y'});
    expect(rnav.routes.map((r) => [r.part, r.transition])).toEqual([['transition', 'DDDDD'], ['final', ''], ['missed', '']]);
    expect(rnav.routes[1]!.pieces.every((p) => !p.missed)).toBe(true);
    expect(rnav.routes[2]!.pieces.every((p) => p.missed)).toBe(true);
    // The runway fix is the MAP and stays in the final; the missed part starts after it and carries the hold.
    expect(rnav.routes[1]!.points.map((p) => p.ident)).toEqual(['AAAAA', 'BBBBB', 'RW28L']);
    expect(rnav.routes[2]!.points.map((p) => p.ident)).toEqual(['AAAAA']);
    expect(rnav.routes[2]!.holds).toHaveLength(1);
    expect(rnav.routes[1]!.holds).toEqual([]);
  });

  it('the final ends at the runway, at 0 NM, and the missed part (drawn dashed and lighter) starts there', () => {
    const [, final, missed] = approaches.find((p) => p.name === 'R28LY')!.routes;
    expect(final!.points.at(-1)).toMatchObject({ident: 'RW28L', role: 'MAP', toThresholdNm: 0});
    expect(final!.pieces.at(-1)!.points.at(-1)).toMatchObject({lat: 37.4, lon: -122.2});
    expect(final!.pieces.at(-1)!.missed).toBe(false);
    expect(missed!.pieces[0]).toMatchObject({missed: true});
    expect(missed!.pieces[0]!.points[0]).toMatchObject({lat: 37.4, lon: -122.2});
  });

  it('keeps a runway leg a file flags missed in the final all the same', () => {
    const [proc] = run(text(line({seq: 10, type: 'I', proc: 'I28L', fix: 'BBBBB', desc: ' EEF', path: 'IF'}), line({seq: 20, type: 'I', proc: 'I28L', fix: 'RW28L', desc: ' EMM', path: 'TF'}), line({seq: 30, type: 'I', proc: 'I28L', fix: 'AAAAA', desc: ' EM ', path: 'TF'})));
    const [final, missed] = proc!.routes;
    expect(final!.points.at(-1)).toMatchObject({ident: 'RW28L', toThresholdNm: 0});
    expect(missed!.points.map((p) => p.ident)).toEqual(['AAAAA']);
  });

  it('a leg out of the runway fix (a climb, FA) flagged missed starts the missed part; the final ends at the runway', () => {
    const [proc] = run(text(line({seq: 10, type: 'I', proc: 'I28L', fix: 'BBBBB', desc: ' EEF', path: 'IF'}), line({seq: 20, type: 'I', proc: 'I28L', fix: 'RW28L', desc: ' EEM', path: 'CF', course: '2800'}), line({seq: 30, type: 'I', proc: 'I28L', fix: 'RW28L', desc: ' EM ', path: 'FA', course: '2800', altDesc: '+', alt1: '01000'})));
    const [final, missed] = proc!.routes;
    expect(final!.points.at(-1)).toMatchObject({ident: 'RW28L', toThresholdNm: 0});
    expect(missed!.part).toBe('missed');
    expect(final!.pieces.every((p) => !p.missed)).toBe(true);
  });

  it('a missed approach point that is not the runway keeps the old split, with the hop counted', () => {
    const [proc] = run(text(line({seq: 10, type: 'I', proc: 'I28L', fix: 'AAAAA', desc: ' EEB', path: 'IF'}), line({seq: 20, type: 'I', proc: 'I28L', fix: 'BBBBB', desc: ' EM ', path: 'TF'})));
    const [final, missed] = proc!.routes;
    expect(final!.points.map((p) => p.ident)).toEqual(['AAAAA']);
    expect(final!.points[0]!.toThresholdNm).toBeCloseTo(0.2 * 60 * Math.cos((37.4 * Math.PI) / 180), 1);
    expect(missed!.points.map((p) => p.ident)).toEqual(['BBBBB']);
  });

  it('reads the runway of a dashed name (R28L-Z) all the same, with its threshold and variant', () => {
    const [proc] = run(text(line({seq: 10, type: 'R', proc: 'R28L-Z', fix: 'AAAAA', desc: ' EEB', path: 'IF'}), line({seq: 20, type: 'R', proc: 'R28L-Z', fix: 'RW28L', desc: ' E M', path: 'TF'})));
    expect(proc).toMatchObject({runway: '28L', variant: 'Z', final: {threshold: {lat: expect.closeTo(37.4, 6)}}});
    expect(proc!.routes[0]!.points.at(-1)).toMatchObject({ident: 'RW28L', toThresholdNm: 0});
  });

  it('an approach with no missed part has none, and an ILS has its type', () => {
    const ils = approaches.find((p) => p.name === 'I28R')!;
    expect(ils.approachType).toBe('ILS');
    expect(ils.routes.map((r) => r.part)).toEqual(['final', 'missed']);
  });

  it('carries the runway threshold and the glide path angle', () => {
    expect(approaches.find((p) => p.name === 'R28LY')!.final).toEqual({threshold: {lat: 37.4, lon: -122.2, elevationFt: 12}});
    const withAngle = run(text(line({seq: 10, type: 'I', proc: 'I28L', fix: 'BBBBB', desc: ' EEF', path: 'IF'}), line({seq: 20, type: 'I', proc: 'I28L', fix: 'CCCCC', desc: ' EE ', path: 'TF', vertical: '-300'})));
    expect(withAngle[0]!.final).toEqual({verticalAngleDeg: 3, threshold: {lat: 37.4, lon: -122.2, elevationFt: 12}});
  });

  it('a circling-only approach has no runway and no distances', () => {
    const [circle] = run(text(line({seq: 10, type: 'D', proc: 'VOR-A', fix: 'BBBBB', desc: ' EEF', path: 'IF'}), line({seq: 20, type: 'D', proc: 'VOR-A', fix: 'CCCCC', desc: ' EE ', path: 'TF'})));
    expect(circle).toMatchObject({approachType: 'other'});
    expect(circle!.final).toBeUndefined();
    expect(circle!.routes[0]!.points.every((p) => p.toThresholdNm === undefined)).toBe(true);
  });
});

describe('cifpProcedures: toThresholdNm', () => {
  const cifp = text(
    line({seq: 10, type: 'A', proc: 'I28L', route: 'DDDDD', fix: 'DDDDD', desc: ' EEA', path: 'IF'}),
    line({seq: 20, type: 'A', proc: 'I28L', route: 'DDDDD', fix: 'AAAAA', desc: ' EEB', path: 'TF'}),
    line({seq: 10, type: 'I', proc: 'I28L', fix: 'AAAAA', desc: ' EEB', path: 'IF'}),
    line({seq: 20, type: 'I', proc: 'I28L', fix: 'BBBBB', desc: ' EEF', path: 'TF'}),
    line({seq: 30, type: 'I', proc: 'I28L', fix: 'CCCCC', desc: ' EE ', path: 'TF'}),
    line({seq: 40, type: 'I', proc: 'I28L', fix: 'RW28L', desc: ' EE ', path: 'TF'}),
  );
  const [ils] = run(cifp);
  const nm = (part: string) => ils!.routes.find((r) => r.part === part)!.points.map((p) => p.toThresholdNm);

  it('decreases along the final to 0 at the runway', () => {
    // BBBBB, CCCCC and the runway: 0.05 deg of longitude is about 2.4 NM at this latitude, and so on.
    const final = nm('final');
    expect(final).toHaveLength(4);
    for (let i = 1; i < final.length; i++) expect(final[i]!).toBeLessThan(final[i - 1]!);
    expect(final[0]!).toBeCloseTo(0.2 * 60 * Math.cos((37.4 * Math.PI) / 180), 1);
    expect(final.at(-1)).toBe(0);
  });

  it('a transition adds the final to its own length, and the missed part has none', () => {
    const [iaf, joint] = nm('transition');
    expect(joint).toBeCloseTo(nm('final')[0]!, 5);
    expect(iaf!).toBeGreaterThan(joint!);
  });

  it('is left out of the missed approach, and of everything when a leg could not be placed', () => {
    expect(ils!.routes.some((r) => r.part === 'missed')).toBe(false);
    const gappy = run(text(line({seq: 10, type: 'I', proc: 'I28L', fix: 'AAAAA', desc: ' EEB', path: 'IF'}), line({seq: 20, type: 'I', proc: 'I28L', fix: 'NOWHR', desc: ' EE ', path: 'TF'}))) [0]!;
    expect(gappy.routes[0]!.gap).toBe(true);
    expect(gappy.routes[0]!.points.every((p) => p.toThresholdNm === undefined)).toBe(true);
  });
});
