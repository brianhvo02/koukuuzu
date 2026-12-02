// Reads SimBrief's OFP JSON (xml.fetcher.php?json=1) into a Briefing. SimBrief's JSON is its XML turned into
// JSON: every value is a string, an empty value is `{}`, and a one-element list may arrive as a bare object.
// This is the only module that reads that shape.

import type {FmsPoint, FmsPlan} from 'kyouyuu/fms';
import type {BriefAirport, BriefAlternate, Briefing, NavlogFix, StepClimb} from './briefing.ts';

type Obj = Record<string, unknown>;

// SimBrief's own `type` for each fix, since NavlogFix.kind has no vor/ndb but the plan's points do.
const sourceType = new WeakMap<NavlogFix, string | undefined>();

function obj(v: unknown): Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : {};
}

// A number, or undefined for `{}`, '' and anything non-finite.
function num(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v !== 'string' || v.trim() === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

// A non-empty string, or undefined.
function str(v: unknown): string | undefined {
  if (typeof v === 'string') return v.trim() === '' ? undefined : v;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return undefined;
}

// An object where a list is expected becomes a one-item list; `{}`, '' and the rest become [].
function list(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (typeof v === 'object' && v !== null && Object.keys(v).length > 0) return [v];
  return [];
}

function ms(v: unknown): number | undefined {
  const n = num(v);
  return n === undefined ? undefined : n * 1000;
}

function compact<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k];
  return o;
}

/** `KSFO/0360/53N140W/0380` as `[{at: 'KSFO', fl: 360}, {at: '53N140W', fl: 380}]`. */
export function parseStepClimbs(s: string): StepClimb[] {
  const parts = s.split('/').map((p) => p.trim());
  const out: StepClimb[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const fl = num(parts[i + 1]);
    if (parts[i] !== '' && fl !== undefined) out.push({at: parts[i], fl});
  }
  return out;
}

function phase(stage: unknown): NavlogFix['phase'] {
  switch (str(stage)) {
    case 'CLB': return 'climb';
    case 'CRZ': return 'cruise';
    case 'DSC': return 'descent';
    default: return undefined;
  }
}

function fixKind(type: string | undefined, ident: string): NavlogFix['kind'] {
  switch (type) {
    case 'wpt': return 'fix';
    case 'vor': return 'fix';
    case 'ndb': return 'fix';
    case 'apt': return 'airport';
    case 'ltlg': return ident === 'TOC' ? 'toc' : ident === 'TOD' ? 'tod' : 'latlon';
    default: return 'latlon';
  }
}

function navFix(raw: unknown): NavlogFix | undefined {
  const f = obj(raw);
  const lat = num(f.pos_lat);
  const lon = num(f.pos_long);
  const ident = str(f.ident);
  if (lat === undefined || lon === undefined || ident === undefined) return undefined;
  const levels: NonNullable<NavlogFix['windsAloft']> = [];
  for (const l of list(obj(f.wind_data).level)) {
    const o = obj(l);
    const altitudeFt = num(o.altitude);
    if (altitudeFt !== undefined) levels.push(compact({altitudeFt, dirDeg: num(o.wind_dir), kt: num(o.wind_spd), oatC: num(o.oat)}));
  }
  const fix = compact<NavlogFix>({
    ident, name: str(f.name), kind: fixKind(str(f.type), ident), lat, lon,
    via: str(f.via_airway), procedure: f.is_sid_star === undefined ? undefined : str(f.is_sid_star) === '1',
    phase: phase(f.stage), legNm: num(f.distance),
    trackTrue: num(f.track_true), trackMag: num(f.track_mag), headingTrue: num(f.heading_true), headingMag: num(f.heading_mag),
    altitudeFt: num(f.altitude_feet), iasKt: num(f.ind_airspeed), tasKt: num(f.true_airspeed), mach: num(f.mach), gsKt: num(f.groundspeed),
    windDirDeg: num(f.wind_dir), windKt: num(f.wind_spd), windComponentKt: num(f.wind_component),
    oatC: num(f.oat), isaDevC: num(f.oat_isa_dev), legS: num(f.time_leg), totalS: num(f.time_total),
    fuelFlow: num(f.fuel_flow), legFuel: num(f.fuel_leg), fuelUsed: num(f.fuel_totalused),
    fuelMinOnboard: num(f.fuel_min_onboard), fuelPlanOnboard: num(f.fuel_plan_onboard),
    fir: str(f.fir), moraFt: num(f.mora), tropopauseFt: num(f.tropopause_feet), shear: num(f.shear),
    windsAloft: levels.length > 0 ? levels : undefined,
  });
  sourceType.set(fix, str(f.type));
  return fix;
}

function navFixes(v: unknown): NavlogFix[] {
  return list(obj(v).fix).map(navFix).filter((f): f is NavlogFix => f !== undefined);
}

// SimBrief gives the transition level in feet ('18000'); the briefing holds it as a flight level (180).
function feetToFl(ft: number | undefined): number | undefined {
  return ft === undefined ? undefined : ft / 100;
}

