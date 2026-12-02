// The network-neutral picture of online flying: traffic and air traffic control, whichever network it came from.
// Nothing about the people behind a callsign (names, ids, ratings, servers) is kept here.

export type StationKind = 'del' | 'gnd' | 'twr' | 'app' | 'ctr' | 'fss' | 'atis';

export interface FlightPlanSummary {type?: string; from?: string; to?: string; alternate?: string; level?: string; route?: string; rules?: 'IFR' | 'VFR'}

export interface OnlineAircraft {callsign: string; lat: number; lon: number; altitudeFt: number; groundspeedKt: number; headingDeg: number; squawk?: string; plan?: FlightPlanSummary}

export interface OnlineStation {callsign: string; kind: StationKind; frequency: string; text?: string; atisLetter?: string}

export interface OnlineSnapshot {network: 'vatsim'; /** ms, the feed's update_timestamp */ at: number; aircraft: OnlineAircraft[]; stations: OnlineStation[]}
