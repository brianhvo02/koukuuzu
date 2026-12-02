// SIDs and STARs (SIDPathTerm.J3N table 24, STARPathTerm.J3N table 25; 120-byte records,
// keyed and sorted by airport ident). Each record is one leg; a procedure's legs come in order,
// route by route.
//
//   u32 number, u32 table, -1, 0, the airport ident (8 bytes), u32 key and table of the
//   airport, of the runway (-1 when the route serves several), of the leg's fix (-1 for heading
//   and vector legs; tables 0 VHFNavaid, 1–2 NDB, 3–4 waypoint, 5 airport, 6 runway) and of a
//   recommended navaid, …, u8 path terminator at 80, u32 course ×10 at 86, then the transition
//   (6 bytes), the procedure (7) and the runway or common transition (6), NUL-terminated.
//
// The path terminators are ARINC 424's, by number (worked out from which fields each fills and
// where each comes in a route): 1 AF, 3 FA, 5 IF, 7 TF, 8 CA, 9 CD, 10 CI, 11 CR, 12 and 17 CF,
// 13 DF, 14–16 holds, 18 RF, 19 VA, 20 VD, 21 VI, 22 VM or FM, 23 VR.

import {text, type J3nTable} from './j3n.ts';

interface FixRef {
  key: number;
  table: number;
}

interface Leg {
  airport: string;
  /** The runway's key in the Runway table, when the leg is for one runway. */
  runway?: number;
  fix?: FixRef;
  /** The path terminator (see PATH_TERMS below). */
  code: number;
  /** The course flown, degrees magnetic, for legs that give one. */
  course?: number;
  /** The altitude the leg climbs to or is flown at, feet, when given. */
  altitudeFt?: number;
  /** A recommended navaid (the DME an arc is flown about), and an RF leg's centre. */
  navaid?: FixRef;
  centre?: FixRef;
  transition: string;
  name: string;
  runwayTransition: string;
}

export function decodeLeg(r: Uint8Array): Leg {
  const v = new DataView(r.buffer, r.byteOffset, r.byteLength);
  const ref = (at: number) => {
    const key = v.getInt32(at, true);
    const table = v.getInt32(at + 4, true);
    return key < 0 || table < 0 ? undefined : {key, table};
  };
  const course = v.getUint32(86, true);
  return {
    airport: text(r, 16, 8),
    runway: ref(32)?.key,
    fix: ref(40),
    code: r[80]!,
    altitudeFt: (() => {
      const ft = v.getUint32(68, true);
      return ft === 0 || ft >= 8388607 ? undefined : ft;
    })(),
    navaid: ref(48),
    centre: ref(56),
    course: course > 0 && course <= 3600 ? course / 10 : undefined,
    transition: text(r, 90, 6),
    name: text(r, 96, 7),
    runwayTransition: text(r, 103, 6),
  };
}

interface Route {
  transition: string;
  runwayTransition: string;
  legs: Leg[];
}

interface Procedure {
  name: string;
  routes: Route[];
}

/** Legs by procedure, in the order the procedures first come, then by route. */
export function groupProcedures(legs: readonly Leg[]): Procedure[] {
  const procedures = new Map<string, Map<string, Route>>();
  for (const l of legs) {
    let routes = procedures.get(l.name);
    if (!routes) procedures.set(l.name, (routes = new Map()));
    const key = `${l.transition}\0${l.runwayTransition}`;
    let route = routes.get(key);
    if (!route) routes.set(key, (route = {transition: l.transition, runwayTransition: l.runwayTransition, legs: []}));
    route.legs.push(l);
  }
  return [...procedures].map(([name, routes]) => ({name, routes: [...routes.values()]}));
}

/** An airport's legs, in order: the first by binary search on the ident at 16, then the rest read on until another airport's. */
export async function legsFor(table: J3nTable, file: Blob, icao: string): Promise<Leg[]> {
  const size = table.recordSize;
  const at = (i: number) => table.recordsOffset + i * size;
  const identAt = async (i: number) => text(new Uint8Array(await file.slice(at(i) + 16, at(i) + 24).arrayBuffer()), 0, 8);
  let [lo, hi] = [0, table.count];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((await identAt(mid)) < icao) lo = mid + 1;
    else hi = mid;
  }
  const out: Leg[] = [];
  for (let start = lo; start < table.count; start += CHUNK) {
    const end = Math.min(table.count, start + CHUNK);
    const bytes = new Uint8Array(await file.slice(at(start), at(end)).arrayBuffer());
    for (let i = 0; i < end - start; i++) {
      const leg = decodeLeg(bytes.subarray(i * size, (i + 1) * size));
      if (leg.airport !== icao) return out;
      out.push(leg);
    }
  }
  return out;
}

