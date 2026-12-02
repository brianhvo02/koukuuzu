// The approach profile strip's data: constraints against distance to the threshold, the glide path, and the aircraft.

import type {ProcedureFix, ProcedureView} from '../worker/api.ts';

const FT_PER_NM = 6076.12;
/** The aircraft is left off when it is further than this from the drawn route, or this far out along it. */
const OFF_ROUTE_NM = 3;
const FAR_OUT_NM = 30;
/** Fixes are matched to piece ends by position, to this much of a degree. */
const SAME = 1e-6;

type Route = ProcedureView['routes'][number];

export interface Profile {
  fixes: {ident: string; nm: number; alt?: ProcedureFix['alt']}[];
  glidePath?: {fromNm: number; fromFt: number; toFt: number; angleDeg: number};
  ownship?: {nm: number; ft: number};
  gap: boolean;
}

/** The routes a profile follows: the chosen transition (none when "" is chosen), then the final. */
function followed(view: ProcedureView, transition: string): Route[] {
  return [...view.routes.filter((r) => r.part === 'transition' && transition !== '' && r.transition === transition), ...view.routes.filter((r) => r.part === 'final')];
}

/** Local flat NM from a reference point; right at the few tens of NM a profile covers. */
const flat = (p: {lat: number; lon: number}, at: {lat: number; lon: number}) => ({x: (p.lon - at.lon) * Math.cos((at.lat * Math.PI) / 180) * 60, y: (p.lat - at.lat) * 60});

/** Where the aircraft is along the drawn route: NM to the threshold, and how far off the route. The nearest drawn segment wins. */
function along(routes: readonly Route[], at: {lat: number; lon: number}): {nm: number; off: number} | undefined {
  let best: {nm: number; off: number} | undefined;
  for (const r of routes) {
    const known = r.points.filter((p) => p.toThresholdNm !== undefined);
    const nmAt = (p: {lat: number; lon: number}) => known.find((k) => Math.abs(k.lat - p.lat) < SAME && Math.abs(k.lon - p.lon) < SAME)?.toThresholdNm;
    for (const piece of r.pieces) {
      if (piece.missed || piece.points.length < 2) continue;
      const pts = piece.points.map((p) => flat(p, at));
      const lens = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i]!.x, p.y - pts[i]!.y));
      const total = lens.reduce((a, b) => a + b, 0);
      // The piece's own distance to the threshold at its end, from a fix it ends or starts on.
      const endNm = nmAt(piece.points.at(-1)!);
      const startNm = nmAt(piece.points[0]!);
      const nmEnd = endNm ?? (startNm !== undefined ? startNm - total : undefined);
      if (nmEnd === undefined) continue;
      let before = 0;
      for (let i = 0; i < lens.length; i++) {
        const a = pts[i]!;
        const b = pts[i + 1]!;
        const len = lens[i]!;
        // The aircraft is at the origin of this frame.
        const t = len === 0 ? 0 : Math.max(0, Math.min(1, (-a.x * (b.x - a.x) + -a.y * (b.y - a.y)) / (len * len)));
        const off = Math.hypot(a.x + t * (b.x - a.x), a.y + t * (b.y - a.y));
        if (!best || off < best.off) best = {off, nm: nmEnd + (total - before - t * len)};
        before += len;
      }
    }
  }
  return best;
}

/** The strip's data for an approach: constraints by distance to the threshold, the glide path from the FAF (or glide slope intercept) to the threshold, and where the aircraft is. */
export function profileOf(view: ProcedureView, transition: string, ownship?: {lat: number; lon: number; altitudeFt: number}): Profile {
  const routes = followed(view, transition);
  const fixes: Profile['fixes'] = [];
  for (const r of routes) {
    for (const p of r.points) {
      if (p.toThresholdNm === undefined) continue;
      const had = fixes.find((f) => f.ident === p.ident);
      if (!had) fixes.push({ident: p.ident, nm: p.toThresholdNm, ...(p.alt ? {alt: p.alt} : {})});
      else if (!had.alt && p.alt) had.alt = p.alt;
    }
  }
  const out: Profile = {fixes, gap: routes.some((r) => r.gap)};

  const angleDeg = view.final?.verticalAngleDeg;
  const finalPoints = routes.filter((r) => r.part === 'final').flatMap((r) => r.points);
  const start = finalPoints.find((p) => p.role === 'FAF' && p.toThresholdNm !== undefined) ?? finalPoints.find((p) => p.glideSlopeFt !== undefined && p.toThresholdNm !== undefined);
  if (angleDeg !== undefined && angleDeg > 0 && start?.toThresholdNm !== undefined) {
    const fromNm = start.toThresholdNm;
    const drop = fromNm * FT_PER_NM * Math.tan((angleDeg * Math.PI) / 180);
    const elevation = view.final?.threshold?.elevationFt;
    const fromFt = start.glideSlopeFt ?? (elevation !== undefined ? elevation + drop : start.alt?.ft);
    if (fromFt !== undefined) out.glidePath = {fromNm, fromFt, toFt: elevation ?? fromFt - drop, angleDeg};
  }

  if (ownship) {
    const found = along(routes, ownship);
    if (found && found.off <= OFF_ROUTE_NM && found.nm <= FAR_OUT_NM) out.ownship = {nm: Math.max(0, found.nm), ft: ownship.altitudeFt};
  }
  return out;
}
