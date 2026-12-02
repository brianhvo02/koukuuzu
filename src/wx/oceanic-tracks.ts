// Oceanic tracks: the day's organised track systems over the North Atlantic (NAT) and the Pacific
// (PACOTS), as published in the track messages. Each track is a letter or number, a direction, flight
// levels and a routeing of named fixes and coordinates.
//
// Read from FlyCharts' track service, which republishes the FAA's track messages as JSON for both
// oceans and allows a browser to ask. If it can't be reached, VATSIM's natTrak service stands in for
// the North Atlantic alone.

/** Where the tracks are asked for: both oceans, public, no key. */
export const FLYCHARTS_TRACKS_URL = 'https://api.flycharts.app/track';
/** The stand-in for the North Atlantic. */
export const NAT_TRACKS_URL = 'https://nattrak.vatsim.net/api/tracks';

export interface OceanicTrack {
  system: 'NAT' | 'PACOTS';
  /** The track's letter ("A") or number ("14"). */
  id: string;
  direction: 'west' | 'east';
  /** Flight levels, e.g. [340, 350, 360]; empty when the message gives none. */
  levels: number[];
  validFromMs: number;
  validToMs: number;
  /** The routeing as issued, token by token: a fix's name, or a coordinate. */
  route: RoutePoint[];
}

export type RoutePoint = {name: string; lat: number; lon: number} | {name: string; lat?: undefined; lon?: undefined};

/**
 * A coordinate as the track messages write it. North Atlantic: "59/20" is 59°N 020°W, "5930/30"
 * 59°30′N 030°W. Pacific: "49N140W", "32N180E", with minutes as "4930N14000W". Undefined for anything
 * else, which is a named fix.
 */
export function parseCoordinate(token: string): {lat: number; lon: number} | undefined {
  const t = token.trim().toUpperCase();
  const nat = /^(\d{2})(\d{2})?\/(\d{2,3})(\d{2})?$/.exec(t);
  const pac = /^(\d{2})(\d{2})?([NS])(\d{3})(\d{2})?([EW])$/.exec(t);
  const m = nat ?? pac;
  if (!m) return undefined;
  const [latMin, lonMin] = nat ? [Number(m[2] ?? 0), Number(m[4] ?? 0)] : [Number(m[2] ?? 0), Number(m[5] ?? 0)];
  const lat = Number(m[1]) + latMin / 60;
  const lon = Number(nat ? m[3] : m[4]) + lonMin / 60;
  if (lat > 90 || lon > 180 || latMin >= 60 || lonMin >= 60) return undefined;
  // The North Atlantic form is always north and west; the Pacific form says which.
  if (nat) return {lat, lon: -lon};
  return {lat: m[3] === 'S' ? -lat : lat, lon: m[6] === 'W' ? -lon : lon};
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const date = (v: unknown): number => {
  const ms = Date.parse(str(v));
  return Number.isFinite(ms) ? ms : 0;
};
const levelsOf = (v: unknown): number[] => (Array.isArray(v) ? (v as unknown[]).filter((n): n is number => typeof n === 'number' && n > 0).map((ft) => Math.round(ft / 100)) : []);
const routeOf = (tokens: readonly string[]): RoutePoint[] => tokens.map((name) => ({name, ...parseCoordinate(name)})) as RoutePoint[];
const sorted = (tracks: OceanicTrack[]): OceanicTrack[] => tracks.sort((a, b) => a.system.localeCompare(b.system) || a.direction.localeCompare(b.direction) || a.id.localeCompare(b.id, 'en', {numeric: true}));

/** How far ahead a track not yet in force is still shown. */
const AHEAD_MS = 12 * 3_600_000;

/** In force now, or coming into force within twelve hours: the service keeps old messages too. */
export function inForce(track: Pick<OceanicTrack, 'validFromMs' | 'validToMs'>, nowMs: number): boolean {
  // A message without times can't be judged; it is shown rather than dropped.
  if (!track.validFromMs || !track.validToMs) return true;
  return track.validToMs > nowMs && track.validFromMs < nowMs + AHEAD_MS;
}

/** FlyCharts' JSON as tracks: both oceans, those in force (see inForce), with a routeing of at least two points. Never throws. */
export function parseFlyChartsTracks(json: unknown, nowMs: number): OceanicTrack[] {
  if (!Array.isArray(json)) return [];
  const out: OceanicTrack[] = [];
  for (const row of json as unknown[]) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const id = str(r['code']).toUpperCase();
    const system = r['type'] === 'N' ? 'NAT' : r['type'] === 'P' ? 'PACOTS' : undefined;
    const tokens = Array.isArray(r['route']) ? (r['route'] as unknown[]).map(str).filter(Boolean) : [];
    if (!system || !/^[A-Z0-9]{1,3}$/.test(id) || tokens.length < 2) continue;
    const track: OceanicTrack = {system, id, direction: str(r['bound']).toUpperCase() === 'E' ? 'east' : 'west', levels: levelsOf(r['altitudes']), validFromMs: date(r['valid_from']), validToMs: date(r['valid_to']), route: routeOf(tokens)};
    if (inForce(track, nowMs)) out.push(track);
  }
  // The same track can be listed twice (a message reissued): the later validity wins.
  const latest = new Map<string, OceanicTrack>();
  for (const t of out) {
    const key = `${t.system}:${t.direction}:${t.id}`;
    const had = latest.get(key);
    if (!had || t.validFromMs >= had.validFromMs) latest.set(key, t);
  }
  return sorted([...latest.values()]);
}