function airport(raw: unknown): BriefAirport | undefined {
  const a = obj(raw);
  const icao = str(a.icao_code);
  const lat = num(a.pos_lat);
  const lon = num(a.pos_long);
  if (icao === undefined || lat === undefined || lon === undefined) return undefined;
  return compact<BriefAirport>({
    icao, name: str(a.name), runway: str(a.plan_rwy), elevationFt: num(a.elevation), transAltFt: num(a.trans_alt),
    transLevelFl: feetToFl(num(a.trans_level)), lat, lon, metar: str(a.metar), taf: str(a.taf),
  });
}

function alternates(o: Obj): BriefAlternate[] {
  const logs = list(o.alternate_navlog);
  const out: BriefAlternate[] = [];
  list(o.alternate).forEach((raw, i) => {
    const a = airport(raw);
    if (a === undefined) return;
    const r = obj(raw);
    // Pair by ICAO when the log names one, else by position.
    const log = logs.find((l) => str(obj(l).icao_code) === a.icao) ?? (logs.length === list(o.alternate).length ? logs[i] : undefined);
    const navlog = log === undefined ? [] : navFixes(log);
    out.push(compact<BriefAlternate>({
      ...a, route: str(r.route), distanceNm: num(r.distance), fuel: num(r.burn), timeS: num(r.time_enroute),
      navlog: navlog.length > 0 ? navlog : undefined,
    }));
  });
  return out;
}

function limit(planned: unknown, max: unknown): {planned: number; max?: number} | undefined {
  const p = num(planned);
  return p === undefined ? undefined : compact({planned: p, max: num(max)});
}

function pointKind(f: NavlogFix): FmsPoint['kind'] {
  if (f.kind === 'airport') return 'airport';
  const t = sourceType.get(f);
  return t === 'vor' || t === 'ndb' ? t : 'fix';
}

function buildPlan(origin: BriefAirport, dest: BriefAirport, fixes: NavlogFix[], g: Obj, airac: string | undefined): FmsPlan {
  // The log ends with the destination (and in principle may start with the origin); the plan adds both itself.
  const last = fixes[fixes.length - 1];
  const first = fixes[0];
  const en = fixes.filter((f) => f.kind !== 'toc' && f.kind !== 'tod' && !(f === last && f.kind === 'airport' && f.ident === dest.icao) && !(f === first && f.kind === 'airport' && f.ident === origin.icao));
  const points: FmsPoint[] = [
    {ident: origin.icao, kind: 'airport', lat: origin.lat, lon: origin.lon, via: 'ADEP', altitudeFt: origin.elevationFt ?? 0},
    ...en.map((f) => ({
      ident: f.ident, kind: pointKind(f), lat: f.lat, lon: f.lon,
      via: f.via === undefined || f.via === 'DCT' ? 'DRCT' : f.via, altitudeFt: f.altitudeFt ?? 0,
    })),
    {ident: dest.icao, kind: 'airport', lat: dest.lat, lon: dest.lon, via: 'ADES', altitudeFt: dest.elevationFt ?? 0},
  ];
  const top = Math.max(...points.map((p) => p.altitudeFt));
  const sidName = str(g.sid_ident);
  const starName = str(g.star_ident);
  return compact<FmsPlan>({
    origin: origin.icao, dest: dest.icao, cycle: airac,
    departureRunway: origin.runway, arrivalRunway: dest.runway,
    sid: sidName === undefined ? undefined : compact({name: sidName, runway: origin.runway, transition: str(g.sid_trans)}),
    star: starName === undefined ? undefined : compact({name: starName, runway: dest.runway, transition: str(g.star_trans)}),
    points, airports: origin.icao === dest.icao ? [origin.icao] : [origin.icao, dest.icao],
    cruiseAltitudeFt: top > 0 ? top : undefined,
  });
}

