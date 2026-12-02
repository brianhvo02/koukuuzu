// The chart API that runs in the worker. Plain functions over the picked folder's
// Files; worker.ts exposes it with comlink. Tests call it directly.

import {featherLabel} from '../map/approach.ts';
import {decodeAirport, decodeLowUseAirport, decodeRunway, runwayPairs, type NavAirport, type NavRunway, type RunwayPair} from '../nav/airport.ts';
import {chooseCycle, parseCycleXml, type NavCycle} from '../nav/cycle.ts';
import {decodeComm, decodeIls, frequencyGroups, type FrequencyGroup, type NavComm, type NavIls} from '../nav/comm.ts';
import {decodeControlledAirspace, decodeFir, decodeSpecialUseAirspace, limitsText, openJ3g, outline, type AirspaceKind, type NavAirspace} from '../nav/airspace.ts';
import {DEGREE, openJ3n, text, type J3nTable} from '../nav/j3n.ts';
import {obstacleFiles, obstaclesNear, type Obstacle} from '../nav/obstacle.ts';
import {decodeHold, holdKey, type Hold} from '../nav/hold.ts';
import {parseCifp, type CifpAirport} from 'kyouyuu/xplane/cifp';
import {groupProcedures, legsFor, pathTerm, routeGeometry, type PlacedLeg, type RouteGeometry} from '../nav/procedure.ts';
import {decodeAirwaySegment, decodeNdb, decodeVor, decodeWaypoint, isLocalizerChannel, type NavAirwaySegment, type NavNdb, type NavVor, type NavWaypoint} from '../nav/navaid.ts';
import {decodeMora} from '../nav/mora.ts';
import type {AptMeta} from 'kyouyuu/xplane/aptmeta';
import {memAirspacesNear} from '../xplane/airspace.ts';
import {msaAround, msaFor, type MsaView} from '../xplane/msa.ts';
import {cifpProcedures} from '../xplane/procedures.ts';
import {loadXplaneNav, type XplaneNav} from '../xplane/source.ts';
import {buildAirportIndex, lookupAirport, type AirportIndex} from '../xplane/airport-index.ts';
import {mergeRunways, xplaneAirportInfo, xplaneIls, xplaneMapRunways} from '../xplane/airport-details.ts';
import {loadStoredIndex, storeIndex} from '../xplane/airport-store.ts';
import {readAptDat} from 'kyouyuu/xplane/aptdat';
import {fileAptDat, RemoteAptDat, type AptDatSource} from '../xplane/aptdat-source.ts';
import type {EffectiveShow} from '../map/layers.ts';
import {mergeAirports, mergeAirspaces} from '../map/merge.ts';
import {boundsReach} from '../map/bounds.ts';
import {project, type LatLon} from '../map/projection.ts';
import {nearestOf, type NearAirport} from '../sim/nearest.ts';
import {Catalog, rankAirports, type Airport, type ChartGroup, type ChartSource, type VfrTables} from '../catalog/catalog.ts';
import {readChartBytes, readChartsIndex, type ChartEntry} from '../container/charts-bin.ts';
import {parseDbf} from '../dbf/dbf.ts';
import {openMemo} from '../dbf/memo.ts';
import {buildNotams, currentNotams, type ChartNotam, type NotamIndex} from '../catalog/notams.ts';
import {NoRemoteFolderError, remoteFolder} from '../folder/remote.ts';
import {MissingDataError, resolveDataFolder, type DataFolder, type NavFiles, type PickedFile} from '../folder/resolve.ts';
import {cifpSource, permissionLost} from '../xplane/cifp-source.ts';
import {MissingXplaneDataError, resolveXplaneFolder, type XplaneFolder} from '../folder/xplane.ts';
import type {DisplayList} from '../tcl/display-list.ts';
import {parseTcl, TclFormatError} from '../tcl/parse.ts';
import {parseSymbolFile} from '../tcl/symbol-file.ts';
import type {SymbolPicture} from '../tcl/symbol-line.ts';
import {parseTfl} from '../tcl/tfl.ts';
import {parseTls, type LineStyle} from '../tcl/tls.ts';

/** Table number of Airport in the navigation database. */
const AIRPORT_TABLE = 5;
const FEET_PER_NM = 6076.12;
/** Parsed CIFP airports kept in the worker. */
const CIFP_CACHE = 30;
/** The longest runway, in feet, from which a civil airport counts as a big one on the zoomed-out map. */
const MAJOR_RUNWAY_FT = 8000;

/** A civil or joint-use airport with a long runway, by earth_aptmeta.dat. */
/** Special-use airspace: what an IFR high chart keeps of the airspace layer. */
const SPECIAL_USE: ReadonlySet<string> = new Set(['restricted', 'prohibited', 'warning', 'danger', 'alert', 'moa', 'adiz']);

function isMajorAirport(meta: AptMeta | undefined): boolean {
  return meta !== undefined && (meta.use === 'C' || meta.use === 'J') && meta.longestRunwayFt >= MAJOR_RUNWAY_FT;
}
/** Table number of LowUseApt, the minor airfields. */
const LOW_USE_TABLE = 20;

export interface OpenResult {
  airports: number;
  charts: number;
  missingFonts: boolean;
  /** jeppesen.tls is missing or unreadable: dashed, dotted and hatched styles are lost. */
  missingLineStyles: boolean;
  /** lssdef.tcl is missing or unreadable: symbol-styled lines are drawn plain. */
  missingSymbols: boolean;
  /** Font id → face name pairs from the font list file; empty when the folder has none. */
  fontNames: [number, string][];
}

/** What opening an X-Plane folder gives: its AIRAC cycle, its airport count, and the part-1 files it lacks. */
export interface XplaneOpenResult {
  cycle?: string;
  airports: number;
  missing: string[];
  /** The picked folder's read permission was lost, so CIFP (read per airport) can't be: it must be reopened. */
  cifpPermissionLost?: boolean;
}

/** The folders Kakunōko holds, opened: one it lacks is left out; one it holds that can't be opened is named in `errors`. */
export interface ServerFolders {
  jeppesen?: OpenResult;
  xplane?: XplaneOpenResult;
  errors: string[];
}

/** The apt.dat airport index, built in the background once an X-Plane folder with apt.dat is open. */
export type AirportIndexStatus =
  | {state: 'none'}
  /** `fraction` of the file read; 0 throughout when the server's copy comes without a length. */
  | {state: 'building'; fraction: number}
  /** `stored`: the index came from the browser's store rather than a fresh build. */
  | {state: 'ready'; airports: number; stored: boolean}
  | {state: 'failed'; message: string};

/** What `loadChart` rejects with: plain data, so it survives the worker boundary. */
export interface ChartLoadError {
  name: string;
  /** Byte offset in the chart file, or null when the failure isn't a format error. */
  offset: number | null;
  message: string;
}