/** Legs read at a time while following an airport's. */
const CHUNK = 256;

interface Point {
  lat: number;
  lon: number;
}

/** ARINC 424 path terminators. */
export const PATH_TERMINATORS = ['IF', 'TF', 'CF', 'DF', 'FA', 'FC', 'FD', 'FM', 'CA', 'CD', 'CI', 'CR', 'AF', 'RF', 'VA', 'VD', 'VI', 'VM', 'VR', 'HA', 'HF', 'HM', 'PI'] as const;
export type PathTerm = (typeof PATH_TERMINATORS)[number];

/** A leg with its fixes found: what routeGeometry needs. */
export interface PlacedLeg {
  path: PathTerm;
  fix?: Point & {ident: string};
  navaid?: Point;
  centre?: Point;
  /** Degrees; magnetic unless courseTrue. */
  course?: number;
  courseTrue?: boolean;
  altitudeFt?: number;
  turn?: 'L' | 'R';
  distanceNm?: number;
  holdMinutes?: number;
  rhoNm?: number;
  thetaDeg?: number;
  arcRadiusNm?: number;
  missed?: boolean;
}

export interface RouteGeometry {
  /** Lines to draw: solid where the route is flown fix to fix, dashed for vectors. */
  pieces: {points: Point[]; dashed: boolean; missed: boolean}[];
  /** Holds; `missed` for one in the missed approach. */
  holds: {lat: number; lon: number; inboundTrue: number; turn: 'L' | 'R'; legNm: number; missed?: boolean}[];
}

/** Jeppesen's numeric path codes (see the table at the top of this file). */
const PATH_TERMS: Readonly<Record<number, PathTerm>> = {
  1: 'AF',
  3: 'FA',
  5: 'IF',
  7: 'TF',
  8: 'CA',
  9: 'CD',
  10: 'CI',
  11: 'CR',
  12: 'CF',
  13: 'DF',
  14: 'HA',
  15: 'HF',
  16: 'HM',
  17: 'CF',
  18: 'RF',
  19: 'VA',
  20: 'VD',
  21: 'VI',
  22: 'VM',
  23: 'VR',
};

/** Jeppesen's numeric path code as an ARINC terminator, or undefined when it is not one we know. */
export function pathTerm(code: number): PathTerm | undefined {
  return PATH_TERMS[code];
}

/** Climbs to an altitude are drawn at 300 ft a mile, between 1 and 10 NM. */
const FEET_PER_NM = 300;

const toward = (from: Point, trueCourse: number, nm: number): Point => {
  const t = (trueCourse * Math.PI) / 180;
  return {lat: from.lat + (nm * Math.cos(t)) / 60, lon: from.lon + (nm * Math.sin(t)) / (60 * Math.cos((from.lat * Math.PI) / 180))};
};

/**
 * Points along an arc about `centre` from `from` to `to`. Without `turn` it is the short way round;
 * with it, the way the turn goes (R clockwise on the map, L anticlockwise), the long way if need be.
 * The radius goes smoothly from one end's to the other's, or is `radiusNm` all the way.
 */
function arc(centre: Point, from: Point, to: Point, turn?: 'L' | 'R', radiusNm?: number): Point[] {
  const k = Math.cos((centre.lat * Math.PI) / 180);
  const polar = (p: Point) => {
    const [x, y] = [(p.lon - centre.lon) * k * 60, (p.lat - centre.lat) * 60];
    return [Math.atan2(y, x), Math.hypot(x, y)] as const;
  };
  const [a0, r0] = polar(from);
  const [a1, r1] = polar(to);
  let sweep = a1 - a0;
  while (sweep > Math.PI) sweep -= 2 * Math.PI;
  while (sweep <= -Math.PI) sweep += 2 * Math.PI;
  if (turn === 'L' && sweep < 0) sweep += 2 * Math.PI;
  else if (turn === 'R' && sweep > 0) sweep -= 2 * Math.PI;
  const steps = Math.max(8, Math.ceil(Math.abs(sweep) / (Math.PI / 36)));
  const out: Point[] = [];
  for (let i = 1; i < steps; i++) {
    const a = a0 + (sweep * i) / steps;
    const r = radiusNm ?? r0 + ((r1 - r0) * i) / steps;
    out.push({lat: centre.lat + (r * Math.sin(a)) / 60, lon: centre.lon + (r * Math.cos(a)) / (60 * k)});
  }
  return [...out, to];
}

