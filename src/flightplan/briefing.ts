// The briefing format: a source-neutral flight briefing (SimBrief now, Kouro later). JSON-serialisable.
// Optional is the rule: any source may leave a field out, and the view shows what is there. Units are never
// converted: fuel and weights are in `Briefing.units`, and each source writes its own.

import type {FmsPlan} from 'kyouyuu/fms';

/** A planned value against its limit, in the briefing's `units`. */
export interface Limit {
  /** The planned weight. */
  planned: number;
  /** The structural or certified maximum. */
  max?: number;
}

/** "At fix `at`, climb to flight level `fl`". The first entry is the initial level at the origin. */
export interface StepClimb {
  /** Fix ident (or lat/lon string) where the climb begins. */
  at: string;
  /** Flight level (hundreds of feet, so 360 is FL360). */
  fl: number;
}

/** One row of the navigation log. */
export interface NavlogFix {
  ident: string;
  /** Long name of the fix. */
  name?: string;
  kind: 'fix' | 'airport' | 'toc' | 'tod' | 'latlon';
  /** Degrees, north positive. */
  lat: number;
  /** Degrees, east positive. */
  lon: number;
  /** Airway or procedure the leg to this fix follows. */
  via?: string;
  /** True when the fix belongs to a SID or STAR. */
  procedure?: boolean;
  phase?: 'climb' | 'cruise' | 'descent';
  /** Leg length in nautical miles. */
  legNm?: number;
  /** Degrees. */
  trackTrue?: number;
  trackMag?: number;
  headingTrue?: number;
  headingMag?: number;
  altitudeFt?: number;
  /** Knots. */
  iasKt?: number;
  tasKt?: number;
  /** Mach number (0.85, not 85). */
  mach?: number;
  /** Ground speed in knots. */
  gsKt?: number;
  /** Wind direction in degrees true, the way it blows from. */
  windDirDeg?: number;
  windKt?: number;
  /** Headwind negative, tailwind positive, knots. */
  windComponentKt?: number;
  /** Outside air temperature, Celsius. */
  oatC?: number;
  /** Deviation from ISA, Celsius. */
  isaDevC?: number;
  /** Leg time in seconds. */
  legS?: number;
  /** Elapsed time from departure in seconds. */
  totalS?: number;
  /** Fuel flow per hour, in the briefing's units. */
  fuelFlow?: number;
  /** Fuel burned on this leg, in the briefing's units. */
  legFuel?: number;
  /** Fuel burned so far, in the briefing's units. */
  fuelUsed?: number;
  /** Minimum fuel on board at this fix, in the briefing's units. */
  fuelMinOnboard?: number;
  /** Planned fuel on board at this fix, in the briefing's units. */
  fuelPlanOnboard?: number;
  /** FIR identifier. */
  fir?: string;
  /** Minimum off-route altitude, feet. */
  moraFt?: number;
  tropopauseFt?: number;
  /** Wind shear, as the source gives it. */
  shear?: number;
  /** The forecast at each level over the fix. */
  windsAloft?: {altitudeFt: number; dirDeg?: number; kt?: number; oatC?: number}[];
}

/** An airport in a briefing. */
export interface BriefAirport {
  icao: string;
  name?: string;
  /** Planned runway ident. */
  runway?: string;
  elevationFt?: number;
  /** Transition altitude, feet. */
  transAltFt?: number;
  /** Transition level, flight level (hundreds of feet). */
  transLevelFl?: number;
  lat: number;
  lon: number;
  /** METAR text as it stood when the plan was made. */
  metar?: string;
  /** TAF text as it stood when the plan was made. */
  taf?: string;
}

/** An alternate: an airport plus how to get there. */
export interface BriefAlternate extends BriefAirport {
  /** Route text; "DCT" is allowed. */
  route?: string;
  distanceNm?: number;
  /** Fuel to fly there, in the briefing's units. */
  fuel?: number;
  /** Flight time in seconds. */
  timeS?: number;
  navlog?: NavlogFix[];
}

