// X-Plane's navigation data as the worker holds it. Opening the folder reads only the cycle and
// earth_aptmeta.dat; each other file is big (earth_fix.dat runs to some 250,000 lines), so it is read
// and converted the first time something asks for it, then kept.

import {parseAirspaces} from 'kyouyuu/xplane/airspace';
import {parseAptMeta, type AptMeta} from 'kyouyuu/xplane/aptmeta';
import {parseAtc} from 'kyouyuu/xplane/atc';
import {parseAwySegments} from 'kyouyuu/xplane/awy';
import {parseFix} from 'kyouyuu/xplane/fix';
import {parseHolds} from 'kyouyuu/xplane/hold';
import {parseMora} from 'kyouyuu/xplane/mora';
import {parseMsa, type Msa} from 'kyouyuu/xplane/msa';
import {parseNav, type Navaid} from 'kyouyuu/xplane/nav';
import {missingXplaneFiles, readXplaneCycle, type XplaneFolder} from '../folder/xplane.ts';
import type {LatLon} from '../map/projection.ts';
import type {Hold} from '../nav/hold.ts';
import type {NavAirwaySegment, NavNdb, NavVor, NavWaypoint} from '../nav/navaid.ts';
import {xplaneAirspaces, xplaneSectors, type MemAirspace} from './airspace.ts';
import {xplaneAirways, xplaneHolds} from './airways.ts';
import {xplaneMoraGrid} from './mora.ts';
import {pointIndex, xplaneNavaids, xplaneWaypoints} from './navaids.ts';

/** The earth_nav.dat kinds ils() gathers. */
const ILS_KINDS: ReadonlySet<Navaid['kind']> = new Set(['loc-ils', 'loc', 'gs']);

/** earth_nav.dat and earth_fix.dat as map records, with what airways, holds and MSAs are placed by. */
export interface XplanePoints {
  vors: NavVor[];
  ndbs: NavNdb[];
  waypoints: NavWaypoint[];
  /** Positions by `${ident}:${region}`. */
  index: Map<string, LatLon>;
}

export interface XplaneNav {
  cycle?: string;
  airports: Map<string, AptMeta>;
  /** The part-1 files the folder lacks, as the status bar names them; one that could not be read counts too. */
  missing: string[];
  /** airspace.txt's areas the map draws (class E and unknown classes left out), class A among them. */
  airspaces(): Promise<MemAirspace[]>;
  /** atc.dat's centre (ctr) controllers. */
  sectors(): Promise<MemAirspace[]>;
  points(): Promise<XplanePoints>;
  /** The terminal fixes (earth_fix.dat rows) of one airport, by `${ident}:${region}`; empty when it has none. */
  terminal(icao: string): Promise<Map<string, LatLon>>;
  /** The airport's localizer, ILS and glide-slope rows from earth_nav.dat (kinds loc-ils, loc, gs); empty when it has none. */
  ils(icao: string): Promise<Navaid[]>;
  airways(): Promise<NavAirwaySegment[]>;
  /** Holds placed by ident; their true courses come from the magnetic ones by the model's declination. */
  holds(): Promise<Hold[]>;
  msa(): Promise<Msa[]>;
  /** The 1° grid (see nav/mora.ts), or null without earth_mora.dat. */
  mora(): Promise<Int16Array | null>;
}

/** The file's text, or undefined when it is absent or cannot be read. */
async function textOf(file: File | undefined): Promise<string | undefined> {
  try {
    return await file?.text();
  } catch {
    return undefined;
  }
}

/** Runs `read` once, on the first call; a throw gives `fallback`. */
function once<T>(read: () => Promise<T>, fallback: T): () => Promise<T> {
  let result: Promise<T> | undefined;
  return () => (result ??= read().catch(() => fallback));
}

/** Parses a file's text (empty when absent or unreadable). kyouyuu's parsers never throw on bad text. */
const parsed = async <T>(file: File | undefined, parse: (text: string) => T): Promise<T> => parse((await textOf(file)) ?? '');

