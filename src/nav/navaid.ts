// Navaids, waypoints and airway segments from the navigation database, for the map. Offsets
// checked against CRI, JFK (VOR) and BRS (NDB).

import type {LatLon} from '../map/projection.ts';
import {DEGREE, text} from './j3n.ts';

export type VorType = 'VOR' | 'VOR/DME' | 'VORTAC' | 'TACAN' | 'DME';

export interface NavVor {
  ident: string;
  name: string;
  lat: number;
  lon: number;
  /** For a TACAN, the VHF frequency paired with its channel (see `tacanChannel`). */
  mhz: number;
  /** Undefined for the DME of an ILS. */
  type?: VorType;
}

export interface NavNdb {
  ident: string;
  name: string;
  lat: number;
  lon: number;
  khz: number;
}

export interface NavWaypoint {
  ident: string;
  lat: number;
  lon: number;
}

export interface NavAirwaySegment {
  ident: string;
  from: LatLon;
  to: LatLon;
  /** X-Plane's high (jet) or low (victor) airway; Jeppesen's records don't say. */
  high?: boolean;
}

const view = (r: Uint8Array) => new DataView(r.buffer, r.byteOffset, r.byteLength);
const position = (v: DataView, at: number) => ({
  lat: v.getInt32(at, true) / DEGREE,
  lon: v.getInt32(at + 4, true) / DEGREE,
});

/** VHFNavaid (table 0, 104 bytes). */
export function decodeVor(r: Uint8Array, strings: readonly string[]): NavVor {
  const v = view(r);
  return {
    ident: text(r, 24, 8),
    name: strings[v.getInt32(72, true)] ?? '',
    ...position(v, 16),
    mhz: v.getUint32(88, true) / 100,
    type: vorType(v.getUint32(96, true)),
  };
}

/**
 * The flags at 96: 0x01 VOR, 0x02 DME, 0x04/0x08/0x10/0x20 terminal, low, high or unrestricted,
 * 0x40 TACAN, 0x80 military TACAN. A VORTAC is a VOR with a TACAN; its DME comes from the TACAN.
 */
function vorType(flags: number): VorType | undefined {
  const vor = (flags & 0x01) !== 0;
  const tacan = (flags & 0xc0) !== 0;
  if (vor) return tacan ? 'VORTAC' : flags & 0x02 ? 'VOR/DME' : 'VOR';
  if (tacan) return 'TACAN';
  return flags & 0x02 ? 'DME' : undefined;
}

/**
 * The TACAN channel paired with a VHF frequency: 108.00–112.25 MHz are channels 17–59 and
 * 112.30–117.95 are 70–126, each 0.1 MHz; the 50 kHz steps are the Y channels. Channels 60–69
 * and 1–16 have no VOR frequency; the database gives them 133.30–134.25 and 134.40–135.95.
 */
export function tacanChannel(mhz: number): string | undefined {
  const khz = Math.round(mhz * 1000);
  const step = (from: number, first: number) => `${first + Math.floor((khz - from) / 100)}${(khz - from) % 100 === 0 ? 'X' : 'Y'}`;
  if (khz % 50 !== 0) return undefined;
  if (khz >= 108000 && khz <= 112250) return step(108000, 17);
  if (khz >= 112300 && khz <= 117950) return step(112300, 70);
  if (khz >= 133300 && khz <= 134250) return step(133300, 60);
  if (khz >= 134400 && khz <= 135950) return step(134400, 1);
  return undefined;
}

/** NDBTerm and NDBEnrt (tables 1 and 2, 104 bytes). */
export function decodeNdb(r: Uint8Array, strings: readonly string[]): NavNdb {
  const v = view(r);
  return {
    ident: text(r, 24, 8),
    name: strings[v.getInt32(80, true)] ?? '',
    ...position(v, 16),
    khz: v.getUint32(68, true) / 10,
  };
}

/** WaypointTerm and WaypointEnrt (tables 3 and 4, 88 bytes). */
export function decodeWaypoint(r: Uint8Array): NavWaypoint {
  return {ident: text(r, 24, 8), ...position(view(r), 16)};
}

/** AirwaySegHi and AirwaySegLo (tables 9 and 10, 184 bytes). */
export function decodeAirwaySegment(r: Uint8Array): NavAirwaySegment {
  const v = view(r);
  return {ident: text(r, 16, 7), from: position(v, 40), to: position(v, 48)};
}

/**
 * Whether a frequency is a localizer channel: 108 to 112 MHz with an odd tenth. VORs in that
 * band use even tenths, so a "VOR" on a localizer channel is the DME of an ILS (IJFK 109.5).
 */
export function isLocalizerChannel(mhz: number): boolean {
  const tenths = Math.floor(Math.round(mhz * 100) / 10);
  return mhz >= 108 && mhz < 112 && tenths % 2 === 1;
}
