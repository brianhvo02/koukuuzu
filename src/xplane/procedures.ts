// An airport's CIFP procedures (kyouyuu's parseCifp) placed on the map and drawn: each route's fixes
// found by ident and region, courses turned true, and an approach split into its transitions, its final
// and its missed approach, with every fix's distance along the drawn line to the runway threshold.

import type {CifpAirport, CifpLeg, CifpProcedure, CifpRoute} from 'kyouyuu/xplane/cifp';
import type {LatLon} from '../map/projection.ts';
import {PATH_TERMINATORS, routeGeometry, type PathTerm, type PlacedLeg, type RouteGeometry} from '../nav/procedure.ts';
import type {ProcedureFix, ProcedureView} from '../worker/api.ts';
import {declinationNow} from './declination.ts';

type ViewRoute = ProcedureView['routes'][number];

export interface CifpContext {
  /** This airport's terminal fixes (earth_fix.dat rows for it), by `${ident}:${region}`. */
  terminal: ReadonlyMap<string, LatLon>;
  /** Every fix, NDB and VOR by `${ident}:${region}`. */
  points: ReadonlyMap<string, LatLon>;
  /** Magnetic declination at a place, degrees, east positive; the model's, today, by default. */
  declinationAt?: (p: LatLon) => number;
  /** The airport's elevation, for climbs drawn to an altitude. */
  elevationFt: number;
}

const KNOWN_PATH = new Set<string>(PATH_TERMINATORS);
/** Legs flown on a heading or course to an altitude, distance or radial: a fix a file writes on one (an airport's ident, say) is not needed to draw it. */
const FIXLESS_PATH = new Set(['VA', 'VD', 'VI', 'VM', 'VR', 'CA', 'CD', 'CI', 'CR']);

/** ARINC 424 route types, by procedure kind: which are runway transitions, common routes and enroute transitions. */
const SID_RUNWAY = '14FT0';
const SID_ENROUTE = '36SV';
const STAR_ENROUTE = '147F';
const STAR_RUNWAY = '369S';

const isType = (types: string, type: string): boolean => type !== '' && types.includes(type);
const nm = (a: LatLon, b: LatLon): number => Math.hypot((b.lat - a.lat) * 60, (b.lon - a.lon) * 60 * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180));
const norm = (deg: number): number => ((deg % 360) + 360) % 360;

/** A placed route's legs and what they gave: placed legs paired with their CIFP legs, cut at the first fix not found. */
interface Placed {
  legs: {leg: CifpLeg; placed: PlacedLeg}[];
  gap: boolean;
}