/** Opens the folder: reads the cycle and aptmeta now, the rest when first asked for. Never throws. */
export async function loadXplaneNav(folder: XplaneFolder): Promise<XplaneNav> {
  const missing = missingXplaneFiles(folder);
  const [cycle, aptmeta] = await Promise.all([readXplaneCycle(folder).catch(() => undefined), textOf(folder.aptmetaDat)]);
  if (folder.aptmetaDat && aptmeta === undefined) missing.push('earth_aptmeta.dat');
  const airports = parseAptMeta(aptmeta ?? '');

  // earth_fix.dat and earth_nav.dat are read once, into the map's records and the point index, and the terminal
  // fixes grouped by airport; the parsed lists themselves (some 250,000 fixes) are let go. An NDB, VOR or DME that
  // belongs to an airport joins its terminal fixes: single-letter idents repeat within a region, and its own airport says which is meant.
  const loaded = once(
    async (): Promise<{points: XplanePoints; byAirport: Map<string, Map<string, LatLon>>; ilsByAirport: Map<string, Navaid[]>}> => {
      const [navaidList, list] = await Promise.all([parsed(folder.navDat, parseNav), parsed(folder.fixDat, parseFix)]);
      const byAirport = new Map<string, Map<string, LatLon>>();
      const add = (airport: string, ident: string, region: string, lat: number, lon: number) => {
        let own = byAirport.get(airport);
        if (!own) byAirport.set(airport, (own = new Map()));
        const key = `${ident}:${region}`;
        if (!own.has(key)) own.set(key, {lat, lon});
      };
      for (const f of list) if (f.airport !== null) add(f.airport, f.ident, f.region, f.lat, f.lon);
      const ilsByAirport = new Map<string, Navaid[]>();
      for (const n of navaidList) {
        if (n.airport === null || !ILS_KINDS.has(n.kind)) continue;
        const own = ilsByAirport.get(n.airport);
        if (own) own.push(n);
        else ilsByAirport.set(n.airport, [n]);
      }
      for (const n of navaidList) if (n.airport !== null && [2, 3, 12, 13].includes(n.code)) add(n.airport, n.ident, n.region, n.lat, n.lon);
      return {points: {...xplaneNavaids(navaidList), waypoints: xplaneWaypoints(list), index: pointIndex(list, navaidList)}, byAirport, ilsByAirport};
    },
    {points: {vors: [], ndbs: [], waypoints: [], index: new Map()}, byAirport: new Map(), ilsByAirport: new Map()},
  );
  const points = async (): Promise<XplanePoints> => (await loaded()).points;

  return {
    cycle,
    airports,
    missing,
    airspaces: once(async () => xplaneAirspaces(await parsed(folder.airspaceTxt, parseAirspaces), airports), []),
    sectors: once(async () => xplaneSectors(await parsed(folder.atcDat, parseAtc)), []),
    points,
    terminal: async (icao) => (await loaded()).byAirport.get(icao.toUpperCase()) ?? new Map(),
    ils: async (icao) => (await loaded()).ilsByAirport.get(icao.toUpperCase()) ?? [],
    airways: once(async () => {
      if (!folder.awyDat) return [];
      const [segments, {index}] = await Promise.all([parsed(folder.awyDat, parseAwySegments), points()]);
      return xplaneAirways(segments, index);
    }, []),
    holds: once(async () => {
      if (!folder.holdDat) return [];
      const [list, {index}] = await Promise.all([parsed(folder.holdDat, parseHolds), points()]);
      return xplaneHolds(list, index);
    }, []),
    msa: once(() => parsed(folder.msaDat, parseMsa), []),
    mora: once(async () => (folder.moraDat ? xplaneMoraGrid(await parsed(folder.moraDat, parseMora)) : null), null),
  };
}
