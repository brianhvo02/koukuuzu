// The VATSIM data feed (v3) as an OnlineSnapshot. Read defensively; never throws. Only callsign-level facts are copied,
// field by field: members' names, ids (cid), ratings and the server never leave this file.

import type {FlightPlanSummary, OnlineAircraft, OnlineSnapshot, OnlineStation, StationKind} from './model.ts';

export const VATSIM_DATA_URL = 'https://data.vatsim.net/v3/vatsim-data.json';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/** Facility 0 is an observer and is left out. */
const KINDS: Record<number, StationKind> = {1: 'fss', 2: 'del', 3: 'gnd', 4: 'twr', 5: 'app', 6: 'ctr'};

function planOf(v: unknown): FlightPlanSummary | undefined {
  if (!isObj(v)) return undefined;
  const plan: FlightPlanSummary = {};
  const type = str(v['aircraft_short']);
  const from = str(v['departure']);
  const to = str(v['arrival']);
  const alternate = str(v['alternate']);
  const level = str(v['altitude']);
  const route = str(v['route']);
  if (type) plan.type = type;
  if (from) plan.from = from;
  if (to) plan.to = to;
  if (alternate) plan.alternate = alternate;
  if (level) plan.level = level;
  if (route) plan.route = route;
  if (v['flight_rules'] === 'I') plan.rules = 'IFR';
  else if (v['flight_rules'] === 'V') plan.rules = 'VFR';
  return Object.keys(plan).length ? plan : undefined;
}

function aircraftOf(p: unknown): OnlineAircraft | undefined {
  if (!isObj(p)) return undefined;
  const callsign = str(p['callsign']);
  const lat = num(p['latitude']);
  const lon = num(p['longitude']);
  if (!callsign || lat === undefined || lon === undefined) return undefined;
  const out: OnlineAircraft = {callsign, lat, lon, altitudeFt: num(p['altitude']) ?? 0, groundspeedKt: num(p['groundspeed']) ?? 0, headingDeg: num(p['heading']) ?? 0};
  const squawk = str(p['transponder']);
  if (squawk) out.squawk = squawk;
  const plan = planOf(p['flight_plan']);
  if (plan) out.plan = plan;
  return out;
}

function stationOf(c: unknown, isAtis: boolean): OnlineStation | undefined {
  if (!isObj(c)) return undefined;
  const callsign = str(c['callsign']);
  const frequency = str(c['frequency']);
  const facility = num(c['facility']);
  if (!callsign || !frequency) return undefined;
  const kind = isAtis ? 'atis' : facility === undefined ? undefined : KINDS[facility];
  if (!kind) return undefined;
  const out: OnlineStation = {callsign, kind, frequency};
  if (isAtis) {
    // Only an ATIS keeps its text: a controller's info lines often carry the member's name.
    const lines = Array.isArray(c['text_atis']) ? c['text_atis'].filter((l): l is string => typeof l === 'string') : [];
    const text = lines.length ? lines.join(' ') : undefined;
    if (text) out.text = text;
    const letter = str(c['atis_code']) ?? text?.match(/INFORMATION\s+([A-Z])\b/i)?.[1]?.toUpperCase();
    if (letter) out.atisLetter = letter;
  }
  return out;
}

/** The feed as a snapshot; undefined when it is not a feed (no usable update time). */
export function parseVatsim(json: unknown): OnlineSnapshot | undefined {
  if (!isObj(json) || !isObj(json['general'])) return undefined;
  const stamp = json['general']['update_timestamp'];
  const at = typeof stamp === 'string' ? Date.parse(stamp.replace(/(\.\d{3})\d+/, '$1')) : NaN;
  if (!Number.isFinite(at)) return undefined;
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  const aircraft = list(json['pilots']).map(aircraftOf).filter((a): a is OnlineAircraft => a !== undefined);
  const stations = [
    ...list(json['controllers']).map((c) => stationOf(c, false)),
    ...list(json['atis']).map((c) => stationOf(c, true)),
  ].filter((s): s is OnlineStation => s !== undefined);
  return {network: 'vatsim', at, aircraft, stations};
}