/** All of an airport's CIFP procedures, placed and drawn. */
export function cifpProcedures(airport: CifpAirport, ctx: CifpContext): ProcedureView[] {
  const declinationAt = ctx.declinationAt ?? declinationNow;
  const runways = new Map(airport.runways.map((r) => [r.ident, r]));
  // The airport's own position is not in the file: the middle of its runways stands for it.
  const centre: LatLon | undefined = airport.runways.length === 0 ? undefined : {lat: airport.runways.reduce((s, r) => s + r.lat, 0) / airport.runways.length, lon: airport.runways.reduce((s, r) => s + r.lon, 0) / airport.runways.length};

  const place = (ident: string, region: string): LatLon | undefined => {
    const runway = ident.startsWith('RW') ? runways.get(ident.slice(2)) : undefined;
    if (runway) return {lat: runway.lat, lon: runway.lon};
    const key = `${ident}:${region}`;
    return ctx.terminal.get(key) ?? ctx.points.get(key);
  };

  const placeRoute = (route: CifpRoute): Placed => {
    const legs: Placed['legs'] = [];
    let near = centre;
    for (const leg of route.legs) {
      const fix = leg.fix === '' ? undefined : place(leg.fix, leg.region);
      if (leg.fix !== '' && !fix && !FIXLESS_PATH.has(leg.pathTerm)) return {legs, gap: true};
      // A leg without a fix takes the declination of the nearest earlier fix, or of the airport.
      near = fix ?? near;
      const declination = near ? declinationAt(near) : 0;
      const navaid = leg.recommendedNavaid ? place(leg.recommendedNavaid.ident, leg.recommendedNavaid.region) : undefined;
      const arc = leg.arcCentre ? place(leg.arcCentre.ident, leg.arcCentre.region) : undefined;
      const path: PathTerm = KNOWN_PATH.has(leg.pathTerm) ? (leg.pathTerm as PathTerm) : fix ? 'TF' : 'CF';
      // Courses come out true, so routeGeometry is given no variation of its own.
      const placed: PlacedLeg = {
        path,
        ...(fix && {fix: {ident: leg.fix, ...fix}}),
        ...(navaid && {navaid}),
        ...(arc && {centre: arc}),
        ...(leg.courseDeg !== null && {course: norm(leg.courseTrue ? leg.courseDeg : leg.courseDeg + declination), courseTrue: true}),
        ...(leg.alt && {altitudeFt: leg.alt.ft}),
        ...((leg.turnDirection === 'L' || leg.turnDirection === 'R') && {turn: leg.turnDirection}),
        ...(leg.routeDistanceNm !== null && {distanceNm: leg.routeDistanceNm}),
        ...(leg.holdTimeMin !== null && {holdMinutes: leg.holdTimeMin}),
        ...(leg.rhoNm !== null && {rhoNm: leg.rhoNm}),
        // A radial is the station's: turned true with the declination at the navaid it is from.
        ...(leg.thetaDeg !== null && {thetaDeg: norm(leg.thetaDeg + (navaid ? declinationAt(navaid) : declination))}),
        ...(leg.arcRadiusNm !== null && {arcRadiusNm: leg.arcRadiusNm}),
        ...(leg.missed && {missed: true}),
      };
      legs.push({leg, placed});
    }
    return {legs, gap: false};
  };

  const fixOf = (leg: CifpLeg, at: LatLon): ProcedureFix => ({
    ident: leg.fix,
    lat: at.lat,
    lon: at.lon,
    role: leg.role,
    ...(leg.alt && {alt: {kind: leg.alt.kind, ft: leg.alt.ft, ...(leg.alt.lowerFt !== undefined && {lowerFt: leg.alt.lowerFt})}}),
    ...(leg.speedKt !== null && {speedKt: leg.speedKt}),
    ...((leg.alt?.glideSlopeFt ?? leg.alt?.glideSlopeInterceptFt) !== undefined && {glideSlopeFt: leg.alt!.glideSlopeFt ?? leg.alt!.glideSlopeInterceptFt}),
    flyOver: leg.flyOver,
  });

  /** The fixes in order; a fix met again straight away (a hold at the fix just reached) adds what the first lacked. */
  const pointsOf = (legs: Placed['legs']): ProcedureFix[] => {
    const out: ProcedureFix[] = [];
    for (const {leg, placed} of legs) {
      if (!placed.fix) continue;
      const next = fixOf(leg, placed.fix);
      const last = out.at(-1);
      if (last && last.ident === next.ident && last.lat === next.lat && last.lon === next.lon) {
        out[out.length - 1] = {...next, ...last, role: last.role ?? next.role, flyOver: last.flyOver || next.flyOver, ...(last.alt === undefined && next.alt && {alt: next.alt}), ...(last.speedKt === undefined && next.speedKt !== undefined && {speedKt: next.speedKt}), ...(last.glideSlopeFt === undefined && next.glideSlopeFt !== undefined && {glideSlopeFt: next.glideSlopeFt})};
      } else out.push(next);
    }
    return out;
  };

  const drawn = (legs: Placed['legs'], start: LatLon | undefined, gap: boolean): {points: ProcedureFix[]; geometry: RouteGeometry; gap: boolean} => ({
    points: pointsOf(legs),
    geometry: routeGeometry(legs.map((l) => l.placed), {start, variation: 0, elevationFt: ctx.elevationFt}),
    gap,
  });

  const viewRoute = (d: ReturnType<typeof drawn>, names: {transition: string; runwayTransition: string}, part: ViewRoute['part']): ViewRoute => ({...names, points: d.points, part, ...(d.gap && {gap: true}), ...d.geometry});

  /** A SID leaves from the runway its route names (`RW28B` standing for the parallels), else the airport. */
  const sidStart = (route: CifpRoute): LatLon | undefined => {
    const name = route.name;
    const exact = name.startsWith('RW') ? runways.get(name.slice(2)) : undefined;
    const parallel = !exact && /^RW\d\d[B]$/.test(name) ? airport.runways.find((r) => r.ident.startsWith(name.slice(2, 4))) : undefined;
    const runway = exact ?? parallel;
    return runway ? {lat: runway.lat, lon: runway.lon} : isType(SID_RUNWAY, route.routeType) ? centre : undefined;
  };

  const departureOrArrival = (proc: CifpProcedure): ProcedureView => ({
    kind: proc.kind === 'sid' ? 'SID' : 'STAR',
    name: proc.name,
    source: 'cifp',
    routes: proc.routes.map((route) => {
      const {legs, gap} = placeRoute(route);
      const runwayTransition = isType(proc.kind === 'sid' ? SID_RUNWAY : STAR_RUNWAY, route.routeType);
      const enroute = isType(proc.kind === 'sid' ? SID_ENROUTE : STAR_ENROUTE, route.routeType);
      return viewRoute(drawn(legs, proc.kind === 'sid' ? sidStart(route) : undefined, gap), {transition: enroute ? route.name : '', runwayTransition: runwayTransition ? route.name : ''}, 'route');
    }),
  });

  /** The polyline of a drawn route and the distance run to each of its points (a lone fix is its own polyline). */
  const measure = (route: {pieces: RouteGeometry['pieces']; points: readonly LatLon[]}) => {
    const line: LatLon[] = route.pieces.flatMap((piece) => piece.points);
    if (line.length === 0) line.push(...route.points.slice(0, 1));
    const along: number[] = [];
    line.forEach((p, i) => along.push(i === 0 ? 0 : along[i - 1]! + nm(line[i - 1]!, p)));
    return {line, along, length: along.at(-1) ?? 0};
  };

  /** The route's fixes tagged with their distance along its line, plus `beyond`, the way on from its end to the threshold. */
  const withDistances = (route: ViewRoute, beyond: number): ViewRoute => {
    const m = measure(route);
    let cursor = 0;
    return {
      ...route,
      points: route.points.map((p) => {
        // Fixes come in the order of the line, so a fix met again (a hold, a turn) matches its own visit.
        const i = m.line.findIndex((q, at) => at >= cursor && q.lat === p.lat && q.lon === p.lon);
        if (i < 0) return p;
        cursor = i;
        return {...p, toThresholdNm: m.length - m.along[i]! + beyond};
      }),
    };
  };

  const approach = (proc: CifpProcedure): ProcedureView => {
    const threshold = proc.runway === undefined ? undefined : runways.get(proc.runway);
    const end = threshold && {lat: threshold.lat, lon: threshold.lon};
    const transitions: ViewRoute[] = [];
    const finals: {final: ViewRoute; missed?: ViewRoute}[] = [];
    // Where the first final that reaches the threshold starts, and how far it runs from there.
    let reach: {start: LatLon; length: number} | undefined;
    let angle: number | undefined;
    for (const route of proc.routes) {
      const {legs, gap} = placeRoute(route);
      if (route.routeType === 'A') {
        transitions.push(viewRoute(drawn(legs, undefined, gap), {transition: route.name, runwayTransition: ''}, 'transition'));
        continue;
      }
      for (const {leg} of legs) angle ??= leg.verticalAngleDeg ?? undefined;
      // The missed part starts at the first missed leg, which may sit inside this route.
      const firstMissed = route.legs.findIndex((l) => l.missed);
      // The runway fix is the missed approach point and belongs to the final, even if a file flags it missed.
      // A leg out from the runway fix (a climb, or a course from it to a distance) is the missed approach itself, not the leg that reaches the runway.
      const atRunway = firstMissed >= 0 && proc.runway !== undefined && route.legs[firstMissed]!.fix === `RW${proc.runway}` && ['TF', 'CF', 'DF', 'IF'].includes(route.legs[firstMissed]!.pathTerm);
      const want = firstMissed < 0 ? route.legs.length : atRunway ? firstMissed + 1 : firstMissed;
      const split = Math.min(want, legs.length);
      const names = {transition: '', runwayTransition: route.name};
      const finalDrawn = drawn(legs.slice(0, split), undefined, gap && legs.length < want);
      let final = viewRoute(finalDrawn, names, 'final');
      if (end && !finalDrawn.gap) {
        // The line may stop short of the threshold (a missed approach point that is not the runway): add the rest.
        const m = measure(final);
        const last = m.line.at(-1);
        if (last) {
          const toEnd = nm(last, end);
          final = withDistances(final, toEnd);
          reach ??= {start: m.line[0]!, length: m.length + toEnd};
        }
      }
      let missed: ViewRoute | undefined;
      if (firstMissed >= 0 && (split < route.legs.length || gap)) {
        const lastPiece = finalDrawn.geometry.pieces.at(-1);
        const start = lastPiece?.dashed ? undefined : (lastPiece?.points.at(-1) ?? finalDrawn.points.at(-1));
        missed = viewRoute(drawn(legs.slice(split), start, gap), names, 'missed');
      }
      finals.push({final, ...(missed && {missed})});
    }
    const reached = reach;
    const joined = transitions.map((route) => {
      if (!reached || route.gap) return route;
      const last = measure(route).line.at(-1);
      return withDistances(route, (last ? nm(last, reached.start) : 0) + reached.length);
    });
    const hasFinal = angle !== undefined || threshold !== undefined;
    return {
      kind: 'APPROACH',
      name: proc.name,
      ...(proc.approachType && {approachType: proc.approachType}),
      ...(proc.runway !== undefined && {runway: proc.runway}),
      ...(proc.variant !== undefined && {variant: proc.variant}),
      routes: [...joined, ...finals.flatMap((f) => [f.final, ...(f.missed ? [f.missed] : [])])],
      ...(hasFinal && {final: {...(angle !== undefined && {verticalAngleDeg: Math.abs(angle)}), ...(threshold && {threshold: {lat: threshold.lat, lon: threshold.lon, ...(threshold.elevationFt !== null && {elevationFt: threshold.elevationFt})}})}}),
      source: 'cifp',
    };
  };

  return airport.procedures.map((proc) => (proc.kind === 'approach' ? approach(proc) : departureOrArrival(proc)));
}