/** Offsets in NM east and north of `origin`. */
const offset = (origin: Point, p: Point) => ({x: (p.lon - origin.lon) * 60 * Math.cos((origin.lat * Math.PI) / 180), y: (p.lat - origin.lat) * 60});

/** How far along `course` from `from` before the navaid is `rhoNm` away (the first time), or undefined. */
function alongToDistance(from: Point, course: number, navaid: Point, rhoNm: number): number | undefined {
  const {x, y} = offset(navaid, from);
  const t = (course * Math.PI) / 180;
  const b = x * Math.sin(t) + y * Math.cos(t);
  const disc = b * b - (x * x + y * y - rhoNm * rhoNm);
  if (disc < 0) return undefined;
  const [near, far] = [-b - Math.sqrt(disc), -b + Math.sqrt(disc)];
  return near > 1e-9 ? near : far > 1e-9 ? far : undefined;
}

/** How far along `course` from `from` to cross the radial `radial` (true) out from the navaid, or undefined. */
function alongToRadial(from: Point, course: number, navaid: Point, radial: number): number | undefined {
  const {x, y} = offset(navaid, from);
  const [c, r] = [(course * Math.PI) / 180, (radial * Math.PI) / 180];
  const [dx, dy, ex, ey] = [Math.sin(c), Math.cos(c), Math.sin(r), Math.cos(r)];
  // from + t d = navaid + s e, with t and s positive.
  const det = dx * -ey - dy * -ex;
  if (Math.abs(det) < 1e-9) return undefined;
  const [px, py] = [-x, -y];
  const t = (px * -ey - py * -ex) / det;
  const s = (dx * py - dy * px) / det;
  return t > 1e-9 && s > 1e-9 ? t : undefined;
}

/** Holds without a length or minutes are drawn 4 NM long; minutes are flown at 200 kt. */
const HOLD_KNOTS = 200;

/**
 * A route as lines: fix to fix, arcs about their centres, climbs to an altitude along their
 * heading or course, vectors dashed; intercepts join straight on to the next fix. Courses are
 * magnetic, made true with `variation` (east positive). Missed approach legs are drawn in pieces
 * of their own, marked `missed`.
 */