export interface Briefing {
  version: 1;
  source: {
    kind: 'simbrief' | 'kouro';
    /** Unix ms. */
    generatedAt?: number;
    /** AIRAC cycle, such as "2611". */
    airac?: string;
    /** The source's own id for the plan. */
    id?: string;
  };
  /** What the plan was computed from, shown as given. */
  basis?: {fuelModel?: string; windsSource?: string; windsRun?: string; confidence?: string};
  /** The route, exactly what Kōkūzu already flies (kyouyuu/fms). */
  plan: FmsPlan;
  /** Fuel and weights are in this unit. */
  units: 'lb' | 'kg';
  aircraft?: {icao: string; name?: string; registration?: string};
  callsign?: string;
  origin: BriefAirport;
  dest: BriefAirport;
  /** SimBrief allows several; empty when none. */
  alternates: BriefAlternate[];
  passengers?: number;
  cruise: {
    /** Flight level (hundreds of feet). */
    initialFl?: number;
    mach?: number;
    tasKt?: number;
    costIndex?: string;
    steps: StepClimb[];
  };
  /** Nautical miles. */
  distances?: {routeNm?: number; airNm?: number; gcNm?: number};
  avgWind?: {componentKt?: number; dirDeg?: number; speedKt?: number; isaDevC?: number};
  /** All values in `units`. */
  fuel: {
    taxi?: number;
    trip?: number;
    contingency?: number;
    alternate?: number;
    /** SimBrief's `reserve`. */
    finalReserve?: number;
    etops?: number;
    extra?: number;
    extras?: {label: string; fuel: number}[];
    minTakeoff?: number;
    takeoff?: number;
    block?: number;
    landing?: number;
    maxTanks?: number;
    /** Average fuel flow per hour. */
    avgFlowPerHour?: number;
  };
  /** All values in `units`. */
  weights: {oew?: number; payload?: number; pax?: number; cargo?: number; zfw?: Limit; tow?: Limit; ldw?: Limit; ramp?: number};
  times: {
    /** Planned, Unix ms. `off` is take-off. */
    out?: number;
    off?: number;
    on?: number;
    in?: number;
    /** Scheduled times, Unix ms. */
    sched?: {out?: number; off?: number; on?: number; in?: number};
    /** Durations in seconds. */
    enrouteS?: number;
    blockS?: number;
    taxiOutS?: number;
    taxiInS?: number;
    enduranceS?: number;
    /** Local time offsets from UTC, hours. */
    originUtcOffsetH?: number;
    destUtcOffsetH?: number;
  };
  navlog: NavlogFix[];
  /** ICAO FPL text. */
  atcFlightPlan?: string;
  /** The source's own printed OFP (SimBrief only): HTML, and the PDF's URL. */
  document?: {html?: string; pdfUrl?: string};
}

function finite(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

// A shape check: a stored plan survives a reload without re-reading the .fms. Each point must carry
// finite lat/lon (a hand-edited store with an empty point would otherwise project to a NaN view).
export function isPlan(v: unknown): v is FmsPlan {
  if (typeof v !== 'object' || v === null) return false;
  const p = v as Record<string, unknown>;
  if (typeof p.origin !== 'string' || typeof p.dest !== 'string' || !Array.isArray(p.points) || !Array.isArray(p.airports)) return false;
  if (!p.airports.every((a) => typeof a === 'string')) return false;
  return p.points.every((pt) => {
    if (typeof pt !== 'object' || pt === null) return false;
    const q = pt as Record<string, unknown>;
    return typeof q.ident === 'string' && finite(q.lat) && finite(q.lon);
  });
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function isLatLon(v: unknown): boolean {
  if (typeof v !== 'object' || v === null) return false;
  const q = v as Record<string, unknown>;
  return finite(q.lat) && finite(q.lon);
}

// A shape check for a stored briefing, in the spirit of isPlan: the structure the view relies on,
// not every optional field.
export function isBriefing(v: unknown): v is Briefing {
  if (typeof v !== 'object' || v === null) return false;
  const b = v as Record<string, unknown>;
  if (b.version !== 1 || !isPlan(b.plan)) return false;
  if (!isObject(b.source) || (b.source.kind !== 'simbrief' && b.source.kind !== 'kouro')) return false;
  if (b.units !== 'lb' && b.units !== 'kg') return false;
  if (!isLatLon(b.origin) || !isLatLon(b.dest)) return false;
  if (typeof (b.origin as Record<string, unknown>).icao !== 'string' || typeof (b.dest as Record<string, unknown>).icao !== 'string') return false;
  if (!isObject(b.cruise) || !Array.isArray(b.cruise.steps)) return false;
  if (!b.cruise.steps.every((s) => isObject(s) && finite(s.fl) && typeof s.at === 'string')) return false;
  if (!isObject(b.fuel) || !isObject(b.weights) || !isObject(b.times)) return false;
  if (b.fuel.extras !== undefined && !Array.isArray(b.fuel.extras)) return false;
  if (!Array.isArray(b.alternates) || !Array.isArray(b.navlog)) return false;
  if (!b.alternates.every((a) => isLatLon(a) && typeof (a as Record<string, unknown>).icao === 'string')) return false;
  return b.navlog.every((f) => isLatLon(f) && ((f as Record<string, unknown>).windsAloft === undefined || Array.isArray((f as Record<string, unknown>).windsAloft)));
}

// A copy without the printed OFP's HTML (the bulky part), for saving when storage refuses the whole briefing.
// The PDF link stays.
export function withoutDocumentHtml(b: Briefing): Briefing {
  if (!b.document) return b;
  const {html: _html, ...rest} = b.document;
  return {...b, document: rest};
}
