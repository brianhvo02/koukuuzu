// Airport weather: the latest METAR and TAF for one airport, as NOAA's Aviation Weather Center gives
// them (through the app's own /wx relay), and the wind's components along each runway.

export interface AirportWx {
  /** The METAR as issued. */
  metar: string;
  /** When it was observed, ms since the epoch. */
  observedMs: number;
  /** The TAF as issued, when the airport has one. */
  taf?: string;
  /** VFR, MVFR, IFR or LIFR, when NOAA gives it. */
  category?: string;
  /** The surface wind, when the METAR reports one. Direction is degrees true, or 'VRB'. */
  wind?: {dirDeg: number | 'VRB'; speedKt: number; gustKt?: number};
  /** The altimeter setting (QNH) in hPa, when the METAR reports one. */
  qnhHpa?: number;
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);

/** NOAA's JSON for one airport as an AirportWx, or null when it holds no report. Never throws. */
export function parseAirportWx(json: unknown): AirportWx | null {
  const row = Array.isArray(json) ? (json[0] as Record<string, unknown> | undefined) : undefined;
  if (!row || typeof row !== 'object') return null;
  const metar = str(row['rawOb']);
  const obs = num(row['obsTime']);
  if (!metar || obs === undefined) return null;
  const out: AirportWx = {metar, observedMs: obs * 1000};
  const taf = str(row['rawTaf']);
  if (taf) out.taf = taf;
  const category = str(row['fltCat']);
  if (category) out.category = category;
  const speed = num(row['wspd']);
  const dir = row['wdir'] === 'VRB' ? 'VRB' : num(row['wdir']);
  if (speed !== undefined && dir !== undefined) {
    out.wind = {dirDeg: dir, speedKt: speed};
    const gust = num(row['wgst']);
    if (gust !== undefined) out.wind.gustKt = gust;
  }
  const altim = num(row['altim']);
  // A plausible sea-level pressure only: this can be set on the aircraft's altimeter.
  if (altim !== undefined && altim >= 850 && altim <= 1100) out.qnhHpa = altim;
  return out;
}

/** A TAF with each change group (FM, BECMG, TEMPO, PROB) on its own line, as it is printed. */
export function tafLines(taf: string): string[] {
  return taf
    .replace(/\s+/g, ' ')
    .replace(/ (?=(FM\d{6}|BECMG|TEMPO|PROB\d{2})\b)/g, '\n')
    // "PROB30 TEMPO" is one group, not two.
    .replace(/(PROB\d{2})\n(TEMPO)/g, '$1 $2')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

export interface RunwayWind {
  ident: string;
  /** Along the runway, kt: positive is a headwind, negative a tailwind. */
  headKt: number;
  /** Across it, kt, never negative; `from` says which side it comes from. */
  crossKt: number;
  from: 'left' | 'right' | 'none';
}

const RAD = Math.PI / 180;

/** The wind's components on a runway end flown on `trueBearing`. METAR winds are degrees true, so no variation is involved. */
export function runwayWind(ident: string, trueBearing: number, windDirDeg: number, speedKt: number): RunwayWind {
  // The angle from the runway's heading round to where the wind comes from, in (−180, 180].
  const off = ((((windDirDeg - trueBearing) % 360) + 540) % 360) - 180;
  const headKt = speedKt * Math.cos(off * RAD);
  const cross = speedKt * Math.sin(off * RAD);
  const crossKt = Math.abs(cross);
  return {ident, headKt, crossKt, from: crossKt < 0.5 ? 'none' : cross > 0 ? 'right' : 'left'};
}

/** Every runway end's components for a wind, best headwind first. Empty when the direction is variable or it is calm. */
export function runwayWinds(ends: readonly {ident: string; trueBearing: number}[], wind: AirportWx['wind']): RunwayWind[] {
  if (!wind || wind.dirDeg === 'VRB' || wind.speedKt <= 0) return [];
  const dir = wind.dirDeg;
  return ends.map((e) => runwayWind(e.ident, e.trueBearing, dir, wind.speedKt)).sort((a, b) => b.headKt - a.headKt);
}

/** "14 min ago", "2 h 5 min ago": how old an observation is. */
export function ageText(observedMs: number, nowMs: number): string {
  const min = Math.max(0, Math.round((nowMs - observedMs) / 60000));
  if (min < 60) return `${min} min ago`;
  return `${Math.floor(min / 60)} h ${min % 60} min ago`;
}