/** What the navigation database says about an airport, from the cycle in use. */
export interface AirportInfo {
  airport: NavAirport;
  /** RunwayPair plus the surface word, X-Plane only. */
  runways: (RunwayPair & {surface?: string})[];
  frequencies: FrequencyGroup[];
  /** Each ILS with the runway end it serves. */
  ils: (Omit<NavIls, 'airportKey' | 'airportTable' | 'runwayKey' | 'trueCourse' | 'thresholdCrossingFt'> & {runway: string; thresholdCrossingFt?: number})[];
  cycle: NavCycle;
  source?: 'xplane';
  transition?: {altitudeFt: number | null; levelFt: number | null};
  /** X-Plane: names and frequencies came from apt.dat's index. */
  fromAptDat?: boolean;
}

export interface MapData {
  centre: LatLon;
  airports: {ident: string; name: string; lat: number; lon: number; hasCharts: boolean}[];
  /** One line per runway, threshold to far end. */
  runways: {from: LatLon; to: LatLon}[];
  /** A final approach course for each runway end: its ILS when one serves it (drawn as a feather), else its extended centreline. */
  approaches: {threshold: LatLon; courseTrue: number; /** "ISFO 109.55 284°" for an ILS. */ ils?: string}[];
  vors: NavVor[];
  ndbs: NavNdb[];
  waypoints: NavWaypoint[];
  /** Airway segments with at least one end within the radius. */
  airways: NavAirwaySegment[];
  /** Class B, C and D and special use airspace whose bounds reach within the radius, as rings of points. */
  airspaces: {name: string; kind: AirspaceKind; rings: LatLon[][]; /** Floor to ceiling, as "SFC–7,000". */ limits?: string}[];
  /** Obstacles as tall above ground as the zoom shows (see detailAt), tallest first. */
  obstacles: Obstacle[];
  /** Holding patterns at fixes within the radius, each once. */
  holds: Hold[];
  /** Minimum sector altitudes for the selected airport, when X-Plane's are known and the centre is within 30 NM of it. */
  msa: MsaView[];
  /** The transition altitude of the X-Plane airport nearest the centre that has one; absent without X-Plane or with none. */
  transitionAltitudeFt?: number;
}

/**
 * Either folder may be open, or both. Without the Jeppesen folder every call still answers, with
 * nothing (empty or null) where only Jeppesen has the data; with the X-Plane folder the map takes each
 * layer from one source.
 */
export interface ChartApi {
  open(folder: DataFolder): Promise<OpenResult>;
  /** Opens the X-Plane folder: reads its cycle and airports now, the other files when first needed. */
  openXplane(folder: XplaneFolder, remote?: {appRoot: string}): Promise<XplaneOpenResult>;
  /** True once reading a CIFP file failed because the folder's permission lapsed: the folder needs reopening (a user gesture). Ask after procedures(). */
  cifpPermissionLost(): Promise<boolean>;
  /**
   * Served by Kakunōko: opens the folders it holds. Their files are listed and read here, in the
   * worker, because a RemoteFile loses its methods crossing to it. `appRoot` is the page's folder URL
   * (the worker's own is under assets/).
   */
  openServerFolders(appRoot: string): Promise<ServerFolders>;
  closeXplane(): Promise<void>;
  /** Where the apt.dat index stands: it is built (or loaded from the browser's store) after openXplane returns. */
  airportIndexStatus(): Promise<AirportIndexStatus>;
  closeJeppesen(): Promise<void>;
  /** The airport's line in X-Plane's earth_aptmeta.dat, or null (also without the X-Plane folder). */
  aptMeta(icao: string): Promise<AptMeta | null>;
  /** The Jeppesen airports (with the navigation database's), then X-Plane's that Jeppesen lacks. */
  searchAirports(query: string): Promise<Airport[]>;
  chartsFor(icao: string): Promise<ChartGroup[]>;
  /** Opens a chart from Charts.bin (`terminal`, the default) or VFRCharts.bin (`vfr`). Throws without the Jeppesen folder. */
  loadChart(fileName: string, picture?: number, source?: ChartSource): Promise<DisplayList>;
  /** The airport's details and runways from the navigation database, or null. */
  airportInfo(icao: string): Promise<AirportInfo | null>;
  /** What the map draws around an airport, in full detail, or null. */
  mapData(icao: string, radiusNm: number): Promise<MapData | null>;
  /** What the map draws within `radiusNm` of a point, given the layers to show (see effectiveShow), or null with neither database. `icao` is the selected airport, whose MSAs are drawn. */
  mapArea(centre: LatLon, show: EffectiveShow, radiusNm: number, icao?: string): Promise<MapData | null>;
  /** The airport nearest a point within `maxNm`, from every airport in either database, or null (also with neither). */
  nearestAirport(lat: number, lon: number, maxNm: number): Promise<NearAirport | null>;
  /** Where named fixes are: for each, the waypoint or navaid of that name nearest the given point (names repeat around the world). Unknown names are left out. */
  fixesNear(wanted: {name: string; near: LatLon}[]): Promise<Record<string, LatLon>>;
  /** The airport's procedures, each route as its fixes in order and its drawn geometry: all of CIFP's (SIDs, STARs, approaches) when the X-Plane folder has its file, else Jeppesen's SIDs and STARs. */
  procedures(icao: string): Promise<ProcedureView[]>;
  /** The 1° grid of minimum off-route altitudes (see nav/mora.ts): X-Plane's when that folder is open, else Jeppesen's, or null. */
  mora(): Promise<Int16Array | null>;
  /** The chart NOTAMs in force for an airport, and its country's country-wide ones. */
  notamsFor(icao: string): Promise<AirportNotams>;
}

/** A procedure fix: where it is and what the chart says about it. */
export interface ProcedureFix {
  ident: string;
  lat: number;
  lon: number;
  role: 'IAF' | 'IF' | 'FAF' | 'MAP' | null;
  alt?: {kind: 'at' | 'at-or-above' | 'at-or-below' | 'between'; ft: number; lowerFt?: number};
  speedKt?: number;
  glideSlopeFt?: number;
  flyOver: boolean;
  /** NM along the drawn route to the runway threshold, when placed. */
  toThresholdNm?: number;
}

/**
 * A SID, STAR or approach as the map draws it: each route as its fixes in order and its geometry. A SID's
 * Jeppesen route is a pair of transitions from its runway; a CIFP one is one CIFP route, and an approach is
 * split into its transitions, its final and its missed approach.
 */
export interface ProcedureView {
  kind: 'SID' | 'STAR' | 'APPROACH';
  name: string;
  approachType?: 'ILS' | 'LOC' | 'RNAV' | 'RNP' | 'other';
  runway?: string;
  variant?: string;
  routes: ({
    transition: string;
    runwayTransition: string;
    /** The fixes, in order, for their names. */
    points: ProcedureFix[];
    /** 'transition' | 'final' | 'missed' for approaches; 'route' otherwise. */
    part: 'transition' | 'final' | 'missed' | 'route';
    /** The route could not be placed past one of its legs; the line ends there. */
    gap?: boolean;
  } & RouteGeometry)[];
  /** Approaches: the glide path angle (degrees, as a magnitude) and the runway threshold. */
  final?: {verticalAngleDeg?: number; threshold?: {lat: number; lon: number; elevationFt?: number}};
  source: 'cifp' | 'jeppesen';
}

