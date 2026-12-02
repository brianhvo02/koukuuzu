// What the map draws, in nautical miles from the selected airport (x east, y south), and
// the questions the view asks of it: what is under the pointer, what to show at a zoom.

import type {AirspaceKind} from '../nav/airspace.ts';
import {tacanChannel, type VorType} from '../nav/navaid.ts';
import {toScreen, type View} from '../render/view.ts';
import {legLength} from '../nav/hold.ts';
import type {MapData, ProcedureFix, ProcedureView} from '../worker/api.ts';
import type {ParsedPlan} from '../flightplan/fms.ts';
import {centreline, feather} from './approach.ts';
import {lonScale, project, projectWhole, type LatLon} from './projection.ts';

interface MapPoint {
  ident: string;
  x: number;
  y: number;
}

export interface MapScene {
  airports: (MapPoint & {name: string; charted: boolean})[];
  /** x1, y1, x2, y2 */
  runways: [number, number, number, number][];
  /** ILS feathers: tip (the threshold), left end, notch and right end, each x, y; and where the label goes. */
  feathers: {label: string; points: [number, number, number, number, number, number, number, number]}[];
  /** Extended centrelines for runway ends without an ILS: x1, y1 (the threshold), x2, y2. */
  centrelines: [number, number, number, number][];
  vors: (MapPoint & {label: string; type: VorType})[];
  ndbs: (MapPoint & {label: string})[];
  waypoints: MapPoint[];
  airways: {ident: string; x1: number; y1: number; x2: number; y2: number}[];
  /** Each ring a flat list: x0, y0, x1, y1, … */
  airspaces: {
    name: string;
    kind: AirspaceKind;
    rings: number[][];
    /** Floor to ceiling, as "SFC–7,000". */
    limits?: string;
    /** Where the limits go: a point inside the largest ring. */
    inside?: [number, number];
  }[];
  /** Holding patterns at their fixes: inbound true course, turn, leg as drawn (NM). */
  holds: {x: number; y: number; inboundTrue: number; turn: 'L' | 'R'; legNm: number}[];
  /** Minimum sector altitudes: each circle's centre, the true bearing of magnetic north when the bearings are magnetic (else null), and its sectors as true bearings, clockwise from fromTrue to toTrue. */
  msa: {x: number; y: number; magneticNorth: number | null; sectors: {fromTrue: number; toTrue: number; altitudeFt: number; radiusNm: number}[]}[];
  /** Tallest first. */
  obstacles: {x: number; y: number; msl: number; agl: number; lit: boolean}[];
}

export function mapScene(data: MapData): MapScene {
  const at = (p: LatLon) => project(p.lat, p.lon, data.centre);
  return {
    airports: data.airports.map((a) => ({
      ident: a.ident,
      name: a.name,
      charted: a.hasCharts,
      ...at(a),
    })),
    runways: data.runways.map((r) => {
      const a = at(r.from);
      const b = at(r.to);
      return [a.x, a.y, b.x, b.y];
    }),
    feathers: (data.approaches ?? [])
      .filter((a) => a.ils !== undefined)
      .map((a) => {
        const f = feather(a.threshold, a.courseTrue);
        const [tip, left, notch, right] = [at(f.tip), at(f.left), at(f.notch), at(f.right)];
        return {label: a.ils!, points: [tip.x, tip.y, left.x, left.y, notch.x, notch.y, right.x, right.y]};
      }),
    centrelines: (data.approaches ?? [])
      .filter((a) => a.ils === undefined)
      .map((a) => {
        const c = centreline(a.threshold, a.courseTrue);
        const [from, to] = [at(c.from), at(c.to)];
        return [from.x, from.y, to.x, to.y];
      }),
    vors: data.vors.map((v) => ({
      ident: v.ident,
      label: v.type === 'TACAN' && tacanChannel(v.mhz) ? `${v.name} CH ${tacanChannel(v.mhz)}` : `${v.name} ${v.mhz.toFixed(2)}`,
      type: v.type ?? 'VOR',
      ...at(v),
    })),
    ndbs: data.ndbs.map((n) => ({
      ident: n.ident,
      label: `${n.name} ${n.khz}`,
      ...at(n),
    })),
    waypoints: data.waypoints.map((w) => ({ident: w.ident, ...at(w)})),
    airways: data.airways.map((s) => {
      const a = at(s.from);
      const b = at(s.to);
      return {ident: s.ident, x1: a.x, y1: a.y, x2: b.x, y2: b.y};
    }),
    airspaces: data.airspaces.map((a) => {
      const rings = a.rings.map((ring) => projectRing(ring, data.centre));
      return {name: a.name, kind: a.kind, rings, limits: a.limits, inside: insidePoint(rings)};
    }),
    holds: data.holds.map((h) => ({...project(h.lat, h.lon, data.centre), inboundTrue: h.inboundTrue, turn: h.turn, legNm: legLength(h)})),
    msa: data.msa.map((m) => {
      // True = magnetic + variation (east positive); a true-referenced MSA needs no shift.
      const shift = m.bearingRef === 'M' ? m.variation : 0;
      return {
        ...project(m.centre.lat, m.centre.lon, data.centre),
        // Magnetic north is magnetic bearing 0, so the same shift: its true bearing is the variation.
        magneticNorth: m.bearingRef === 'M' ? m.variation : null,
        sectors: m.sectors.map((s) => ({fromTrue: s.fromDeg + shift, toTrue: s.toDeg + shift, altitudeFt: s.altitudeFt, radiusNm: s.radiusNm})),
      };
    }),
    obstacles: data.obstacles.map(({lat, lon, msl, agl, lit}) => ({...project(lat, lon, data.centre), msl, agl, lit})),
  };
}

