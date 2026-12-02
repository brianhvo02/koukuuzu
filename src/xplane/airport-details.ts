// An airport's runways, ILS and frequencies put together from X-Plane's Custom Data (CIFP runway ends,
// earth_nav.dat ILS rows, earth_aptmeta.dat) and the apt.dat index, for the airport panel and the map.

import type {CifpRunway} from 'kyouyuu/xplane/cifp';
import type {Navaid} from 'kyouyuu/xplane/nav';
import type {AptMeta} from 'kyouyuu/xplane/aptmeta';
import {declination, magneticToTrue} from 'kyouyuu/geo/magnetic';
import {featherLabel} from '../map/approach.ts';
import {frequencyGroups, type NavComm} from '../nav/comm.ts';
import type {NavAirport} from '../nav/airport.ts';
import type {AirportInfo, MapData} from '../worker/api.ts';
import type {IndexAirport, IndexRunway} from './airport-index.ts';

export interface MergedRunwayEnd {ident: string; lat: number; lon: number; trueBearing: number}
export interface MergedRunway {idents: string; lengthFt: number; widthFt?: number; surface?: string; ends: MergedRunwayEnd[]}
export interface XplaneIls {runway: string; ident: string; mhz: number; magneticCourse: number; trueCourse: number; glideslope: number}

const RAD = Math.PI / 180;
const EARTH_M = 6371008.8;
const FEET_PER_M = 3.28084;
const MATCH_M = 300;

type Point = {lat: number; lon: number};

