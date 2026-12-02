import {distanceNm} from '../sim/nearest.ts';

/** One row of the written route: a fix, how the plan reaches it, and the distance to it. */
export interface RouteRow {
  ident: string;
  /** The airway flown to this fix, 'direct', or '' for the departure airport (nothing is flown to it). */
  via: string;
  /** Distance from the previous fix, NM (0 for the first). */
  legNm: number;
  /** Distance along the route from the first fix, NM. */
  totalNm: number;
}

/** .fms "via" codes that are not airways: the airport markers and a direct leg. */
const NOT_AIRWAYS = new Set(['ADEP', 'ADES', 'DRCT']);

/** The route as rows, in order, with leg and running distances along the plan's own points. */
export function routeRows(points: readonly {ident: string; via: string; lat: number; lon: number}[]): RouteRow[] {
  let totalNm = 0;
  return points.map((p, i) => {
    const legNm = i === 0 ? 0 : distanceNm(points[i - 1]!, p);
    totalNm += legNm;
    return {ident: p.ident, via: i === 0 ? '' : NOT_AIRWAYS.has(p.via) ? 'direct' : p.via, legNm, totalNm};
  });
}