/**
 * A ring as a flat x, y list. Each point follows on from the one before (its longitude within
 * 180° of the last), so a ring across the meridian opposite the centre (an ocean FIR seen from
 * the other side of the world) stays in one piece instead of jumping across the map.
 */
function projectRing(ring: readonly LatLon[], centre: LatLon): number[] {
  const out: number[] = [];
  const k = lonScale();
  let x = 0;
  ring.forEach((p, i) => {
    if (i === 0) x = project(p.lat, p.lon, centre).x;
    else {
      let d = p.lon - ring[i - 1]!.lon;
      if (d > 180) d -= 360;
      if (d < -180) d += 360;
      x += d * k;
    }
    out.push(x, project(p.lat, p.lon, centre).y);
  });
  return out;
}

/**
 * A point inside the largest ring (flat x, y lists), for a label: its centroid when that is
 * inside, else the middle of the widest stretch of the ring across the centroid's line.
 * Undefined when no ring has any area.
 */
export function insidePoint(rings: readonly (readonly number[])[]): [number, number] | undefined {
  let best: {ring: readonly number[]; area: number; cx: number; cy: number} | undefined;
  for (const ring of rings) {
    let a = 0;
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < ring.length; i += 2) {
      const [x0, y0, x1, y1] = [ring[i]!, ring[i + 1]!, ring[(i + 2) % ring.length]!, ring[(i + 3) % ring.length]!];
      const cross = x0 * y1 - x1 * y0;
      a += cross;
      cx += (x0 + x1) * cross;
      cy += (y0 + y1) * cross;
    }
    if (a !== 0 && (!best || Math.abs(a) > best.area)) best = {ring, area: Math.abs(a), cx: cx / (3 * a), cy: cy / (3 * a)};
  }
  if (!best) return undefined;
  const {ring, cx, cy} = best;
  // Where the ring's edges cross the horizontal line through the centroid.
  const xs: number[] = [];
  for (let i = 0; i < ring.length; i += 2) {
    const [x0, y0, x1, y1] = [ring[i]!, ring[i + 1]!, ring[(i + 2) % ring.length]!, ring[(i + 3) % ring.length]!];
    if (y0 <= cy !== y1 <= cy) xs.push(x0 + ((cy - y0) * (x1 - x0)) / (y1 - y0));
  }
  xs.sort((p, q) => p - q);
  let span: [number, number] | undefined;
  for (let i = 0; i + 1 < xs.length; i += 2) {
    if (xs[i]! <= cx && cx <= xs[i + 1]!) return [cx, cy];
    if (!span || xs[i + 1]! - xs[i]! > span[1] - span[0]) span = [xs[i]!, xs[i + 1]!];
  }
  return span ? [(span[0] + span[1]) / 2, cy] : [cx, cy];
}

