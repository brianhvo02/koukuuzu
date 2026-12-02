// The chart NOTAMs Jeppesen ships with the charts: notams.dbf for the terminal charts and
// vfrntms.dbf for the VFR charts, each with its text in a memo file (.dbt). A row is one
// NOTAM: the airport (F5_6) or, for the country-wide ones (CNT_TYPE "Gen Tmnl"), only the
// country (J5_3); when it's in force (EFF_DATE, END_DATE, UFN until further notice, WIE with
// immediate effect, TEMPO temporary); and the memo block of its text (TEXT).

export interface ChartNotam {
  text: string;
  /** Index numbers of the charts it names, in brackets at its start or in its text. */
  charts: string[];
  /** YYYY-MM-DD. */
  from?: string;
  until?: string;
  untilFurtherNotice: boolean;
  immediate: boolean;
  temporary: boolean;
  source: 'terminal' | 'vfr';
}

export interface NotamIndex {
  byAirport: Map<string, ChartNotam[]>;
  /** Country-wide NOTAMs, by three-letter country code. */
  byCountry: Map<string, ChartNotam[]>;
}

/** Index numbers in brackets: "(10-3F)", "(12-1/12-2)", "AIRPORT (20-9), PARKING STANDS (20-9B)". */
export function chartRefs(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\((\d{2}-\d+[A-Z0-9]*(?:\s*[/,&]\s*\d{2}-\d+[A-Z0-9]*)*)\)/g)) {
    for (const ref of m[1]!.split(/\s*[/,&]\s*/)) if (!out.includes(ref)) out.push(ref);
  }
  return out;
}

const isoDate = (yyyymmdd: string | undefined) => (yyyymmdd && /^\d{8}$/.test(yyyymmdd) ? `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6)}` : undefined);

export function buildNotams(rows: readonly Record<string, string>[], memo: {read(block: number): string}, source: ChartNotam['source'], into: NotamIndex = {byAirport: new Map(), byCountry: new Map()}): NotamIndex {
  for (const r of rows) {
    const text = memo.read(Number(r['TEXT']));
    if (!text) continue;
    const notam: ChartNotam = {text, charts: chartRefs(text), untilFurtherNotice: r['UFN'] === 'T', immediate: r['WIE'] === 'T', temporary: r['TEMPO'] === 'T', source};
    const from = isoDate(r['EFF_DATE']);
    const until = isoDate(r['END_DATE']);
    if (from) notam.from = from;
    if (until) notam.until = until;
    const airport = (r['F5_6'] ?? '').toUpperCase();
    const [map, key] = r['CNT_TYPE'] === 'Gen Tmnl' || !airport ? [into.byCountry, (r['J5_3'] ?? '').toUpperCase()] : [into.byAirport, airport];
    if (!key) continue;
    const list = map.get(key) ?? [];
    list.push(notam);
    map.set(key, list);
  }
  return into;
}

/** The NOTAMs still in force on `today` (YYYY-MM-DD): those without an end date or ending today or later. */
export function currentNotams(notams: readonly ChartNotam[], today: string): ChartNotam[] {
  return notams.filter((n) => !n.until || n.until >= today);
}

const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'});

/** When a NOTAM is in force, as a sentence: "From 28 Jun 2026, until further notice. Temporary." */
export function notamValidity(n: ChartNotam): string {
  const parts = [n.from ? `From ${day(n.from)}` : n.immediate ? 'With immediate effect' : '', n.until ? `until ${day(n.until)}` : n.untilFurtherNotice ? 'until further notice' : ''].filter(Boolean);
  const when = parts.join(', ');
  const sentence = when ? `${when[0]!.toUpperCase()}${when.slice(1)}.` : '';
  return [sentence, n.temporary ? 'Temporary.' : ''].filter(Boolean).join(' ');
}