export interface AirportNotams {
  airport: ChartNotam[];
  country?: {code: string; name: string; notams: ChartNotam[]};
}

async function dbfRows(file: File): Promise<Record<string, string>[]> {
  return parseDbf(new Uint8Array(await file.arrayBuffer())).rows;
}

/** The folder with Kakunōko's apt.dat, when its xplane-airports folder is ready; otherwise it says why apt.dat is missing. */
async function withServerAptDat(folder: XplaneFolder, appRoot: string): Promise<XplaneFolder> {
  try {
    const res = await fetch(new URL('../kuukou/api/server', appRoot));
    const info = res.ok ? ((await res.json()) as {folders?: Record<string, {ok?: boolean} | undefined>}) : undefined;
    if (info?.folders?.['xplane-airports']?.ok === true) return {...folder, remoteAptDat: new RemoteAptDat(new URL('../kuukou/api/files/xplane-airports/apt.dat', appRoot).href)};
  } catch {
    // The server's own answer failed: apt.dat is as good as unavailable.
  }
  return {...folder, aptDatMissing: "apt.dat isn't available from Kakunōko yet"};
}

export function createChartApi(): ChartApi {
  let state:
    | {
        folder: DataFolder;
        index: Map<string, ChartEntry>;
        vfrIndex?: Map<string, ChartEntry>;
        catalog: Catalog;
        lineStyles?: Map<number, LineStyle>;
        symbols?: Map<string, SymbolPicture>;
        /** Each airport's three-letter country code, from Airports.dbf and vfrapts.dbf. */
        countryOf: Map<string, string>;
      }
    | undefined;
  /** X-Plane's navigation data, when that folder is open. */
  let xplane: Promise<XplaneNav> | undefined;
  /** One airport's CIFP file from the open X-Plane folder (see cifpSource); read by the procedures call. */
  let cifpRead: ((icao: string) => Promise<Blob | undefined>) | undefined;
  /** Parsed CIFP airports, least recently used last to go; one airport's file is parsed once while it stays in. */
  const cifpCache = new Map<string, CifpAirport>();
  /** Files being read and parsed, so a second call for the same airport waits for the first. */
  const cifpReading = new Map<string, Promise<CifpAirport | undefined>>();
  /** Goes up as an X-Plane folder opens or closes: work begun under an older one is not kept. */
  let cifpGeneration = 0;
  /** Goes up as an X-Plane folder opens or closes: an index build begun under an older one is neither stored nor used. */
  let indexGeneration = 0;
  let indexStatus: AirportIndexStatus = {state: 'none'};
  /** The apt.dat index of the open X-Plane folder once it is ready; undefined before that, without apt.dat, or when the build failed. Answers never wait for it. */
  let readyIndex: AirportIndex | undefined;
  /** Starts the index for this folder without waiting for it; a later call (or closeXplane) supersedes it. */
  const startAirportIndex = (source: AptDatSource | undefined): void => {
    const generation = ++indexGeneration;
    const current = () => generation === indexGeneration;
    readyIndex = undefined;
    // `none` only ever means there is no apt.dat: with one, the status is `building` from the start, even while the stored index is looked for.
    indexStatus = source ? {state: 'building', fraction: 0} : {state: 'none'};
    if (!source) return;
    async function* whileCurrent(text: AsyncIterable<string>): AsyncGenerator<string> {
      for await (const chunk of text) {
        if (!current()) return;
        yield chunk;
      }
    }
    void (async () => {
      try {
        const identity = await source.identity();
        const stored = identity === undefined ? undefined : await loadStoredIndex(identity);
        if (!current()) return;
        if (stored) {
          indexStatus = {state: 'ready', airports: stored.airports.size, stored: true};
          readyIndex = stored;
          return;
        }
        // Stored under the identity of the copy read, which a server may have replaced since `identity()` asked.
        let readIdentity = identity;
        const text = source.text((fraction) => {
          if (current()) indexStatus = {state: 'building', fraction};
        }, (id) => (readIdentity = id));
        const index = await buildAirportIndex(readAptDat(whileCurrent(text)));
        if (!current()) return;
        // A store finishing after the folder closed is harmless: it is keyed by this file's own identity.
        if (readIdentity !== undefined) await storeIndex(readIdentity, index);
        if (!current()) return;
        indexStatus = {state: 'ready', airports: index.airports.size, stored: false};
        readyIndex = index;
      } catch (e) {
        if (current()) indexStatus = {state: 'failed', message: e instanceof Error ? e.message : String(e)};
      }
    })();
  };
  /** An airport's parsed CIFP file (from the cache when it is in), or undefined when the X-Plane folder has no usable one for it. */
  const cifpAirport = async (key: string): Promise<CifpAirport | undefined> => {
    const generation = cifpGeneration;
    const xp = await xplane;
    const read = cifpRead;
    // The folder changed while it loaded: answer for the one open now.
    if (generation !== cifpGeneration) return cifpAirport(key);
    if (!xp || !read) return undefined;
    let airport = cifpCache.get(key);
    if (airport) cifpCache.delete(key);
    else {
      let reading = cifpReading.get(key);
      if (!reading) {
        const started = (async () => {
          const file = await read(key);
          if (!file) return undefined;
          try {
            return parseCifp(await file.text());
          } catch {
            return undefined;
          }
        })();
        reading = started;
        cifpReading.set(key, started);
        void started.finally(() => cifpReading.get(key) === started && cifpReading.delete(key));
      }
      airport = await reading;
      if (generation !== cifpGeneration) return cifpAirport(key);
      if (!airport) return undefined;
    }
    cifpCache.set(key, airport);
    if (cifpCache.size > CIFP_CACHE) cifpCache.delete(cifpCache.keys().next().value!);
    return airport;
  };
  /** An airport's CIFP procedures, placed and drawn, or undefined when the X-Plane folder has no usable CIFP file for it. */
  const cifpViews = async (key: string): Promise<ProcedureView[] | undefined> => {
    const generation = cifpGeneration;
    const airport = await cifpAirport(key);
    const xp = await xplane;
    if (generation !== cifpGeneration) return cifpViews(key);
    if (!airport || !xp || airport.procedures.length === 0) return undefined;
    const [terminal, {index}] = await Promise.all([xp.terminal(key), xp.points()]);
    const elevationFt = xp.airports.get(key)?.elevationFt ?? (await nav)?.airports.get(key)?.airport.elevationFt ?? airport.runways.find((r) => r.elevationFt !== null)?.elevationFt ?? 0;
    if (generation !== cifpGeneration) return cifpViews(key);
    return cifpProcedures(airport, {terminal, points: index, elevationFt});
  };
  /** The chart NOTAMs and country names, read the first time they're asked for. */
  let notams: Promise<{index: NotamIndex; countries: Map<string, string>}> | undefined;

  // The navigation database, read in the background once a folder is open: airports by
  // ident, runways by (table, record), frequencies and ILS by airport record, and the list
  // search runs over (the catalog's airports plus those only in the database).
  interface NavData {
    airports: Map<string, {airport: NavAirport; table: number}>;
    runways: Map<string, NavRunway[]>;
    comms: Map<number, NavComm[]>;
    ils: Map<number, NavIls[]>;
    search: Airport[];
    cycle: NavCycle;
    files: NavFiles;
  }
  let nav: Promise<NavData | null> | undefined;
  /** Idents of the airports with charts, and the GridMORA grid: worked out once per folder. */
  let chartedIdents: Set<string> | undefined;
  let moraGrid: Promise<Int16Array> | undefined;
  const loadNav = async (): Promise<NavData | null> => {
    const {folder, catalog} = ready();
    const cycles = (
      await Promise.all(
        folder.nav.map(async (files) => {
          const cycle = parseCycleXml(await files.xml.text());
          return cycle ? {...cycle, files} : undefined;
        }),
      )
    ).filter((c) => c !== undefined);
    const chosen = chooseCycle(cycles, new Date().toISOString().slice(0, 10));
    if (!chosen) return null;
    const airports = new Map<string, {airport: NavAirport; table: number}>();
    const lowUse = chosen.files.lowUse ? await openJ3n(chosen.files.lowUse) : undefined;
    for (const r of (await lowUse?.records()) ?? []) {
      const a = decodeLowUseAirport(r, lowUse!.strings);
      if (a.ident) airports.set(a.ident, {airport: a, table: LOW_USE_TABLE});
    }
    // The main table wins over the minor-airfield one for an ident in both.
    const airportTable = await openJ3n(chosen.files.airport);
    for (const r of await airportTable.records()) {
      const a = decodeAirport(r, airportTable.strings);
      if (a.ident) airports.set(a.ident, {airport: a, table: AIRPORT_TABLE});
    }
    const runways = new Map<string, NavRunway[]>();
    for (const r of await (await openJ3n(chosen.files.runway)).records()) {
      // An airport reference is (record, table).
      const table = new DataView(r.buffer, r.byteOffset).getUint32(60, true);
      if (table !== AIRPORT_TABLE && table !== LOW_USE_TABLE) continue;
      const rw = decodeRunway(r);
      const key = `${table}:${rw.airportKey}`;
      runways.set(key, [...(runways.get(key) ?? []), rw]);
    }
    // Frequencies and ILS, grouped by airport (only those of the Airport table).
    const byAirport = async <T extends {airportKey: number; airportTable: number}>(file: File | undefined, decode: (r: Uint8Array, strings: readonly string[]) => T) => {
      const map = new Map<number, T[]>();
      if (!file) return map;
      const table = await openJ3n(file);
      for (const r of await table.records()) {
        const item = decode(r, table.strings);
        if (item.airportTable === AIRPORT_TABLE) map.set(item.airportKey, [...(map.get(item.airportKey) ?? []), item]);
      }
      return map;
    };
    const [comms, ils] = await Promise.all([byAirport(chosen.files.comm, decodeComm), byAirport(chosen.files.ils, decodeIls)]);
    // Search: the catalog's airports (with charts), with their IATA codes, then the rest.
    const charted = catalog.allAirports().map((a) => ({...a, iata: airports.get(a.icao)?.airport.iata ?? '', hasCharts: true}));
    const known = new Set(charted.map((a) => a.icao));
    const others = [...airports.values()]
      .filter(({airport}) => !known.has(airport.ident))
      .map(({airport}) => ({icao: airport.ident, name: airport.name, city: airport.city, region: airport.state || airport.country, iata: airport.iata, hasCharts: false}));
    const {files: _files, ...cycle} = chosen;
    return {airports, runways, comms, ils, search: [...charted, ...others], cycle, files: chosen.files};
  };

  // Navaids, waypoints and airways are only for the map, and big (waypoints and airway
  // segments run to hundreds of thousands), so they are read the first time it opens.
  interface Navaids {
    vors: NavVor[];
    ndbs: NavNdb[];
    waypoints: NavWaypoint[];
    airways: NavAirwaySegment[];
    /** Each airspace with the boundary file its `start` and `count` refer to. */
    airspaces: (NavAirspace & {boundaries: File})[];
    firs: (NavAirspace & {boundaries: File})[];
  }
  let navaids: {files: NavFiles; data: Promise<Navaids>} | undefined;
  const readTables = async <T>(files: readonly (File | undefined)[], decode: (r: Uint8Array, strings: string[]) => T): Promise<T[]> => {
    const out: T[] = [];
    for (const file of files) {
      if (!file) continue;
      const table = await openJ3n(file);
      for (const r of await table.records()) out.push(decode(r, table.strings));
    }
    return out;
  };
  const loadNavaids = (files: NavFiles): Promise<Navaids> => {
    if (navaids?.files !== files) {
      const data = (async () => ({
        vors: await readTables([files.vor], decodeVor),
        ndbs: await readTables(files.ndb, decodeNdb),
        waypoints: await readTables(files.waypoints, decodeWaypoint),
        airways: await readTables(files.airways, decodeAirwaySegment),
        airspaces: (
          await Promise.all(
            files.airspace.map(async ({table, boundaries}) => {
              // Controlled airspace first, then special use (the order resolve.ts gives).
              const decode = table.name.toLowerCase().startsWith('ctrl') ? decodeControlledAirspace : decodeSpecialUseAirspace;
              return (await readTables([table], decode)).flatMap((a) => (a ? [{...a, boundaries}] : []));
            }),
          )
        ).flat(),
        firs: files.fir ? (await readTables([files.fir.table], decodeFir)).flatMap((a) => (a ? [{...a, boundaries: files.fir!.boundaries}] : [])) : [],
      }))();
      navaids = {files, data};
    }
    return navaids.data;
  };

  const mapArea: ChartApi['mapArea'] = async (centre, show, radiusNm, icao) => {
    const [data, xp] = await Promise.all([nav, xplane]);
    if (!data && !xp) return null;
    const distanceFromCentre = (p: LatLon) => {
      const {x, y} = project(p.lat, p.lon, centre);
      return Math.hypot(x, y);
    };
    const near = (p: LatLon) => distanceFromCentre(p) <= radiusNm;
    // X-Plane's airports in the area, at X-Plane's positions.
    const xpNear = new Map<string, LatLon>();
    let transitionAltitudeFt: number | undefined;
    let taDistance = Infinity;
    for (const [ident, a] of xp?.airports ?? []) {
      const d = distanceFromCentre(a);
      if (!(d <= radiusNm)) continue;
      xpNear.set(ident, {lat: a.lat, lon: a.lon});
      if (a.transitionAltitudeFt !== null && d < taDistance) {
        taDistance = d;
        transitionAltitudeFt = a.transitionAltitudeFt;
      }
    }
    let airports: MapData['airports'] = [];
    const runways: MapData['runways'] = [];
    const approaches: MapData['approaches'] = [];
    const charted = data ? (chartedIdents ??= new Set(data.search.filter((a) => a.hasCharts).map((a) => a.icao))) : new Set<string>();
    // With no Jeppesen folder no airport has charts, so the zoomed-out map would show none: the big civil ones stand in.
    const major = (ident: string) => !data && isMajorAirport(xp?.airports.get(ident));
    // X-Plane's runways and ILS feathers for the airports it draws; Jeppesen's are left out for those. The selected airport's
    // runways merge its CIFP file with apt.dat's; the others come from apt.dat's index alone.
    const xpDrawn = new Set<string>();
    if (xp && (show.runways || show.approaches)) {
      const selected = icao?.trim().toUpperCase();
      for (const [ident, at] of xpNear) {
        if (!charted.has(ident) && !show.allAirports && !major(ident)) continue;
        const own = readyIndex && lookupAirport(readyIndex, ident, at)?.runways;
        const merged = mergeRunways(ident === selected ? ((await cifpAirport(ident))?.runways ?? []) : [], own ?? []);
        if (merged.length === 0) continue;
        const drawn = xplaneMapRunways(merged, show.approaches ? xplaneIls(await xp.ils(ident)) : []);
        xpDrawn.add(ident);
        if (show.runways) runways.push(...drawn.runways);
        if (show.approaches) approaches.push(...drawn.approaches);
      }
    }
    if (data) for (const {airport, table} of data.airports.values()) {
      const hasCharts = charted.has(airport.ident);
      // With X-Plane, its position says whether an airport it has is in the area.
      const inArea = xp?.airports.has(airport.ident) ? xpNear.has(airport.ident) : near(airport);
      if ((!hasCharts && !show.allAirports) || !inArea) continue;
      airports.push({ident: airport.ident, name: airport.name, lat: airport.lat, lon: airport.lon, hasCharts});
      if ((!show.runways && !show.approaches) || xpDrawn.has(airport.ident)) continue;
      const ends = data.runways.get(`${table}:${airport.key}`) ?? [];
      if (show.approaches) {
        const ils = table === AIRPORT_TABLE ? (data.ils.get(airport.key) ?? []) : [];
        for (const end of ends) {
          const loc = ils.find((i) => i.runwayKey === end.key);
          approaches.push({threshold: {lat: end.lat, lon: end.lon}, courseTrue: loc ? loc.trueCourse : end.trueBearing, ...(loc && {ils: featherLabel(loc)})});
        }
      }
      if (!show.runways) continue;
      // A line per runway: from the first-named end's threshold along its true bearing.
      for (const pair of runwayPairs(ends)) {
        const end = ends.find((e) => e.ident === pair.idents.split('/')[0]);
        if (!end || !(end.lengthFt > 0)) continue;
        const nm = end.lengthFt / FEET_PER_NM;
        const b = (end.trueBearing * Math.PI) / 180;
        const to = {lat: end.lat + (nm * Math.cos(b)) / 60, lon: end.lon + (nm * Math.sin(b)) / (60 * Math.cos((end.lat * Math.PI) / 180))};
        runways.push({from: {lat: end.lat, lon: end.lon}, to});
      }
    }
    if (xp) {
      airports = mergeAirports(xpNear, airports).filter((a) => a.hasCharts || show.allAirports || major(a.ident));
    }
    const jeppesen = data ? await loadNavaids(data.files) : undefined;

    // One source per layer: with X-Plane, its navaids, waypoints and airways, and none of Jeppesen's.
    const wantPoints = show.vors || show.ndbs || show.waypoints || show.airways || (show.msa && icao !== undefined);
    const points = xp && wantPoints ? await xp.points() : undefined;
    const lines = xp ? {vors: points?.vors ?? [], ndbs: points?.ndbs ?? [], waypoints: points?.waypoints ?? [], airways: show.airways ? await xp.airways() : []} : jeppesen;

    // FIRs at every zoom (gateable on their own), then the airspace inside them once close enough.
    const airspaces = show.firs && jeppesen ? await airspacesNear(jeppesen.firs, centre, radiusNm) : [];
    // Where the airspace layer's own areas start (FIRs come first, and stay whatever the chart).
    const layerFrom = airspaces.length;
    const xpAreas = xp && (show.airspace || show.classA) ? (await xp.airspaces()).filter((a) => boundsReach(a.bounds, centre, radiusNm)) : [];
    if (show.airspace && xp) {
      // Jeppesen's areas that X-Plane does not have (most TMAs, and the kinds X-Plane never has); for those it does, Jeppesen's
      // limits text, since X-Plane writes every limit in feet and Jeppesen writes flight levels where its country does.
      const candidates = (jeppesen?.airspaces ?? []).filter((a) => boundsReach(a.bounds, centre, radiusNm)).map((a) => ({area: a, kind: a.kind, limits: limitsText(a.floor, a.ceiling), bounds: a.bounds}));
      const {add, limitsFor} = mergeAirspaces(candidates, xpAreas);
      airspaces.push(...memAirspacesNear(xpAreas.filter((a) => a.kind !== 'A').map((a) => ({...a, limits: limitsFor.get(a) ?? a.limits})), centre, radiusNm));
      airspaces.push(...(await airspacesNear(add.map((c) => c.area), centre, radiusNm)));
    } else if (show.airspace && jeppesen) {
      airspaces.push(...(await airspacesNear(jeppesen.airspaces, centre, radiusNm)));
    }
    // IFR high keeps the special-use areas of the airspace layer (they reach the flight levels) and drops B, C, D and CTRs.
    if (show.airspaceKinds === 'special-use') {
      const kept = airspaces.slice(layerFrom).filter((a) => SPECIAL_USE.has(a.kind));
      airspaces.length = layerFrom;
      airspaces.push(...kept);
    }
    if (show.classA) airspaces.push(...memAirspacesNear(xpAreas.filter((a) => a.kind === 'A'), centre, radiusNm));
    if (show.sectors && xp) airspaces.push(...memAirspacesNear(await xp.sectors(), centre, radiusNm));

    // X-Plane's holds whenever its folder is open (true courses from the magnetic model); Jeppesen's without it.
    const holdList = !show.holds ? [] : xp ? await xp.holds() : data ? await loadHolds(data.files.holds) : [];
    const msa = show.msa && icao !== undefined && xp && points ? msaAround(msaFor(icao.trim().toUpperCase(), await xp.msa(), points.index), centre, radiusNm) : [];
    return {
      centre,
      airports,
      runways,
      approaches,
      // ILS DMEs are listed with the VORs; the airport panel has them with their ILS.
      vors: show.vors && lines ? lines.vors.filter((v) => v.type && !isLocalizerChannel(v.mhz) && near(v)) : [],
      ndbs: show.ndbs && lines ? lines.ndbs.filter(near) : [],
      waypoints: show.waypoints && lines ? lines.waypoints.filter(near) : [],
      // An enroute chart keeps its own level of airways; one without a level (Jeppesen's) is kept.
      airways: show.airways && lines ? lines.airways.filter((a) => (near(a.from) || near(a.to)) && (show.airwayLevel === undefined || a.high === undefined || a.high === (show.airwayLevel === 'high'))) : [],
      airspaces,
      obstacles: data ? await obstaclesAround(data.files.obstacles, centre, radiusNm, show.obstacleAgl) : [],
      holds: holdList.filter(near),
      msa,
      ...(transitionAltitudeFt !== undefined && {transitionAltitudeFt}),
    };
  };

  // The holding patterns, read once: one of each pattern (a fix often has the same one for
  // several uses, at different altitudes).
  let holds: {file?: File; data: Promise<Hold[]>} | undefined;
  const loadHolds = (file?: File): Promise<Hold[]> => {
    if (holds?.file !== file || !holds) {
      holds = {
        file,
        data: file
          ? openJ3n(file)
              .then(async (t) => {
                const seen = new Set<string>();
                return (await t.records()).map(decodeHold).filter((h) => {
                  const key = holdKey(h);
                  if (seen.has(key)) return false;
                  seen.add(key);
                  return true;
                });
              })
              .catch(() => [])
          : Promise.resolve([]),
      };
    }
    return holds.data;
  };

  // Each obstacle table's header is read once; the latitudes on screen are read as asked for.
  const obstacleTables = new Map<File, Promise<J3nTable | undefined>>();
  const obstaclesAround = async (files: NavFiles['obstacles'], centre: LatLon, radiusNm: number, minAgl: number): Promise<Obstacle[]> => {
    const found = await Promise.all(
      obstacleFiles([...files.keys()], minAgl).map(async (name) => {
        const file = files.get(name)!;
        let table = obstacleTables.get(file);
        if (!table) obstacleTables.set(file, (table = openJ3n(file).catch(() => undefined)));
        const t = await table;
        return t ? obstaclesNear(t, file, centre, radiusNm).catch(() => []) : [];
      }),
    );
    return found.flat().sort((a, b) => b.agl - a.agl);
  };

  // Lists over both databases' airports, made once per open Jeppesen folder, its database and X-Plane's.
  let airportLists: {folder: typeof state; data: NavData | null | undefined; xp: XplaneNav | undefined; index: AirportIndex | undefined; search: Airport[]; points: {icao: string; lat: number; lon: number}[]} | undefined;
  const bothAirports = async () => {
    const folder = state;
    const [data, xp] = await Promise.all([nav, xplane]);
    const index = readyIndex;
    if (!airportLists || airportLists.folder !== folder || airportLists.data !== data || airportLists.xp !== xp || airportLists.index !== index) {
      const jeppesen = data ? data.search : (folder?.catalog.allAirports() ?? []);
      const known = new Set(jeppesen.map((a) => a.icao));
      const search = [...jeppesen];
      const points = new Map<string, {icao: string; lat: number; lon: number}>();
      for (const {airport} of data?.airports.values() ?? []) points.set(airport.ident, {icao: airport.ident, lat: airport.lat, lon: airport.lon});
      for (const [icao, meta] of xp?.airports ?? []) {
        const named = index && lookupAirport(index, icao, meta);
        if (!known.has(icao)) search.push({icao, name: named?.name ?? '', city: named?.city ?? '', region: meta.region, hasCharts: false});
        // X-Plane's position wins, as on the map.
        points.set(icao, {icao, lat: meta.lat, lon: meta.lon});
      }
      airportLists = {folder, data, xp, index, search, points: [...points.values()]};
    }
    return airportLists;
  };

  const ready = () => {
    if (!state) throw new Error('No chart folder is open.');
    return state;
  };

  /** An airport the Jeppesen data lacks, from X-Plane: Custom Data and aptmeta, with apt.dat's names and frequencies once its index is ready. */
  const xplaneInfo = async (key: string): Promise<AirportInfo | null> => {
    const xp = await xplane;
    const meta = xp?.airports.get(key);
    if (!xp || !meta) return null;
    const airport = readyIndex && lookupAirport(readyIndex, key, meta);
    const [cifp, rows] = await Promise.all([cifpAirport(key), xp.ils(key)]);
    return xplaneAirportInfo(key, {meta, runways: mergeRunways(cifp?.runways ?? [], airport?.runways ?? []), ils: xplaneIls(rows), airport, cycle: xp.cycle});
  };

  const chartApi: ChartApi = {
    async open(folder) {
      const [index, airports, charts, ctypes] = await Promise.all([
        readChartsIndex(folder.chartsBin),
        dbfRows(folder.airportsDbf),
        dbfRows(folder.chartsDbf),
        dbfRows(folder.ctypesDbf),
      ]);
      // The VFR charts, when the folder has them: same container and catalog formats.
      let vfrIndex: Map<string, ChartEntry> | undefined;
      let vfr: VfrTables | undefined;
      if (folder.vfr) {
        const [vIndex, vAirports, vCharts] = await Promise.all([readChartsIndex(folder.vfr.chartsBin), dbfRows(folder.vfr.airportsDbf), dbfRows(folder.vfr.chartsDbf)]);
        vfrIndex = vIndex;
        vfr = {airports: vAirports, charts: vCharts, available: new Set(vIndex.keys())};
      }
      const catalog = Catalog.build(airports, charts, ctypes, new Set(index.keys()), vfr);
      // An unreadable or missing line-style file only costs dash patterns: lines are drawn solid.
      let lineStyles: Map<number, LineStyle> | undefined;
      if (folder.tls) {
        try {
          lineStyles = parseTls(new Uint8Array(await folder.tls.arrayBuffer()));
        } catch {
          lineStyles = undefined;
        }
      }
      // Likewise the symbol file: without it symbol-styled lines are drawn solid.
      let symbols: Map<string, SymbolPicture> | undefined;
      if (folder.symbols) {
        try {
          symbols = parseSymbolFile(new Uint8Array(await folder.symbols.arrayBuffer()));
        } catch {
          symbols = undefined;
        }
      }
      const countryOf = new Map<string, string>();
      for (const row of [...(vfr?.airports ?? []), ...airports]) if (row['F5_6'] && row['J5_3']) countryOf.set(row['F5_6'].toUpperCase(), row['J5_3'].toUpperCase());
      state = {folder, index, vfrIndex, catalog, lineStyles, symbols, countryOf};
      notams = undefined;
      nav = loadNav().catch(() => null);
      chartedIdents = undefined;
      moraGrid = undefined;
      let fontNames: [number, string][] = [];
      if (folder.tfl) {
        try {
          fontNames = [...parseTfl(new Uint8Array(await folder.tfl.arrayBuffer()))];
        } catch {
          // An unreadable font list only costs the chart fonts; text falls back to sans-serif.
        }
      }
      return {
        airports: airports.length,
        charts: charts.length,
        missingFonts: folder.fonts.length === 0,
        missingLineStyles: !lineStyles?.size,
        missingSymbols: !symbols?.size,
        fontNames,
      };
    },

    async openXplane(folder, remote) {
      const loading = loadXplaneNav(folder);
      xplane = loading;
      cifpRead = cifpSource(folder, remote);
      cifpGeneration++;
      cifpCache.clear();
      cifpReading.clear();
      startAirportIndex(folder.remoteAptDat ?? (folder.aptDat && fileAptDat(folder.aptDat)));
      const {cycle, airports, missing} = await loading;
      // A remembered handle whose permission has lapsed can't be read from the worker; say so now, not at the first airport.
      const cifpPermissionLost = (await folder.baseDir?.queryPermission?.({mode: 'read'}).catch(() => 'denied')) === 'denied';
      return {cycle, airports: airports.size, missing, ...(cifpPermissionLost && {cifpPermissionLost})};
    },

    async openServerFolders(appRoot) {
      const errors: string[] = [];
      // Each folder on its own: one the server lacks, or can't give, leaves the other open.
      const openKind = async <T>(kind: 'jeppesen' | 'xplane', open: (files: PickedFile[]) => Promise<T>): Promise<T | undefined> => {
        const name = kind === 'jeppesen' ? 'Jeppesen' : 'X-Plane';
        try {
          return await open(await remoteFolder(kind, appRoot));
        } catch (e) {
          if (e instanceof NoRemoteFolderError) return undefined;
          if (e instanceof MissingDataError) errors.push(`Kakunōko's ${name} folder is missing ${e.missing.join(', ')}.`);
          else if (e instanceof MissingXplaneDataError) errors.push(`Kakunōko's ${name} folder has no earth_nav.dat.`);
          else errors.push(`Couldn't open Kakunōko's ${name} folder: ${e instanceof Error ? e.message : String(e)}`);
          return undefined;
        }
      };
      const [jeppesen, xplaneOpened] = await Promise.all([openKind('jeppesen', (files) => chartApi.open(resolveDataFolder(files))), openKind('xplane', async (files) => chartApi.openXplane(await withServerAptDat(resolveXplaneFolder(files), appRoot), {appRoot}))]);
      return {...(jeppesen && {jeppesen}), ...(xplaneOpened && {xplane: xplaneOpened}), errors};
    },

    async cifpPermissionLost() {
      return permissionLost();
    },

    async airportIndexStatus() {
      return indexStatus;
    },

    async closeXplane() {
      startAirportIndex(undefined);
      xplane = undefined;
      cifpRead = undefined;
      cifpGeneration++;
      cifpCache.clear();
      cifpReading.clear();
    },

    async closeJeppesen() {
      state = undefined;
      nav = undefined;
      notams = undefined;
      navaids = undefined;
      holds = undefined;
      chartedIdents = undefined;
      moraGrid = undefined;
      obstacleTables.clear();
    },

    async aptMeta(icao) {
      return (await xplane)?.airports.get(icao.trim().toUpperCase()) ?? null;
    },

    async searchAirports(query) {
      return rankAirports((await bothAirports()).search, query);
    },

    async chartsFor(icao) {
      return state ? state.catalog.chartsFor(icao) : [];
    },

    async airportInfo(icao) {
      const key = icao.trim().toUpperCase();
      const data = await nav;
      const found = data?.airports.get(key);
      if (!data || !found) return xplaneInfo(key);
      const {airport, table} = found;
      const ends = data.runways.get(`${table}:${airport.key}`) ?? [];
      const ils = (table === AIRPORT_TABLE ? (data.ils.get(airport.key) ?? []) : [])
        .map(({ident, mhz, magneticCourse, glideslope, thresholdCrossingFt, runwayKey}) => ({runway: ends.find((e) => e.key === runwayKey)?.ident ?? '', ident, mhz, magneticCourse, glideslope, thresholdCrossingFt}))
        .sort((a, b) => a.runway.localeCompare(b.runway, 'en', {numeric: true}));
      const main = table === AIRPORT_TABLE;
      return {airport, runways: runwayPairs(ends), frequencies: main ? frequencyGroups(data.comms.get(airport.key) ?? []) : [], ils: main ? ils : [], cycle: data.cycle};
    },

    async mapData(icao, radiusNm) {
      const [data, xp] = await Promise.all([nav, xplane]);
      const key = icao.trim().toUpperCase();
      const airport = xp?.airports.get(key) ?? data?.airports.get(key)?.airport;
      // Everything on: around an airport the map shows all it has, at full detail.
      const show: EffectiveShow = {allAirports: true, runways: true, approaches: true, vors: true, ndbs: true, airways: true, airspace: true, waypoints: true, holds: true, obstacleAgl: 100, firs: true, classA: true, sectors: true, msa: true};
      return airport ? mapArea({lat: airport.lat, lon: airport.lon}, show, radiusNm, key) : null;
    },

    mapArea,

    async fixesNear(wanted) {
      const [data, xp] = await Promise.all([nav, xplane]);
      if (wanted.length === 0) return {};
      // X-Plane's records when that folder is open, as on the map.
      const all = xp ? await xp.points() : data ? await loadNavaids(data.files) : undefined;
      if (!all) return {};
      const names = new Set(wanted.map((w) => w.name.toUpperCase()));
      // One pass over the tables, keeping only the names asked for.
      const found = new Map<string, LatLon[]>();
      for (const table of [all.waypoints, all.vors, all.ndbs] as const) {
        for (const f of table) {
          if (!names.has(f.ident)) continue;
          found.set(f.ident, [...(found.get(f.ident) ?? []), {lat: f.lat, lon: f.lon}]);
        }
      }
      const out: Record<string, LatLon> = {};
      for (const w of wanted) {
        const candidates = found.get(w.name.toUpperCase());
        if (!candidates?.length) continue;
        const dist = (p: LatLon) => Math.hypot(p.lat - w.near.lat, (p.lon - w.near.lon) * Math.cos((w.near.lat * Math.PI) / 180));
        out[w.name] = candidates.reduce((best, p) => (dist(p) < dist(best) ? p : best));
      }
      return out;
    },

    async nearestAirport(lat, lon, maxNm) {
      const {points} = await bothAirports();
      return points.length === 0 ? null : nearestOf(points, {lat, lon}, maxNm);
    },

    async notamsFor(icao) {
      if (!state) return {airport: []};
      const {folder, countryOf} = state;
      notams ??= (async () => {
        const index: NotamIndex = {byAirport: new Map(), byCountry: new Map()};
        for (const {table, memo, source} of folder.notams) {
          try {
            buildNotams(await dbfRows(table), openMemo(new Uint8Array(await memo.arrayBuffer())), source, index);
          } catch {
            // An unreadable NOTAM table only costs its NOTAMs.
          }
        }
        const countries = new Map<string, string>();
        if (folder.countryDbf) for (const row of await dbfRows(folder.countryDbf).catch(() => [])) countries.set((row['J5_3'] ?? '').toUpperCase(), row['CNTRY_NAME'] ?? '');
        return {index, countries};
      })();
      const {index, countries} = await notams;
      const key = icao.trim().toUpperCase();
      const today = new Date().toISOString().slice(0, 10);
      const code = countryOf.get(key);
      const country = code ? currentNotams(index.byCountry.get(code) ?? [], today) : [];
      return {airport: currentNotams(index.byAirport.get(key) ?? [], today), ...(code && country.length > 0 && {country: {code, name: countries.get(code) || code, notams: country}})};
    },

    async procedures(icao) {
      const key = icao.trim().toUpperCase();
      const fromCifp = await cifpViews(key);
      if (fromCifp) return fromCifp;
      const data = await nav;
      if (!data) return [];
      const {files} = data;
      const airport = data.airports.get(key)?.airport;
      // One record per fix, read as needed; each table's header once.
      const tables = new Map<File, Promise<J3nTable | undefined>>();
      const header = (file: File) => {
        let t = tables.get(file);
        if (!t) tables.set(file, (t = openJ3n(file).catch(() => undefined)));
        return t;
      };
      const fixes = new Map<string, Promise<{ident: string; lat: number; lon: number} | undefined>>();
      const fixAt = (table: number, k: number) => {
        const id = `${table}:${k}`;
        let found = fixes.get(id);
        if (!found) {
          const file = files.fixTables[table];
          found = file
            ? header(file).then(async (t) => {
                if (!t || k >= t.count) return undefined;
                const at = t.recordsOffset + k * t.recordSize;
                const r = new Uint8Array(await file.slice(at, at + t.recordSize).arrayBuffer());
                const v = new DataView(r.buffer);
                return {ident: text(r, 24, 8), lat: v.getInt32(16, true) / DEGREE, lon: v.getInt32(20, true) / DEGREE};
              })
            : Promise.resolve(undefined);
          fixes.set(id, found);
        }
        return found;
      };
      const read = async (kind: 'SID' | 'STAR', file?: File): Promise<ProcedureView[]> => {
        if (!file) return [];
        const t = await header(file);
        if (!t) return [];
        const procs = groupProcedures(await legsFor(t, file, key).catch(() => []));
        return Promise.all(
          procs.map(async (p) => ({
            kind,
            name: p.name,
            source: 'jeppesen' as const,
            routes: await Promise.all(
              p.routes.map(async (r) => {
                // A SID starts at its runway, or at the airport when the route serves several.
                const runway = kind === 'SID' && r.legs[0]?.runway !== undefined ? await fixAt(6, r.legs[0].runway) : undefined;
                const start = kind === 'SID' ? (runway ?? (airport ? {ident: airport.ident, lat: airport.lat, lon: airport.lon} : undefined)) : undefined;
                const at = (ref?: {key: number; table: number}) => (ref ? fixAt(ref.table, ref.key) : Promise.resolve(undefined));
                const placed = await Promise.all(
                  r.legs.map(async (l): Promise<PlacedLeg> => {
                    const fix = await at(l.fix);
                    // A code we don't know draws as it always has: to its fix, or else along its course.
                    return {path: pathTerm(l.code) ?? (fix ? 'TF' : 'CF'), course: l.course, altitudeFt: l.altitudeFt, fix, navaid: await at(l.navaid), centre: await at(l.centre)};
                  }),
                );
                const points: ProcedureFix[] = [];
                for (const f of [start, ...placed.map((l) => l.fix)]) if (f && (points.at(-1)?.ident !== f.ident || points.at(-1)?.lat !== f.lat)) points.push({ident: f.ident, lat: f.lat, lon: f.lon, role: null, flyOver: false});
                const geometry = routeGeometry(placed, {start, variation: airport?.magneticVariation ?? 0, elevationFt: airport?.elevationFt ?? 0});
                return {transition: r.transition, runwayTransition: r.runwayTransition, points, part: 'route' as const, ...geometry};
              }),
            ),
          })),
        );
      };
      const [sids, stars] = await Promise.all([read('SID', files.sid), read('STAR', files.star)]);
      return [...sids, ...stars];
    },

    async mora() {
      const xp = await xplane;
      if (xp) return xp.mora();
      const file = (await nav)?.files.mora;
      if (!file) return null;
      return (moraGrid ??= openJ3n(file).then(async (t) => decodeMora(await t.records())));
    },

    async loadChart(fileName, picture = 1, source = 'terminal') {
      const {folder, index, vfrIndex, lineStyles, symbols} = ready();
      const vfr = source === 'vfr';
      const container = vfr ? 'VFRCharts.bin' : 'Charts.bin';
      const entry = (vfr ? vfrIndex : index)?.get(fileName.toUpperCase());
      const bin = vfr ? folder.vfr?.chartsBin : folder.chartsBin;
      if (!entry || !bin) {
        throw {name: fileName, offset: null, message: `${fileName} is not in ${container}`} satisfies ChartLoadError;
      }
      try {
        return parseTcl(await readChartBytes(bin, entry), picture, {lineStyles, symbols});
      } catch (e) {
        const offset = e instanceof TclFormatError ? e.offset : null;
        const message = e instanceof Error ? e.message.replace(/ \(at byte \d+\)$/, '') : String(e);
        throw {name: fileName, offset, message} satisfies ChartLoadError;
      }
    },
  };
  return chartApi;
}