/** The airport drawn under a point on screen (CSS px), if any; the nearest when symbols overlap. */
export function airportAt(scene: MapScene, view: View, px: number, py: number, tolerance = 8): MapScene['airports'][number] | undefined {
  let best: MapScene['airports'][number] | undefined;
  let bestDistance = tolerance;
  for (const a of scene.airports) {
    // Project through the same rotation-aware transform the painter draws with, so clicks land where
    // the symbol is seen. At bearing 0 toScreen reduces to a.x·scale+offsetX / a.y·scale+offsetY.
    const s = toScreen(a.x, a.y, view);
    const d = Math.hypot(s.x - px, s.y - py);
    if (d <= bestDistance) {
      best = a;
      bestDistance = d;
    }
  }
  return best;
}

export interface FixHit {
  scene: ProcedureScene;
  fix: ProcedureScene['fixes'][number];
  /** Where it is drawn, CSS px. */
  x: number;
  y: number;
}

/**
 * The procedure fix drawn under a point on screen (CSS px), if any; the nearest across the scenes given, in order for ties.
 * None while the map is zoomed out past the fixes' labels (`pxPerNm`, CSS px per NM), so a tap there goes on to the airport.
 */
export function procedureFixAt(scenes: readonly ProcedureScene[], view: View, px: number, py: number, pxPerNm: number, tolerance = 12): FixHit | undefined {
  if (procedureLabelsAt(pxPerNm) === 'none') return undefined;
  let best: FixHit | undefined;
  let bestDistance = tolerance;
  for (const scene of scenes) {
    // Jeppesen procedures keep today's behaviour: no card, and the tap goes on to the airport.
    if (scene.source === 'jeppesen') continue;
    for (const fix of scene.fixes) {
      const s = toScreen(fix.x, fix.y, view);
      const d = Math.hypot(s.x - px, s.y - py);
      if (d <= bestDistance) {
        best = {scene, fix, x: s.x, y: s.y};
        bestDistance = d;
      }
    }
  }
  return best;
}

/**
 * Where a fix's card hangs now: the fix's screen position under the current view (CSS px), and which way the card
 * flips to stay inside the map. Null once the fix is off the map by more than `margin`, when the card goes.
 */
export function anchorFix(fix: {x: number; y: number}, view: View, width: number, height: number, margin = 40): {x: number; y: number; left: boolean; up: boolean} | null {
  const s = toScreen(fix.x, fix.y, view);
  if (s.x < -margin || s.y < -margin || s.x > width + margin || s.y > height + margin) return null;
  return {x: s.x, y: s.y, left: s.x > width - 240, up: s.y > height - 120};
}

/** CIFP procedures' labels at a zoom (CSS px per NM): none, fix names (from the cockpit zoom), or chart labels with altitudes, speeds and the glide path. */
export function procedureLabelsAt(pxPerNm: number): 'none' | 'names' | 'full' {
  return pxPerNm >= 20 ? 'full' : pxPerNm >= 6 ? 'names' : 'none';
}

/** What to draw at a zoom (CSS px per nautical mile): small things and their names wait until there's room. */
export function layersAt(pxPerNm: number) {
  return {
    procedureLabels: procedureLabelsAt(pxPerNm),
    /** Airports as dots rather than rings, and whether they are named at all. */
    airportDots: pxPerNm < 1.5,
    airportNames: pxPerNm >= 0.3,
    navaidNames: pxPerNm >= 4,
    airspaceLimits: pxPerNm >= 4,
    otherAirportNames: pxPerNm >= 6,
    waypoints: pxPerNm >= 8,
    airwayNames: pxPerNm >= 10,
    waypointNames: pxPerNm >= 30,
    obstacleHeights: pxPerNm >= 16,
  };
}

