import type {AirspaceKind} from '../nav/airspace.ts';
import type {MapData} from '../worker/api.ts';
import type {Bounds} from './bounds.ts';

const wrap360 = (x: number): number => ((x % 360) + 360) % 360;

/** Length of the overlap of two arcs on a 360° circle, each given by its start and width. */
function arcOverlap(startA: number, widthA: number, startB: number, widthB: number): number {
  const d = wrap360(startB - startA);
  const part = (from: number): number => Math.max(0, Math.min(widthA, from + widthB) - Math.max(0, from));
  return part(d) + part(d - 360);
}

/** Bounding-box overlap as intersection area over the area of both boxes together (0–1), date-line aware. */
export function boxOverlap(a: Bounds, b: Bounds): number {
  const widthA = wrap360(a.east - a.west);
  const widthB = wrap360(b.east - b.west);
  const height = Math.max(0, Math.min(a.north, b.north) - Math.max(a.south, b.south));
  const shared = height * arcOverlap(a.west, widthA, b.west, widthB);
  const union = (a.north - a.south) * widthA + (b.north - b.south) * widthB - shared;
  return union > 0 ? Math.min(1, shared / union) : 0;
}

/**
 * Set by a local check against real folders (Task 9): the same area from both sources overlaps far more than
 * two different areas of the same kind and limits, such as a traffic zone inside a control zone.
 */
export const AIRSPACE_MATCH_OVERLAP = 0.5;

/** The Jeppesen kinds each X-Plane kind stands for: X-Plane files control zones that Jeppesen classes C or D, and files warning, alert and MOA areas as danger. */
const SAME_AREA_KINDS: Partial<Record<AirspaceKind, readonly AirspaceKind[]>> = {ctr: ['ctr', 'C', 'D'], danger: ['danger', 'warning', 'alert', 'moa']};

/**
 * Limits text as figures both sources agree on: feet, with a flight level as its feet, AGL dropped, a figure one
 * foot off a hundred rounded to it, SFC, GND and NOTAM as 0, and UNL as FL600 (X-Plane's file keeps none of
 * these distinctions).
 */
export function limitsKey(limits: string | undefined): string {
  if (limits === undefined) return '';
  return limits
    .split('–')
    .map((marked) => {
      // A trailing '?' (an X-Plane figure that may be a level) doesn't change the figure.
      const side = marked.endsWith('?') ? marked.slice(0, -1) : marked;
      if (side === 'SFC' || side === 'GND' || side === 'NOTAM') return 0;
      if (side === 'UNL') return 60000;
      const fl = /^FL(\d+)$/.exec(side);
      if (fl) return Number(fl[1]) * 100;
      const ft = /^([\d,]+)(?: AGL)?$/.exec(side);
      if (!ft) return side;
      const feet = Number(ft[1]!.replaceAll(',', ''));
      return feet % 100 === 1 ? feet - 1 : feet % 100 === 99 ? feet + 1 : feet;
    })
    .join('–');
}

/**
 * Sets the two sources' airspace against each other. A Jeppesen area matches an X-Plane area of a matching kind
 * (SAME_AREA_KINDS) with the same limits (limitsKey) and boxOverlap ≥ AIRSPACE_MATCH_OVERLAP.
 * `add`: the Jeppesen areas with no match, to draw beside X-Plane's (kinds X-Plane never has, ADIZ, SFRA and FIR, are always added).
 * `limitsFor`: for each X-Plane area that matched, the limits text of its best-overlapping Jeppesen match; X-Plane's own text
 * says every limit in feet, and Jeppesen's is the one with the flight levels.
 */
export function mergeAirspaces<J extends {kind: AirspaceKind; limits?: string; bounds: Bounds}, X extends {kind: AirspaceKind; limits?: string; bounds: Bounds}>(jeppesen: readonly J[], xplane: readonly X[]): {add: J[]; limitsFor: Map<X, string>} {
  const xplaneKeys = xplane.map((area) => ({area, key: limitsKey(area.limits)}));
  const best = new Map<X, {overlap: number; limits: string}>();
  const add = jeppesen.filter((j) => {
    const key = limitsKey(j.limits);
    let matched = false;
    for (const {area, key: xKey} of xplaneKeys) {
      if (!(SAME_AREA_KINDS[area.kind] ?? [area.kind]).includes(j.kind) || xKey !== key) continue;
      const overlap = boxOverlap(area.bounds, j.bounds);
      if (overlap < AIRSPACE_MATCH_OVERLAP) continue;
      matched = true;
      if (j.limits !== undefined && overlap > (best.get(area)?.overlap ?? 0)) best.set(area, {overlap, limits: j.limits});
    }
    return !matched;
  });
  return {add, limitsFor: new Map([...best].map(([area, {limits}]) => [area, limits]))};
}

/** Union by ICAO ident: X-Plane's position wins; name and hasCharts from Jeppesen when it has the airport. */
export function mergeAirports(xplane: ReadonlyMap<string, {lat: number; lon: number}>, jeppesen: readonly MapData['airports'][number][]): MapData['airports'] {
  const byIdent = new Map(jeppesen.map((a) => [a.ident, a]));
  const out: MapData['airports'] = [];
  for (const [ident, {lat, lon}] of xplane) {
    const j = byIdent.get(ident);
    out.push({ident, name: j?.name ?? '', lat, lon, hasCharts: j?.hasCharts ?? false});
  }
  for (const j of jeppesen) if (!xplane.has(j.ident)) out.push(j);
  return out;
}
