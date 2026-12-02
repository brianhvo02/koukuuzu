// AirportComm (table 11, 80-byte records) and ILS (table 7, 112-byte records) from the
// navigation database.

import {text} from './j3n.ts';

/**
 * Service names by code. The codes are the ARINC 424 airport communication types (ACC, ACP,
 * AIR, APP, …) numbered from 1 in alphabetical order, CTL left out; checked against the
 * frequencies on the KJFK, LFBE and EGLL charts.
 */
export const SERVICES: Readonly<Record<number, string>> = {
  1: 'Area control',
  2: 'Airlift command post',
  3: 'Air to air',
  4: 'Approach',
  5: 'Arrival',
  6: 'ASOS',
  7: 'ATIS',
  8: 'AWIB',
  9: 'AWOS',
  10: 'AWIS',
  11: 'Clearance',
  12: 'Pre-taxi clearance',
  13: 'Control area',
  14: 'CTAF',
  15: 'Departure',
  16: 'Director',
  17: 'EFAS',
  18: 'Emergency',
  19: 'Flight service',
  20: 'Ground comm outlet',
  21: 'Ground',
  22: 'Gate',
  23: 'Helicopter',
  24: 'Information',
  25: 'Military',
  26: 'Multicom',
  27: 'Operations',
  28: 'Pilot-controlled lighting',
  29: 'Radio',
  30: 'Radar',
  31: 'Remote flight service',
  32: 'Ramp',
  33: 'Radar service area',
  34: 'Terminal control',
  35: 'Terminal area',
  36: 'Terminal',
  37: 'Transcribed weather',
  38: 'TWEB',
  39: 'Tower',
  40: 'Upper area control',
  41: 'Unicom',
  42: 'Volmet',
};

/** The order a pilot meets them in; the rest follow alphabetically. */
const ORDER = ['ATIS', 'AWOS', 'ASOS', 'Clearance', 'Pre-taxi clearance', 'Ground', 'Tower', 'CTAF', 'Unicom', 'Departure', 'Approach', 'Director', 'Radar', 'Terminal control'];

export interface NavComm {
  airportKey: number;
  airportTable: number;
  airport: string;
  service: string;
  /** "KENNEDY", "NEW YORK"; empty for ATIS and the like. */
  callsign: string;
  mhz: number;
}

export interface NavIls {
  ident: string;
  airportKey: number;
  airportTable: number;
  /** Record number of the runway end it serves. */
  runwayKey: number;
  mhz: number;
  magneticCourse: number;
  trueCourse: number;
  /** Glideslope angle in degrees. */
  glideslope: number;
  thresholdCrossingFt: number;
}

const view = (r: Uint8Array) => new DataView(r.buffer, r.byteOffset, r.byteLength);

/** `strings` is the AirportComm table's strings: the callsign at 24 is one of them (-1 for none). */
export function decodeComm(r: Uint8Array, strings: readonly string[]): NavComm {
  const v = view(r);
  const code = v.getUint16(38, true);
  const callsign = v.getInt32(24, true);
  return {
    airportKey: v.getUint32(16, true),
    airportTable: v.getUint32(20, true),
    airport: text(r, 32, 6),
    service: SERVICES[code] ?? `Service ${code}`,
    callsign: callsign >= 0 ? (strings[callsign] ?? '') : '',
    mhz: v.getUint32(44, true) / 1000,
  };
}

export function decodeIls(r: Uint8Array): NavIls {
  const v = view(r);
  return {
    ident: text(r, 24, 8),
    airportKey: v.getUint32(56, true),
    airportTable: v.getUint32(60, true),
    runwayKey: v.getUint32(64, true),
    mhz: v.getUint32(72, true) / 100,
    magneticCourse: v.getUint16(84, true) / 10,
    trueCourse: v.getUint16(86, true) / 10,
    glideslope: v.getUint16(96, true) / 100,
    thresholdCrossingFt: v.getUint16(98, true),
  };
}

export interface FrequencyGroup {
  service: string;
  callsign: string;
  mhz: number[];
}

/** An airport's frequencies by service and callsign, in the order a pilot uses them, each once and ascending. */
export function frequencyGroups(comms: readonly NavComm[]): FrequencyGroup[] {
  const by = new Map<string, FrequencyGroup>();
  for (const c of comms) {
    const key = `${c.service}\0${c.callsign}`;
    const group = by.get(key) ?? {service: c.service, callsign: c.callsign, mhz: []};
    if (!group.mhz.includes(c.mhz)) group.mhz.push(c.mhz);
    by.set(key, group);
  }
  const rank = (s: string) => (ORDER.includes(s) ? ORDER.indexOf(s) : ORDER.length);
  return [...by.values()]
    .sort((a, b) => rank(a.service) - rank(b.service) || a.service.localeCompare(b.service) || a.callsign.localeCompare(b.callsign))
    .map((g) => ({...g, mhz: [...g.mhz].sort((a, b) => a - b)}));
}