export interface Label {
  text: string;
  /** Top left, CSS px. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The labels that fit: each in turn, dropped when it would overlap one already kept. Give the most important first. */
export function placeLabels<T extends Label>(labels: readonly T[]): T[] {
  const kept: T[] = [];
  for (const l of labels) {
    if (kept.some((k) => l.x < k.x + k.width && k.x < l.x + l.width && l.y < k.y + k.height && k.y < l.y + l.height)) continue;
    kept.push(l);
  }
  return kept;
}

export interface ProcedureScene {
  /** 'picked' is the procedure chosen in the list (--procedure); 'plan' the flight plan's approach (--flight-line). */
  role: 'picked' | 'plan';
  /** Jeppesen procedures keep today's look: fix names at every zoom and nothing more. */
  source: 'cifp' | 'jeppesen';
  /** Each piece of each route as a flat x, y list (NM from the centre); dashed for vectors, missed for the missed approach, faint for a transition not chosen. */
  lines: {points: number[]; dashed: boolean; missed?: boolean; faint?: boolean}[];
  /** Holds, missed and faint as the lines are. */
  holds: {x: number; y: number; inboundTrue: number; turn: 'L' | 'R'; legNm: number; missed?: boolean; faint?: boolean}[];
  /** Each fix once, for its name, role and constraints; faint when only a transition not chosen has it. */
  fixes: {ident: string; x: number; y: number; role?: ProcedureFix['role']; alt?: ProcedureFix['alt']; speedKt?: number; glideSlopeFt?: number; toThresholdNm?: number; faint?: boolean}[];
  /** An approach's glide path angle, such as 3.00°, and where on the final to write it. */
  finalLabel?: string;
  finalLabelAt?: {x: number; y: number};
  /** The ident of a fix to draw emphasised (set when painting: it follows the pointer and the profile strip). */
  highlighted?: string;
}

/** A SID, STAR or approach placed on the map. `transition` is the chosen one: the other transitions are drawn faint. */
export function procedureScene(procedure: ProcedureView, centre: LatLon, options: {role?: 'picked' | 'plan'; transition?: string} = {}): ProcedureScene {
  // Every point of the procedure placed as one piece, so one near the date line is not torn across it.
  const all = procedure.routes.flatMap((r) => [...r.points, ...r.pieces.flatMap((piece) => piece.points), ...r.holds]);
  const placed = projectWhole(all, centre);
  let at = 0;
  const next = () => placed[at++]!;
  const fixes = new Map<string, ProcedureScene['fixes'][number]>();
  const lines: ProcedureScene['lines'] = [];
  const holds: ProcedureScene['holds'] = [];
  let finalLabelAt: ProcedureScene['finalLabelAt'];
  for (const r of procedure.routes) {
    const faint = options.transition !== undefined && r.part === 'transition' && r.transition !== options.transition;
    for (const p of r.points) {
      const q = next();
      const had = fixes.get(p.ident);
      // The first route's fix, unless a later one is not faint or carries the role and constraints this one lacks.
      if (!had || (had.faint && !faint) || (!had.role && !had.alt && (p.role || p.alt))) fixes.set(p.ident, {ident: p.ident, ...q, role: p.role, alt: p.alt, speedKt: p.speedKt, glideSlopeFt: p.glideSlopeFt, toThresholdNm: p.toThresholdNm, ...(faint ? {faint} : {})});
    }
    for (const piece of r.pieces) {
      const points = piece.points.flatMap(() => {
        const q = next();
        return [q.x, q.y];
      });
      lines.push({dashed: piece.dashed, points, ...(piece.missed ? {missed: true} : {}), ...(faint ? {faint} : {})});
      if (r.part === 'final' && !piece.dashed && !finalLabelAt && points.length >= 4) finalLabelAt = {x: (points[0]! + points.at(-2)!) / 2, y: (points[1]! + points.at(-1)!) / 2};
    }
    for (const h of r.holds) holds.push({...next(), inboundTrue: h.inboundTrue, turn: h.turn, legNm: h.legNm, ...(h.missed ? {missed: true} : {}), ...(faint ? {faint} : {})});
  }
  const angle = procedure.final?.verticalAngleDeg;
  return {role: options.role ?? 'picked', source: procedure.source, lines, holds, fixes: [...fixes.values()], ...(angle !== undefined && finalLabelAt ? {finalLabel: `${angle.toFixed(2)}°`, finalLabelAt} : {})};
}

/** A flight plan placed on the map: one line through every point in order, a fix each, the ends marked. */
export interface FlightLineScene {
  /** x, y pairs in nautical miles from the centre. */
  line: number[];
  fixes: {ident: string; x: number; y: number; role: 'origin' | 'dest' | 'fix'}[];
}

export function flightLineScene(plan: ParsedPlan, centre: LatLon): FlightLineScene {
  const last = plan.points.length - 1;
  const line: number[] = [];
  const placed = projectWhole(plan.points, centre);
  const fixes = plan.points.map((p, i) => {
    const q = placed[i]!;
    line.push(q.x, q.y);
    return {ident: p.ident, x: q.x, y: q.y, role: i === 0 ? ('origin' as const) : i === last ? ('dest' as const) : ('fix' as const)};
  });
  return {line, fixes};
}