const boundaryFiles = new WeakMap<File, ReturnType<typeof openJ3g>>();
/** Outlines already read, by airspace record: panning the map asks for the same ones again. */
const outlines = new WeakMap<NavAirspace, Promise<LatLon[][]>>();

/** The outlines of the airspaces whose bounds reach the area: only their boundary records are read. */
async function airspacesNear(airspaces: readonly (NavAirspace & {boundaries: File})[], centre: LatLon, radiusNm: number): Promise<MapData['airspaces']> {
  const near = airspaces.filter((a) => boundsReach(a.bounds, centre, radiusNm));
  return Promise.all(
    near.map(async (a) => {
      let rings = outlines.get(a);
      if (!rings) {
        let file = boundaryFiles.get(a.boundaries);
        if (!file) boundaryFiles.set(a.boundaries, (file = openJ3g(a.boundaries)));
        const opened = file;
        outlines.set(a, (rings = opened.then(async (f) => outline(await f.read(a.start, a.count)))));
      }
      return {name: a.name, kind: a.kind, rings: await rings, limits: limitsText(a.floor, a.ceiling)};
    }),
  );
}

/**
 * The ArrayBuffers in a display list, for comlink.transfer. The symbol pictures in
 * `list.symbols` are shared by every chart of the folder, so theirs are copied, not moved.
 */
export function transferables(list: DisplayList): ArrayBuffer[] {
  const out = new Set<ArrayBuffer>();
  for (const c of list.commands) {
    const arrays = c.kind === 'polyline' || c.kind === 'fill' ? [c.points] : c.kind === 'region' ? c.parts.map((p) => p.points) : [];
    for (const a of arrays) if (a.buffer instanceof ArrayBuffer) out.add(a.buffer);
    if (c.kind === 'raster' && c.rgba.buffer instanceof ArrayBuffer) out.add(c.rgba.buffer);
    if (c.kind === 'stamps' && c.transforms.buffer instanceof ArrayBuffer) out.add(c.transforms.buffer);
  }
  return [...out];
}