/** natTrak's JSON as tracks: the North Atlantic's, those marked active with a routeing of at least two points. Never throws. */
export function parseNatTracks(json: unknown): OceanicTrack[] {
  if (!Array.isArray(json)) return [];
  const out: OceanicTrack[] = [];
  for (const row of json as unknown[]) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const id = str(r['identifier']).toUpperCase();
    const tokens = str(r['last_routeing']).split(/\s+/).filter(Boolean);
    if (!/^[A-Z]$/.test(id) || r['active'] === false || tokens.length < 2) continue;
    out.push({system: 'NAT', id, direction: str(r['direction']).toLowerCase() === 'east' ? 'east' : 'west', levels: levelsOf(r['flight_levels']), validFromMs: date(r['valid_from']), validToMs: date(r['valid_to']), route: routeOf(tokens)});
  }
  return sorted(out);
}

/** The named fixes the tracks use, each with a coordinate on its own track to look for it near (a fix's name is not unique worldwide). */
export function namedFixes(tracks: readonly OceanicTrack[]): {name: string; near: {lat: number; lon: number}}[] {
  const out = new Map<string, {name: string; near: {lat: number; lon: number}}>();
  for (const t of tracks) {
    const anchor = t.route.find((p) => p.lat !== undefined);
    // A track made of names alone has no coordinate of its own: the middle of its ocean will do.
    const near = anchor && anchor.lat !== undefined ? {lat: anchor.lat, lon: anchor.lon} : t.system === 'NAT' ? {lat: 52, lon: -35} : {lat: 40, lon: -170};
    for (const p of t.route) if (p.lat === undefined && !out.has(p.name)) out.set(p.name, {name: p.name, near});
  }
  return [...out.values()];
}

export type TrackLine = {track: OceanicTrack; points: {name: string; lat: number; lon: number}[]};

/**
 * Each track as a line: its points in order with the named fixes placed from `fixes`; a fix that isn't
 * found is left out, and tracks left with fewer than two points are dropped. Longitudes run on
 * continuously along a track (past ±180 if need be), so one that crosses the date line is one line
 * rather than a stroke back across the world.
 */
export function trackLines(tracks: readonly OceanicTrack[], fixes: Readonly<Record<string, {lat: number; lon: number} | undefined>>): TrackLine[] {
  return tracks
    .map((track) => {
      const points: TrackLine['points'] = [];
      for (const p of track.route) {
        const at = p.lat !== undefined ? {lat: p.lat, lon: p.lon} : fixes[p.name];
        if (!at) continue;
        const prev = points.at(-1);
        let lon = at.lon;
        if (prev) while (lon - prev.lon > 180) lon -= 360;
        if (prev) while (lon - prev.lon < -180) lon += 360;
        points.push({name: p.name, lat: at.lat, lon});
      }
      return {track, points};
    })
    .filter((l) => l.points.length >= 2);
}

const hhmm = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}Z`;
};

/** What the control says about the tracks shown: for each system and direction, which tracks, when valid and at which levels. */
export function tracksSummary(tracks: readonly OceanicTrack[]): string {
  if (tracks.length === 0) return 'No tracks in force';
  const parts: string[] = [];
  for (const system of ['NAT', 'PACOTS'] as const) {
    const groups = (['west', 'east'] as const).flatMap((dir) => {
      const some = tracks.filter((t) => t.system === system && t.direction === dir);
      if (!some.length) return [];
      const first = some[0]!;
      const levels = [...new Set(some.flatMap((t) => t.levels))].sort((a, b) => a - b);
      // One window when the group shares it; tracks of one direction can be issued in separate messages with different times.
      const same = some.every((t) => t.validFromMs === first.validFromMs && t.validToMs === first.validToMs);
      const valid = !same ? ', times vary' : first.validFromMs && first.validToMs ? `, ${hhmm(first.validFromMs)} to ${hhmm(first.validToMs)}` : '';
      const fl = levels.length > 1 ? `, FL${levels[0]} to FL${levels.at(-1)}` : levels.length ? `, FL${levels[0]}` : '';
      return [`${some.map((t) => t.id).join(' ')} ${dir}bound${valid}${fl}`];
    });
    if (groups.length) parts.push(`${system} ${groups.join('; ')}`);
  }
  return parts.join('. ');
}
