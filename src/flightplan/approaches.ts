import type {ChartGroup, ChartRecord} from '../catalog/catalog.ts';

function normalizeRunway(runway: string): string {
  return runway.trim().toUpperCase().replace(/^RWY?\s*/, '');
}

/** True when procId names the runway designator (full token, so 28 does not match 28R). */
export function procServesRunway(procId: string, runway: string): boolean {
  const want = normalizeRunway(runway);
  if (!want) return false;
  const tokens = procId.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  return tokens.some((token) => normalizeRunway(token) === want);
}

/** Approach-category charts in catalog order; with a runway, the charts serving it come first. */
export function approachCharts(groups: ChartGroup[], runway?: string): ChartRecord[] {
  const charts = groups.filter((group) => /approach/i.test(group.category)).flatMap((group) => group.charts);
  if (!runway) return charts;
  const served = charts.filter((c) => procServesRunway(c.procId, runway));
  const rest = charts.filter((c) => !procServesRunway(c.procId, runway));
  return [...served, ...rest];
}