/** SimBrief's OFP JSON as a briefing, or the reason it is not one. Never throws. */
export function fromSimbrief(json: unknown): Briefing | {error: string} {
  try {
    if (typeof json !== 'object' || json === null) return {error: 'SimBrief sent nothing readable'};
    const j = json as Obj;
    const status = str(obj(j.fetch).status);
    if (status !== undefined && status !== 'Success') return {error: status};
    const fixes = navFixes(j.navlog);
    if (fixes.length === 0) return {error: 'SimBrief sent no flight plan (the navigation log is empty)'};
    const origin = airport(j.origin);
    const dest = airport(j.destination);
    if (origin === undefined || dest === undefined) return {error: 'SimBrief sent no origin or destination airport'};

    const params = obj(j.params);
    const g = obj(j.general);
    const fuel = obj(j.fuel);
    const w = obj(j.weights);
    const t = obj(j.times);
    const ac = obj(j.aircraft);
    const airac = str(params.airac);
    const aircraftIcao = str(ac.icaocode);
    const sched = compact({out: ms(t.sched_out), off: ms(t.sched_off), on: ms(t.sched_on), in: ms(t.sched_in)});
    const extras = list(obj(j.fuel_extra).bucket).flatMap((b) => {
      const o = obj(b);
      const label = str(o.label);
      const f = num(o.fuel);
      return label !== undefined && f !== undefined ? [{label, fuel: f}] : [];
    });
    const acName = str(ac.name);
    const factor = str(ac.fuelfactor);
    const fuelModel = acName === undefined ? undefined : factor === undefined ? acName : `${acName} (fuel factor ${factor})`;
    const units = str(params.units)?.toLowerCase().startsWith('k') ? 'kg' : 'lb';
    const html = str(obj(j.text).plan_html);
    const files = obj(j.files);
    const pdfLink = str(obj(files.pdf).link);
    const pdfDir = str(files.directory);
    // Without its directory the link would be relative to Kōkūzu, so there is none.
    const pdfUrl = pdfLink === undefined || pdfDir === undefined ? undefined : pdfDir + pdfLink;

    return compact<Briefing>({
      version: 1,
      source: compact({kind: 'simbrief' as const, generatedAt: ms(params.time_generated), airac, id: str(params.request_id)}),
      basis: compact({fuelModel, windsSource: 'SimBrief'}),
      plan: buildPlan(origin, dest, fixes, g, airac),
      units,
      aircraft: aircraftIcao === undefined ? undefined : compact({icao: aircraftIcao, name: str(ac.name), registration: str(ac.reg)}),
      callsign: str(obj(j.atc).callsign),
      origin, dest, alternates: alternates(j),
      passengers: num(g.passengers),
      cruise: compact({
        initialFl: num(g.initial_altitude) === undefined ? undefined : num(g.initial_altitude)! / 100,
        mach: num(g.cruise_mach), tasKt: num(g.cruise_tas), costIndex: str(g.costindex),
        steps: parseStepClimbs(str(g.stepclimb_string) ?? ''),
      }),
      distances: compact({routeNm: num(g.route_distance), airNm: num(g.air_distance), gcNm: num(g.gc_distance)}),
      avgWind: compact({componentKt: num(g.avg_wind_comp), dirDeg: num(g.avg_wind_dir), speedKt: num(g.avg_wind_spd), isaDevC: num(g.avg_temp_dev)}),
      fuel: compact({
        taxi: num(fuel.taxi), trip: num(fuel.enroute_burn), contingency: num(fuel.contingency), alternate: num(fuel.alternate_burn),
        finalReserve: num(fuel.reserve), etops: num(fuel.etops), extra: num(fuel.extra), extras: extras.length > 0 ? extras : undefined,
        minTakeoff: num(fuel.min_takeoff), takeoff: num(fuel.plan_takeoff), block: num(fuel.plan_ramp), landing: num(fuel.plan_landing),
        maxTanks: num(fuel.max_tanks), avgFlowPerHour: num(fuel.avg_fuel_flow),
      }),
      weights: compact({
        oew: num(w.oew), payload: num(w.payload), pax: num(w.pax_count), cargo: num(w.cargo),
        zfw: limit(w.est_zfw, w.max_zfw), tow: limit(w.est_tow, w.max_tow), ldw: limit(w.est_ldw, w.max_ldw), ramp: num(w.est_ramp),
      }),
      times: compact({
        out: ms(t.est_out), off: ms(t.est_off), on: ms(t.est_on), in: ms(t.est_in),
        sched: Object.keys(sched).length > 0 ? sched : undefined,
        enrouteS: num(t.est_time_enroute), blockS: num(t.est_block), taxiOutS: num(t.taxi_out), taxiInS: num(t.taxi_in),
        enduranceS: num(t.endurance), originUtcOffsetH: num(t.orig_timezone), destUtcOffsetH: num(t.dest_timezone),
      }),
      navlog: fixes,
      atcFlightPlan: str(obj(j.atc).flightplan_text),
      document: html === undefined && pdfUrl === undefined ? undefined : compact({html, pdfUrl}),
    });
  } catch {
    return {error: 'SimBrief sent something this page could not read'};
  }
}

export const SIMBRIEF_URL = 'https://www.simbrief.com/api/xml.fetcher.php';

/** The request for a pilot's latest OFP as JSON: all digits is a Pilot ID, anything else a username. */
export function simbriefUrl(id: string): string {
  const who = id.trim();
  const param = /^\d+$/.test(who) ? 'userid' : 'username';
  return `${SIMBRIEF_URL}?${param}=${encodeURIComponent(who)}&json=1`;
}

/** Fetch the latest OFP. Never rejects; SimBrief answers an unknown user with HTTP 400 and JSON, so the body is read whatever the status. */
export async function fetchSimbrief(id: string, fetchFn: typeof fetch = fetch): Promise<Briefing | {error: string}> {
  let res: Response;
  try {
    res = await fetchFn(simbriefUrl(id));
  } catch {
    return {error: "Couldn't reach SimBrief."};
  }
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    return {error: "SimBrief's answer couldn't be read."};
  }
  return fromSimbrief(json);
}
