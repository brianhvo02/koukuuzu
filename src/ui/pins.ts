// The pinboard: charts kept to hand in a bar at the bottom, across airports. A chart is pinned by
// hand from the chart list, or for the flight: loading a plan pins its airports' diagrams and the
// charts of the SID and STAR it names. Pins are remembered in this browser.

import type {ChartGroup, ChartRecord} from '../catalog/catalog.ts';

/** A pinned chart. `auto` marks one pinned for the loaded plan: those go when the plan changes or is cleared. `approach` marks the one pinned by opening an approach chart (one at a time). */
export type Pin = ChartRecord & {auto?: boolean; approach?: boolean};

const KEY = 'koukuuzu.pins';

/** What makes two pins the same chart. */
export const pinKey = (c: Pick<ChartRecord, 'source' | 'fileName'>): string => `${c.source}:${c.fileName}`;

const isPin = (v: unknown): v is Pin => {
  if (!v || typeof v !== 'object') return false;
  const p = v as Record<string, unknown>;
  return ['icao', 'fileName', 'indexNo', 'procId'].every((k) => typeof p[k] === 'string' && p[k] !== '') && (p['source'] === 'terminal' || p['source'] === 'vfr') && typeof p['available'] === 'boolean';
};

/** Stored pins as pins: anything that isn't one is dropped, and a chart is kept once. Never throws. */
export function parsePins(raw: string | null | undefined): Pin[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    return parsed.filter(isPin).filter((p) => !seen.has(pinKey(p)) && seen.add(pinKey(p)));
  } catch {
    return [];
  }
}

export function loadPins(): Pin[] {
  try {
    return parsePins(localStorage.getItem(KEY));
  } catch {
    return [];
  }
}

export function savePins(pins: readonly Pin[]): void {
  try {
    if (pins.length) localStorage.setItem(KEY, JSON.stringify(pins));
    else localStorage.removeItem(KEY);
  } catch {
    // Not remembered; they still apply now.
  }
}

export const isPinned = (pins: readonly Pin[], c: Pick<ChartRecord, 'source' | 'fileName'>): boolean => pins.some((p) => pinKey(p) === pinKey(c));

/** Pins or unpins a chart by hand. Pinning one the plan pinned makes it the viewer's own, so it outlives the plan. */
export function togglePin(pins: readonly Pin[], chart: ChartRecord): Pin[] {
  const key = pinKey(chart);
  const existing = pins.find((p) => pinKey(p) === key);
  if (existing) return pins.filter((p) => p !== existing);
  return [...pins, {...chart}];
}

/** The plan's pins replaced by `auto` (a new plan, or none): the viewer's own pins stay, and a chart they already pinned isn't pinned twice. */
export function withAutoPins(pins: readonly Pin[], auto: readonly ChartRecord[]): Pin[] {
  const own = pins.filter((p) => !p.auto);
  const out: Pin[] = [...own];
  for (const c of auto) if (!isPinned(out, c)) out.push({...c, auto: true});
  return out;
}

/**
 * Opening an approach chart while a plan is loaded pins it for the plan, replacing the approach pinned the same way
 * before. A chart already pinned stays as it is; the viewer's own pins and the plan's other pins are never touched.
 */
export function withApproachPin(pins: readonly Pin[], chart: ChartRecord): Pin[] {
  if (isPinned(pins, chart)) return [...pins];
  return [...pins.filter((p) => !p.approach), {...chart, auto: true, approach: true}];
}

/** A tab's charts with the pinned ones first, in the order pinned; then the recommended ones, in their order; then the rest in catalog order. */
export function chartsPinnedFirst<T extends ChartRecord>(charts: readonly T[], pins: readonly Pin[], recommended: readonly ChartRecord[] = []): T[] {
  const rank = (c: T): number => {
    const pinned = pins.findIndex((p) => pinKey(p) === pinKey(c));
    if (pinned >= 0) return pinned;
    const star = recommended.findIndex((r) => pinKey(r) === pinKey(c));
    return star >= 0 ? pins.length + star : pins.length + recommended.length;
  };
  return charts.map((c, i) => ({c, i, r: rank(c)})).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.c);
}

const compact = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** The airport's own diagram: its 10-9, else the first chart it has in its airport category. */
export function airportDiagram(groups: readonly ChartGroup[]): ChartRecord | undefined {
  const charts = groups.filter((g) => /airport/i.test(g.category)).flatMap((g) => g.charts).filter((c) => c.available);
  return charts.find((c) => c.indexNo === '10-9') ?? charts[0];
}

/**
 * The charts of a procedure the plan names (a SID among the departures, a STAR among the arrivals):
 * those whose title begins with its name once spaces are dropped, so "SNTNA2" finds "SNTNA 2 RNAV DEP".
 * Nav data names a procedure in 6 characters, so one off a 5-letter fix drops the fix's last letter
 * ("POLI1D" for "POLIX 1D"); when the name as written finds nothing, that one letter is let back in.
 * A procedure whose chart spells its name out ("SAN FRANCISCO 5" for SFO5) isn't found; nothing is guessed.
 */
export function procedureCharts(groups: readonly ChartGroup[], category: RegExp, name: string | undefined): ChartRecord[] {
  const want = compact(name ?? '');
  if (want.length < 3) return [];
  const charts = groups.filter((g) => category.test(g.category)).flatMap((g) => g.charts).filter((c) => c.available);
  const found = charts.filter((c) => compact(c.procId).startsWith(want));
  const cut = /^([A-Z]{4})(\d[A-Z])$/.exec(want);
  if (found.length || !cut) return found;
  const whole = new RegExp(`^${cut[1]}[A-Z]${cut[2]}`);
  return charts.filter((c) => whole.test(compact(c.procId)));
}

/** What a plan pins: the origin's diagram and SID chart, then the destination's STAR chart and diagram, in the order they're flown. */
export function planPins(plan: {sid?: {name: string}; star?: {name: string}}, origin: readonly ChartGroup[], dest: readonly ChartGroup[]): ChartRecord[] {
  const out: ChartRecord[] = [];
  const add = (c: ChartRecord | undefined) => {
    if (c && !out.some((o) => pinKey(o) === pinKey(c))) out.push(c);
  };
  add(airportDiagram(origin));
  procedureCharts(origin, /departure/i, plan.sid?.name).forEach(add);
  procedureCharts(dest, /arrival/i, plan.star?.name).forEach(add);
  add(airportDiagram(dest));
  return out;
}

/** Pins in the order pinned, grouped under their airports (an airport comes where its first pin does). */
export function pinsByAirport(pins: readonly Pin[]): {icao: string; pins: Pin[]}[] {
  const out: {icao: string; pins: Pin[]}[] = [];
  for (const p of pins) {
    const group = out.find((g) => g.icao === p.icao);
    if (group) group.pins.push(p);
    else out.push({icao: p.icao, pins: [p]});
  }
  return out;
}