function distanceM(a: Point, b: Point): number {
  const dLat = (b.lat - a.lat) * RAD;
  const dLon = (b.lon - a.lon) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial true bearing from a to b, 0 up to 360. */
function bearing(a: Point, b: Point): number {
  const dLon = (b.lon - a.lon) * RAD;
  const y = Math.sin(dLon) * Math.cos(b.lat * RAD);
  const x = Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) - Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos(dLon);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

const normIdent = (ident: string): string => {
  const m = /^(\d{1,2})([A-Z]?)$/.exec(ident.trim().toUpperCase());
  return m ? `${m[1]!.padStart(2, '0')}${m[2]}` : ident.trim().toUpperCase();
};

function reciprocal(ident: string): string | undefined {
  const m = /^(\d{2})([LRC]?)$/.exec(ident);
  if (!m) return undefined;
  const number = ((Number(m[1]) + 17) % 36) + 1;
  const side = m[2] === 'L' ? 'R' : m[2] === 'R' ? 'L' : m[2]!;
  return `${String(number).padStart(2, '0')}${side}`;
}

const byIdent = (a: {ident: string}, b: {ident: string}): number => a.ident.localeCompare(b.ident, 'en', {numeric: true});

const lengthFt = (a: Point, b: Point): number => Math.round(distanceM(a, b) * FEET_PER_M);

function fromAptRunway(r: IndexRunway): MergedRunway {
  const [a, b] = [...r.ends].sort(byIdent);
  const ends = [a!, b!].map((e, i) => ({ident: normIdent(e.ident), lat: e.lat, lon: e.lon, trueBearing: bearing(e, i === 0 ? b! : a!)}));
  return {idents: ends.map((e) => e.ident).join('/'), lengthFt: lengthFt(a!, b!), ...(r.widthFt > 0 && {widthFt: r.widthFt}), surface: r.surface, ends};
}

/** CIFP ends win on idents and thresholds; apt.dat (matched by ident, else within 300 m) gives width, surface and end-to-end length. With no CIFP ends, apt.dat's runways as they are. */
export function mergeRunways(cifp: readonly CifpRunway[], apt: readonly IndexRunway[]): MergedRunway[] {
  if (cifp.length === 0) return apt.map(fromAptRunway);
  const ends = cifp.map((e) => ({ident: normIdent(e.ident), lat: e.lat, lon: e.lon})).sort(byIdent);
  const used = new Set<(typeof ends)[number]>();
  const groups: (typeof ends)[] = [];
  for (const end of ends) {
    if (used.has(end)) continue;
    used.add(end);
    const other = ends.find((e) => !used.has(e) && e.ident === reciprocal(end.ident));
    if (other) used.add(other);
    groups.push(other ? [end, other] : [end]);
  }
  const taken = new Set<IndexRunway>();
  const findApt = (group: typeof ends): IndexRunway | undefined => {
    const free = apt.filter((r) => !taken.has(r));
    const byName = free.find((r) => group.some((g) => r.ends.some((e) => normIdent(e.ident) === g.ident)));
    const near = (g: Point, r: IndexRunway): boolean => r.ends.some((e) => distanceM(g, e) <= MATCH_M);
    const found = byName ?? free.find((r) => group.every((g) => near(g, r)));
    if (found) taken.add(found);
    return found;
  };
  return groups.map((group) => {
    const match = findApt(group);
    const [first, second] = group;
    let length = 0;
    let bearings: number[];
    if (second) {
      length = match ? lengthFt(match.ends[0], match.ends[1]) : lengthFt(first!, second);
      bearings = [bearing(first!, second), bearing(second, first!)];
    } else {
      // Alone, the end has no far threshold to point at: take apt.dat's far end, else the runway number.
      const own = match?.ends.reduce((best, e) => (distanceM(first!, e) < distanceM(first!, best) ? e : best));
      const far = match?.ends.find((e) => e !== own);
      length = match ? lengthFt(match.ends[0], match.ends[1]) : 0;
      const number = Number(/^\d+/.exec(first!.ident)?.[0] ?? 0) * 10;
      bearings = [far && own ? bearing(own, far) : magneticToTrue(number, declination(first!.lat, first!.lon))];
    }
    return {
      idents: group.map((g) => g.ident).join('/'),
      lengthFt: length,
      ...(match && match.widthFt > 0 && {widthFt: match.widthFt}),
      ...(match && {surface: match.surface}),
      ends: group.map((g, i) => ({ident: g.ident, lat: g.lat, lon: g.lon, trueBearing: bearings[i]!})),
    };
  });
}

/** LOC rows (loc-ils, loc) with their glideslope (gs row, same runway); frequency in MHz, courses decoded. */
export function xplaneIls(rows: readonly Navaid[]): XplaneIls[] {
  const slopes = new Map<string, number>();
  for (const r of rows) if (r.kind === 'gs' && r.runway) slopes.set(normIdent(r.runway), Math.floor(r.value / 1000) / 100);
  return rows
    .filter((r) => r.kind === 'loc-ils' || r.kind === 'loc')
    .map((r) => {
      const runway = r.runway ? normIdent(r.runway) : '';
      return {runway, ident: r.ident, mhz: r.frequency / 100, magneticCourse: Math.floor(r.value / 360), trueCourse: r.value % 360, glideslope: slopes.get(runway) ?? 0};
    })
    .sort((a, b) => a.runway.localeCompare(b.runway, 'en', {numeric: true}));
}

export function xplaneAirportInfo(icao: string, input: {meta: AptMeta; runways: MergedRunway[]; ils: ReturnType<typeof xplaneIls>; airport?: IndexAirport; cycle?: string}): AirportInfo {
  const {meta, airport} = input;
  const nav: NavAirport = {
    key: -1, ident: icao, region: meta.region, lat: meta.lat, lon: meta.lon, elevationFt: meta.elevationFt,
    magneticVariation: Math.round(declination(meta.lat, meta.lon, meta.elevationFt, new Date()) * 10) / 10, iata: '',
    name: airport?.name ?? '', city: airport?.city ?? '', state: airport?.state ?? '', country: airport?.country ?? '',
  };
  const comms: NavComm[] = (airport?.frequencies ?? []).map((f) => ({airportKey: -1, airportTable: 0, airport: icao, service: f.service, callsign: f.name, mhz: f.mhz}));
  return {
    airport: nav,
    runways: input.runways.map((r) => ({idents: r.idents, lengthFt: r.lengthFt, widthFt: r.widthFt ?? 0, ends: r.ends.map((e) => ({ident: e.ident, trueBearing: e.trueBearing})), ...(r.surface && {surface: r.surface})})),
    frequencies: frequencyGroups(comms),
    ils: input.ils.map(({runway, ident, mhz, magneticCourse, trueCourse, glideslope}) => ({runway, ident, mhz, magneticCourse, trueCourse, glideslope})),
    cycle: {cycle: input.cycle ?? '', effective: '', expires: ''},
    source: 'xplane',
    transition: {altitudeFt: meta.transitionAltitudeFt, levelFt: meta.transitionLevelFt},
    fromAptDat: airport !== undefined,
  };
}

/** The map's runway lines and approach courses for one airport (feather label as featherLabel). */
export function xplaneMapRunways(runways: readonly MergedRunway[], ils: ReturnType<typeof xplaneIls>): {runways: MapData['runways']; approaches: MapData['approaches']} {
  const lines: MapData['runways'] = [];
  const approaches: MapData['approaches'] = [];
  for (const r of runways) {
    const first = r.ends[0];
    const last = r.ends[r.ends.length - 1];
    if (first && last && r.ends.length > 1) lines.push({from: {lat: first.lat, lon: first.lon}, to: {lat: last.lat, lon: last.lon}});
    for (const end of r.ends) {
      const loc = ils.find((i) => i.runway === end.ident);
      approaches.push({threshold: {lat: end.lat, lon: end.lon}, courseTrue: loc ? loc.trueCourse : end.trueBearing, ...(loc && {ils: featherLabel(loc)})});
    }
  }
  return {runways: lines, approaches};
}