export function routeGeometry(legs: readonly PlacedLeg[], o: {start?: Point; variation: number; elevationFt: number}): RouteGeometry {
  const pieces: RouteGeometry['pieces'] = [];
  const holds: RouteGeometry['holds'] = [];
  let at: Point | undefined = o.start;
  let line: Point[] = at ? [at] : [];
  let missed = false;
  const flush = () => {
    if (line.length > 1) pieces.push({points: line, dashed: false, missed});
    line = at ? [at] : [];
  };
  const go = (...points: Point[]) => {
    for (const p of points) {
      const last = line.at(-1);
      if (!last || last.lat !== p.lat || last.lon !== p.lon) line.push(p);
      at = p;
    }
  };
  /**
   * A dashed stub from the last point, after which the route resumes at the next fix; or, when the
   * stub ends at a known point (`known`: a DME distance reached), from the stub's end.
   */
  const vector = (from: Point, course: number, nm: number, known = false) => {
    flush();
    const end = toward(from, course, nm);
    pieces.push({points: [from, end], dashed: true, missed});
    at = known ? end : undefined;
    line = known ? [end] : [];
  };
  for (const [i, leg] of legs.entries()) {
    if (!!leg.missed !== missed) {
      flush();
      missed = !!leg.missed;
    }
    const variation = leg.courseTrue ? 0 : o.variation;
    const course = leg.course === undefined ? undefined : leg.course + variation;
    const {path, fix, navaid} = leg;
    // A DME arc next: how far along a course from a point to where it meets the arc, so the arc starts there.
    const next = legs[i + 1];
    const toArc = (from: Point, c: number) => (next?.path === 'AF' && next.navaid && next.rhoNm !== undefined ? alongToDistance(from, c, next.navaid, next.rhoNm) : undefined);
    if (path === 'IF' && fix) {
      at = fix;
      flush();
    } else if (path === 'RF' && fix) {
      const centre = leg.centre;
      if (centre && at) go(...arc(centre, at, fix, leg.turn, leg.arcRadiusNm));
      else go(fix);
    } else if (path === 'AF' && fix) {
      if (navaid && at) go(...arc(navaid, at, fix, leg.turn, leg.rhoNm));
      else go(fix);
    } else if ((path === 'HA' || path === 'HF' || path === 'HM') && fix) {
      go(fix);
      const legNm = leg.distanceNm ?? (leg.holdMinutes === undefined ? 4 : (leg.holdMinutes * HOLD_KNOTS) / 60);
      holds.push({lat: fix.lat, lon: fix.lon, inboundTrue: course ?? 0, turn: leg.turn ?? 'R', legNm, ...(missed && {missed: true})});
    } else if (path === 'PI' && fix) {
      go(fix);
      if (course !== undefined) {
        // Out on the course, 45 degrees away to the turn's side, round and back to the fix.
        const side = leg.turn === 'L' ? -1 : 1;
        const out = toward(fix, course, leg.distanceNm ?? 4);
        const away = toward(out, course + side * 45, 2);
        go(out, away, toward(away, course + side * 135, 1), fix);
      }
    } else if (path === 'FA' && fix) {
      go(fix);
      if (course !== undefined) go(toward(fix, course, climb(leg.altitudeFt, o.elevationFt)));
    } else if (path === 'FC' && fix) {
      go(fix);
      if (course !== undefined) go(toward(fix, course, leg.distanceNm ?? 3));
    } else if (path === 'FD' && fix) {
      go(fix);
      if (course !== undefined) go(toward(fix, course, (navaid && leg.rhoNm !== undefined ? alongToDistance(fix, course, navaid, leg.rhoNm) : undefined) ?? leg.distanceNm ?? 3));
    } else if (path === 'FM' || path === 'VM') {
      if (fix) go(fix);
      if (at && course !== undefined) vector(at, course, 5);
      else {
        // No course to draw the vectors on: the line drawn so far is kept, and the route resumes at the next fix.
        flush();
        at = undefined;
        line = [];
      }
    } else if ((path === 'VD' && (leg.rhoNm !== undefined || leg.distanceNm !== undefined)) || (path === 'VR' && leg.thetaDeg !== undefined)) {
      if (at && course !== undefined) {
        // A DME distance reached is a known point: the route goes on from it (an arc after it starts there).
        const dme = path === 'VD' && navaid && leg.rhoNm !== undefined ? alongToDistance(at, course, navaid, leg.rhoNm) : undefined;
        const along = path === 'VD' ? dme ?? leg.distanceNm : navaid && leg.thetaDeg !== undefined ? alongToRadial(at, course, navaid, leg.thetaDeg + variation) : undefined;
        vector(at, course, along ?? 3, dme !== undefined);
      }
    } else if (fix) {
      go(fix);
    } else if (at && course !== undefined && (path === 'CI' || path === 'VI')) {
      // A course or heading to intercept: drawn only out to a DME arc that follows; else the next leg joins straight on.
      const nm = toArc(at, course);
      if (nm !== undefined) go(toward(at, course, nm));
    } else if (at && course !== undefined) {
      // Course or heading to an altitude, a distance or a radial: drawn as far as the climb, the distance, an arc that follows, or 3 NM.
      let nm = 3;
      if (path === 'CA' || path === 'VA') nm = climb(leg.altitudeFt, o.elevationFt);
      else if (path === 'CD') nm = (navaid && leg.rhoNm !== undefined ? alongToDistance(at, course, navaid, leg.rhoNm) : undefined) ?? leg.distanceNm ?? toArc(at, course) ?? 3;
      else if (path === 'VD') nm = toArc(at, course) ?? 3;
      else if (path === 'CR') nm = (navaid && leg.thetaDeg !== undefined ? alongToRadial(at, course, navaid, leg.thetaDeg + variation) : undefined) ?? 3;
      go(toward(at, course, nm));
    }
  }
  flush();
  return {pieces, holds};
}

const climb = (altitudeFt: number | undefined, elevationFt: number) => Math.min(10, Math.max(1, ((altitudeFt ?? elevationFt + 1500) - elevationFt) / FEET_PER_NM));
