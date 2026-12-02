import {wrap} from 'comlink';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {Airport, ChartGroup, ChartRecord} from '../catalog/catalog.ts';
import type {ParsedPlan} from '../flightplan/fms.ts';
import {isPlan, type Briefing} from '../flightplan/briefing.ts';
import {approachCharts} from '../flightplan/approaches.ts';
import {recommendedApproaches, recommendedFirst} from '../flightplan/recommended-approaches.ts';
import {readProcedures} from './cifp-status.ts';
import {planApproach, planApproachNote} from '../flightplan/plan-approach.ts';
import {planFromUrl} from '../flightplan/url.ts';
import {defaultFontFamily, fallbackFaces, fontCellResolver, fontFamilyResolver, loadFonts} from '../fonts/load.ts';
import {idbHandleStoreFor, reopenSavedFolderWithHandle, type DirHandle, type FolderKind} from '../folder/pick.ts';
import {remoteFolder} from '../folder/remote.ts';
import {MissingDataError, resolveDataFolder, type PickedFile} from '../folder/resolve.ts';
import {MissingXplaneDataError, resolveXplaneFolderWithRoot} from '../folder/xplane.ts';
import {servedByKuukou} from '../serve-mode.ts';
import {kuukouSimBase} from '../sim/xplane.ts';
import type {AptMeta} from 'kyouyuu/xplane/aptmeta';
import type {EffectiveShow} from '../map/layers.ts';
import type {RenderOptions} from '../render/canvas.ts';
import type {DisplayList} from '../tcl/display-list.ts';
import type {AirportIndexStatus, AirportInfo, AirportNotams, ChartApi, ChartLoadError, OpenResult, ProcedureView, XplaneOpenResult} from '../worker/api.ts';
import {AirportMeta} from './airport-meta.tsx';
import {features, FOLDER_NAMES, HELD_PLAN_MESSAGE, keptView, liveSim, shownView, type FolderState, type View} from './folders.ts';
import {AirportSearch} from './airport-search.tsx';
import {BriefView} from './brief-view.tsx';
import {ChartList} from './chart-list.tsx';
import {loadStoredBriefing, storeBriefing} from './briefing-store.ts';
import {briefingSource} from './source-text.ts';
import {LoadFlightPlan} from './load-flightplan.tsx';
import {SimbriefButton} from './simbrief-button.tsx';
import {ChartView} from './chart-view.tsx';
import {FamilyBar} from './family-bar.tsx';
import {FolderMenu, FolderPicker, ServerWithoutFolders} from './folder-picker.tsx';
import {latestOnly} from './latest.ts';
import {MapView} from './map-view.tsx';
import {AUTO_SELECT_NM, shouldAutoSelect} from './sim-autoselect.ts';
import {SimConnect} from './sim-connect.tsx';
import {StatusBar} from './status-bar.tsx';
import type {GfsFields} from 'kyouyuu/gfs/fields';
import {useWinds} from './use-winds.ts';
import {SIM_WX_NEAR_NM} from '../sim/sim-weather.ts';
import {distanceNm} from '../sim/nearest.ts';
import {AirportWeather} from './airport-weather.tsx';
import {Pinboard} from './pinboard.tsx';
import {isPinned, loadPins, pinKey, planPins, savePins, togglePin, withApproachPin, withAutoPins, type Pin} from './pins.ts';
import {useTheme, type ThemeChoice} from './theme.ts';
import {TracksControl} from './tracks-control.tsx';
import {useOceanicTracks} from './use-oceanic-tracks.ts';
import {useHazards} from './use-hazards.ts';
import {HazardsControl} from './hazards-control.tsx';
import {useOnline} from './use-online.ts';
import {OnlineAtc} from './online-atc.tsx';
import {INFO_TAB} from './chart-tabs.ts';
import {useAirportWx} from './use-airport-wx.ts';
import {useActiveWaypoint} from './use-active-waypoint.ts';
import {useTuning} from './use-tuning.ts';
import {useXplane} from './use-xplane.ts';
import {WindsControl} from './winds-control.tsx';

const NO_GROUPS: ReadonlySet<number> = new Set();

const FLIGHTPLAN_KEY = 'koukuuzu.flightplan';

function loadStoredPlan(): ParsedPlan | null {
  try {
    const raw = localStorage.getItem(FLIGHTPLAN_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isPlan(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function samePlan(a: ParsedPlan, b: ParsedPlan | null): boolean {
  if (!b || a.origin !== b.origin || a.dest !== b.dest || a.points.length !== b.points.length) return false;
  return a.points.every((p, i) => p.ident === b.points[i]!.ident);
}

function storePlan(plan: ParsedPlan | null): void {
  try {
    if (plan) localStorage.setItem(FLIGHTPLAN_KEY, JSON.stringify(plan));
    else localStorage.removeItem(FLIGHTPLAN_KEY);
  } catch {
    // Best-effort: a private window or a full quota just means no persistence.
  }
}

function isLoadError(e: unknown): e is ChartLoadError {
  return typeof e === 'object' && e !== null && 'name' in e && 'offset' in e && 'message' in e;
}

function describeError(e: unknown, fileName: string): string {
  if (isLoadError(e)) return e.offset === null ? e.message : `Couldn't read ${e.name} at byte ${e.offset}: ${e.message}`;
  return `Couldn't read ${fileName}: ${e instanceof Error ? e.message : String(e)}`;
}

const THEMES: readonly (readonly [ThemeChoice, string])[] = [
  ['auto', 'Auto'],
  ['light', 'Light'],
  ['dark', 'Dark'],
];
/** The phone header's theme button: Auto → Light → Dark → Auto. */
const nextTheme = (c: ThemeChoice): ThemeChoice => THEMES[(THEMES.findIndex(([value]) => value === c) + 1) % THEMES.length]![0];

export function App() {
  const api = useMemo(() => wrap<ChartApi>(new Worker(new URL('../worker/worker.ts', import.meta.url), {type: 'module'})), []);
  // Which folders are open (either is enough), and whether this page is served by a Kuukou server (which holds them).
  const [folders, setFolders] = useState<FolderState>({jeppesen: 'none', xplane: 'none'});
  const [served, setServed] = useState(false);
  // Until the remembered folders (or the server's) have been tried, nothing is shown.
  const [started, setStarted] = useState(false);
  const [busy, setBusy] = useState<FolderKind>();
  // Folders from an earlier visit that need a click to regain permission.
  const [reopenable, setReopenable] = useState<FolderKind[]>([]);
  const [folderError, setFolderError] = useState<string>();
  const [xplaneInfo, setXplaneInfo] = useState<XplaneOpenResult>();
  // Bumped whenever a folder opens or goes: the map and the selected airport are read again.
  const [dataVersion, setDataVersion] = useState(0);
  const [missingFonts, setMissingFonts] = useState(false);
  const [fontFiles, setFontFiles] = useState<{names: ReadonlyMap<number, string>; loaded: readonly string[]}>({names: new Map(), loaded: []});
  const [missingStyles, setMissingStyles] = useState({lineStyles: false, symbols: false});
  const [airport, setAirport] = useState<Airport>();
  const [groups, setGroups] = useState<ChartGroup[]>([]);
  const [info, setInfo] = useState<AirportInfo | null>(null);
  const [meta, setMeta] = useState<AptMeta | null>(null);
  const [notams, setNotams] = useState<AirportNotams | null>(null);
  const [chart, setChart] = useState<ChartRecord>();
  const [list, setList] = useState<DisplayList | null>(null);
  const [chartError, setChartError] = useState<string>();
  /** The chart being opened, named for the view while the worker reads it. */
  const [opening, setOpening] = useState<string>();
  const [mode, setMode] = useState<View>('charts');
  const feature = features(folders);
  const phase: 'starting' | 'picking' | 'ready' = !started ? 'starting' : feature.map ? 'ready' : 'picking';
  // The live-sim group shows with the X-Plane folder, or served by a Kuukou server. Its tune buttons come with
  // it: behind the server they write under its sim-control lock.
  const live = liveSim(folders, served);
  const canTune = live;
  const [mora, setMora] = useState<Int16Array | null>(null);
  const [debugUnknown, setDebugUnknown] = useState(true);
  const [showHidden, setShowHidden] = useState(false);
  const [fontFamily, setFontFamily] = useState<(font: number) => string>(() => defaultFontFamily);
  const [cellHeight, setCellHeight] = useState<(font: number) => number | undefined>(() => () => undefined);
  // Worker replies can arrive out of order; only the latest request of each kind may land.
  const chartRequest = useRef(latestOnly()).current;
  const airportRequest = useRef(latestOnly()).current;
  const destApproachRequest = useRef(latestOnly()).current;
  // The live X-Plane connection (opt-in: nothing connects until the user presses Connect).
  // Served by a Kuukou server, the sim is reached through the server's relay beside the app.
  const sim = useXplane(served ? {base: kuukouSimBase(new URL('.', document.baseURI).href)} : undefined);
  // Test seam: e2e stubs the GFS reader through a window global; absent in production, so the real reader is built.
  const testWindsFields = typeof window !== 'undefined' ? (window as unknown as {__windsFields?: Pick<GfsFields, 'windField'>}).__windsFields : undefined;
  const winds = useWinds(testWindsFields ? {fields: testWindsFields} : undefined);
  const {state: simState, ownship, ownshipRef, trail} = sim;
  const tuning = useTuning(sim.tune, simState === 'connected', served ? {control: sim.control, take: sim.takeControl} : undefined);
  // The map follows the ownship while connected; a manual pan breaks it, the Follow control resumes it.
  const [follow, setFollow] = useState(false);
  // Track-up (heading-up) rotation: a sub-mode of the map's follow. On only while following; any follow
  // break (pan/zoom/pinch) or disconnect returns it to north-up. Off by default.
  const [trackUp, setTrackUp] = useState(false);
  // The plate's own follow, separate from the map's: on when connected with a georeferenced plate open.
  const [plateFollow, setPlateFollow] = useState(false);
  // The last airport selected (auto or manual): auto-select defers to it and debounces off its time.
  const lastSelected = useRef<{icao: string; at: number} | null>(null);
  // The imported flight plan: the flight line on the map and its route charts. Restored from the last session.
  const [flightPlan, setFlightPlan] = useState<ParsedPlan | null>(loadStoredPlan);
  // The SimBrief briefing the plan came from, if any, kept in this browser. Kept only while
  // it still describes the stored plan; a .fms, a ?plan= link or Clear drops it.
  const [briefing, setBriefing] = useState<Briefing | null>(() => {
    const b = loadStoredBriefing();
    return b && samePlan(b.plan, flightPlan) ? b : null;
  });
  // A SimBrief fetch answers only if no other plan was loaded or cleared while it was in flight.
  const simbriefRequest = useRef(latestOnly()).current;
  const [destApproaches, setDestApproaches] = useState<ChartRecord[]>([]);
  // Of the destination's approaches, the ones the plan points to (its own approach, then those to its runway).
  const [recommended, setRecommended] = useState<ChartRecord[]>([]);
  const [flightPlanError, setFlightPlanError] = useState<string>();
  // The pinboard: charts kept to hand, the viewer's own and those pinned for the loaded plan. Remembered.
  const [pins, setPinsState] = useState<Pin[]>(loadPins);
  const setPins = useCallback((next: (pins: Pin[]) => Pin[]) => {
    setPinsState((prev) => {
      const out = next(prev);
      savePins(out);
      return out;
    });
  }, []);
  const planPinRequest = useRef(latestOnly()).current;
  // The plan loaded now, for work that finishes later to check it is still the plan it began for.
  const loadedPlan = useRef(flightPlan);
  useEffect(() => {
    loadedPlan.current = flightPlan;
  }, [flightPlan]);
  // Whether the plan was there when the page opened (restored from the browser), not loaded just now.
  const planRestored = useRef(flightPlan !== null);
  // A plan pins its airports' diagrams and the charts of the SID and STAR it names; a new plan replaces
  // those, and clearing it takes them away. Keyed on the plan itself, so reopening the page doesn't re-pin
  // what the viewer has since unpinned.
  const pinnedFor = useRef<ParsedPlan | null | undefined>(undefined);
  // Only with both folders: the charts to pin, and the plan to pin them for. Until then nothing is touched.
  const pinsForPlan = feature.charts && feature.sim;
  useEffect(() => {
    if (!pinsForPlan) return;
    const first = pinnedFor.current === undefined;
    if (pinnedFor.current === flightPlan) return;
    pinnedFor.current = flightPlan;
    const current = planPinRequest();
    if (!flightPlan) {
      // The first run with no plan is the page opening: leave what was stored alone.
      if (!first) setPins((prev) => withAutoPins(prev, []));
      return;
    }
    // A plan restored when the page opens was pinned in an earlier visit: its pins are already stored.
    if (first && planRestored.current) return;
    void Promise.all([api.chartsFor(flightPlan.origin), api.chartsFor(flightPlan.dest)])
      .then(([origin, dest]) => {
        if (current()) setPins((prev) => withAutoPins(prev, planPins(flightPlan, origin, dest)));
      })
      .catch(() => {});
  }, [flightPlan, pinsForPlan, api, planPinRequest, setPins]);
  // The oceanic tracks (North Atlantic and Pacific): opt-in, their named fixes placed from the folder's navigation database.
  const findFixes = useCallback((wanted: {name: string; near: {lat: number; lon: number}}[]) => api.fixesNear(wanted), [api]);
  const natTracks = useOceanicTracks(findFixes);
  const weatherHazards = useHazards(feature.sim);
  // VATSIM traffic and controllers: opt-in; one hook for the map and the Info tab (VATSpy loads once per hook).
  const online = useOnline(feature.sim);
  // The selected airport's METAR and TAF: opt-in, off until the viewer turns it on.
  const weather = useAirportWx(feature.sim ? airport?.icao : undefined);
  // The sim's weather counts as this airport's only while the aircraft is at it: X-Plane reports the
  // weather where the aircraft is, not at an airport of your choosing.
  const simWxHere = sim.weather && ownship && info && distanceNm(ownship, info.airport) <= SIM_WX_NEAR_NM ? sim.weather : null;
  // Light or dark: Auto follows the computer. Dark also draws night charts and a dark map.
  const {choice: themeChoice, theme, setChoice: setThemeChoice} = useTheme();
  const dark = theme === 'dark';
  // The route point being flown to: shared by the map's readout and the strip's written route.
  const activeWaypoint = useActiveWaypoint(flightPlan, ownship);

  // The open chart belongs to the Jeppesen folder: it goes when that folder changes or goes. The selected
  // airport stays, and is read again from what is open then.
  const dropChart = () => {
    chartRequest();
    setOpening(undefined);
    setChart(undefined);
    setList(null);
    setChartError(undefined);
  };

  const applyJeppesen = useCallback((result: OpenResult, fonts: Awaited<ReturnType<typeof loadFonts>>) => {
    setMissingFonts(result.missingFonts || fonts.loaded.length === 0);
    setMissingStyles({lineStyles: result.missingLineStyles, symbols: result.missingSymbols});
    setFontFamily(() => fontFamilyResolver(new Map(result.fontNames), fonts.loaded));
    setFontFiles({names: new Map(result.fontNames), loaded: fonts.loaded});
    setCellHeight(() => fontCellResolver(new Map(result.fontNames), fonts.cellHeights));
  }, []);

  /** Opens a picked folder of either kind; a folder of that kind already open is replaced only once the new one has opened. */
  const openFolder = useCallback(
    async (kind: FolderKind, files: PickedFile[], handle?: DirHandle) => {
      setBusy(kind);
      setFolderError(undefined);
      try {
        if (kind === 'jeppesen') {
          const folder = resolveDataFolder(files);
          const [result, fonts] = await Promise.all([api.open(folder), loadFonts(folder.fonts)]);
          applyJeppesen(result, fonts);
        } else {
          setXplaneInfo(await api.openXplane(await resolveXplaneFolderWithRoot(files, handle)));
        }
        setFolders((f) => ({...f, [kind]: 'open'}));
        setReopenable((r) => r.filter((k) => k !== kind));
        setMora(null);
        setDataVersion((v) => v + 1);
        return true;
      } catch (e) {
        setFolderError(
          e instanceof MissingDataError
            ? `That folder doesn't contain the chart data. Missing: ${e.missing.join(', ')}. Pick the Jeppesen folder or its TerminalCharts folder.`
            : e instanceof MissingXplaneDataError
              ? `${e.message}.`
              : `Couldn't open the folder: ${e instanceof Error ? e.message : String(e)}`,
        );
        return false;
      } finally {
        setBusy(undefined);
      }
    },
    [api, applyJeppesen],
  );

  // A folder picked from the start screen or the header.
  const pickedFolder = (kind: FolderKind, files: PickedFile[], handle?: DirHandle) => {
    void openFolder(kind, files, handle).then((ok) => {
      if (ok && kind === 'jeppesen') dropChart();
    });
  };

  // Removing a folder closes it and forgets it; what the browser keeps (plan, pins, switches) stays.
  const removeFolder = async (kind: FolderKind) => {
    if (busy) return;
    setFolderError(undefined);
    setBusy(kind);
    try {
      await removeOpenFolder(kind);
    } finally {
      setBusy(undefined);
    }
  };
  const removeOpenFolder = async (kind: FolderKind) => {
    if (kind === 'jeppesen') {
      await api.closeJeppesen();
      dropChart();
      setMissingFonts(false);
      setMissingStyles({lineStyles: false, symbols: false});
    } else {
      await api.closeXplane();
      setXplaneInfo(undefined);
    }
    await idbHandleStoreFor(kind)
      .clear()
      .catch(() => {});
    setFolders((f) => ({...f, [kind]: 'none'}));
    setMora(null);
    setDataVersion((v) => v + 1);
  };

  // Served by a Kuukou server: both folders open from it, with no picker. The worker reads them (see
  // openServerFolders); the chart fonts are loaded here, on the page, from the same server.
  const openServerFolders = useCallback(async () => {
    const appRoot = new URL('.', document.baseURI).href;
    const fonts = remoteFolder('jeppesen', appRoot)
      .then((files) => loadFonts(resolveDataFolder(files).fonts))
      .catch(() => ({loaded: [], failed: [], cellHeights: {}}));
    const opened = await api.openServerFolders(appRoot);
    if (opened.jeppesen) applyJeppesen(opened.jeppesen, await fonts);
    if (opened.xplane) setXplaneInfo(opened.xplane);
    setFolders({jeppesen: opened.jeppesen ? 'open' : 'none', xplane: opened.xplane ? 'open' : 'none'});
    if (opened.errors.length) setFolderError(opened.errors.join(' '));
  }, [api, applyJeppesen]);

  // On opening: served by a Kuukou server, its folders; else each remembered folder on its own, silently if
  // permission is still granted, otherwise offered as a button (browsers only ask after a click).
  useEffect(() => {
    let cancelled = false;
    async function openAtStart(): Promise<void> {
      if (await servedByKuukou()) {
        if (cancelled) return;
        setServed(true);
        await openServerFolders();
        return;
      }
      await Promise.all(
        (['jeppesen', 'xplane'] as const).map(async (kind) => {
          const reopened = await reopenSavedFolderWithHandle({prompt: false, kind});
          if (cancelled) return;
          if (reopened) {
            await openFolder(kind, reopened.files, reopened.handle);
            return;
          }
          const saved = await idbHandleStoreFor(kind)
            .get()
            .catch(() => undefined);
          if (!cancelled && saved !== undefined) setReopenable((r) => (r.includes(kind) ? r : [...r, kind]));
        }),
      );
    }
    void (async () => {
      try {
        await openAtStart();
      } catch (e) {
        if (!cancelled) setFolderError(`Couldn't open the folders: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        // Whatever failed, the page must show something: the picker with the error, never a blank start.
        if (!cancelled) setStarted(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [openFolder, openServerFolders]);

  const reopen = async (kind: FolderKind) => {
    const reopened = await reopenSavedFolderWithHandle({prompt: true, kind});
    if (reopened) pickedFolder(kind, reopened.files, reopened.handle);
    else setFolderError(`The saved ${FOLDER_NAMES[kind]} folder can no longer be read. Choose it again.`);
  };

  const selectAirport = async (a: Airport) => {
    const current = airportRequest();
    setAirport(a);
    setGroups([]);
    setInfo(null);
    setMeta(null);
    setNotams(null);
    const [found, details, notes, aptMeta] = await Promise.all([api.chartsFor(a.icao), api.airportInfo(a.icao), api.notamsFor(a.icao).catch(() => null), api.aptMeta(a.icao)]);
    if (!current()) return;
    setGroups(found);
    setInfo(details);
    setNotams(notes);
    setMeta(aptMeta);
  };
  // A folder opened or removed: the selected airport is read again from what is open now.
  const selectAirportRef = useRef(selectAirport);
  useEffect(() => {
    selectAirportRef.current = selectAirport;
  });
  const airportRef = useRef(airport);
  useEffect(() => {
    airportRef.current = airport;
  }, [airport]);
  useEffect(() => {
    if (dataVersion > 0 && airportRef.current) void selectAirportRef.current(airportRef.current);
  }, [dataVersion]);

  // The apt.dat index is built in the background after the X-Plane folder opens: followed until it is ready or has failed.
  const [indexStatus, setIndexStatus] = useState<AirportIndexStatus>();
  const indexReady = indexStatus?.state === 'ready';
  useEffect(() => {
    if (!xplaneInfo) {
      setIndexStatus(undefined);
      return;
    }
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      const status = await api.airportIndexStatus().catch((): AirportIndexStatus => ({state: 'none'}));
      if (!live) return;
      setIndexStatus(status);
      if (status.state === 'building') timer = setTimeout(() => void poll(), 500);
    };
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [api, xplaneInfo]);
  // Ready: the selected airport is read again so names and frequencies appear. The browser isn't asked to keep the stored index
  // (Firefox would prompt for it unasked; owner's decision): one it evicts is rebuilt from apt.dat on the next open.
  useEffect(() => {
    if (indexReady && airportRef.current) void selectAirportRef.current(airportRef.current);
  }, [indexReady]);

  // The MORA grid for the map's relief, read the first time the map is shown.
  useEffect(() => {
    if (mode !== 'map' || phase !== 'ready' || mora) return;
    let live = true;
    void api.mora().then((grid) => live && setMora(grid));
    return () => {
      live = false;
    };
  }, [mode, phase, mora, api]);
  // The plan's destination approach charts, fetched once the chart data is open; nothing without a plan.
  useEffect(() => {
    const current = destApproachRequest(); // always: invalidates any in-flight reply
    setRecommended([]);
    setDestApproaches([]); // a plan change blanks the previous destination's list at once
    if (phase !== 'ready' || !flightPlan) return;
    void api
      .chartsFor(flightPlan.dest)
      .then((found) => {
        if (!current()) return;
        const charts = approachCharts(found);
        const recommended = recommendedApproaches(charts, flightPlan);
        setRecommended(recommended);
        setDestApproaches(recommendedFirst(charts, recommended));
      })
      .catch(() => {
        if (current()) setDestApproaches([]);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dataVersion: a folder added or removed changes which charts exist
  }, [flightPlan, phase, api, destApproachRequest, dataVersion]);
  const icao = airport?.icao;
  // A new folder, or apt.dat's index becoming ready, makes a new loader, so the map reads its area again. The selected airport's MSAs are drawn.
  const loadArea = useCallback(
    (centre: {lat: number; lon: number}, show: EffectiveShow, radiusNm: number) => api.mapArea(centre, show, radiusNm, icao),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dataVersion: a new folder is a new loader; indexReady: apt.dat's runways for the airports around
    [api, icao, dataVersion, indexReady],
  );
  // Reading CIFP can fail because the browser's permission for the X-Plane folder lapsed: the status bar then asks to reopen it.
  // The latest read's answer stands; a folder opened again (a new dataVersion) starts from what opening it said.
  const [cifpLost, setCifpLost] = useState<boolean | undefined>(undefined);
  useEffect(() => setCifpLost(undefined), [dataVersion]);
  const askProcedures = useCallback((ident: string) => readProcedures(api, ident, setCifpLost), [api]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- dataVersion: a new folder is a new navigation database
  const loadProcedures = useCallback((ident: string) => askProcedures(ident), [askProcedures, dataVersion]);
  // The plan's destination procedures, for the approach it names: only with an X-Plane folder open and an approach in the plan.
  const [destProcedures, setDestProcedures] = useState<{dest: string; list: ProcedureView[]} | null>(null);
  const planNamesApproach = flightPlan?.approach !== undefined;
  const planDest = flightPlan?.dest;
  useEffect(() => {
    if (!feature.sim || !planNamesApproach || !planDest) {
      setDestProcedures(null);
      return;
    }
    let live = true;
    // The list read before stays until the new one arrives; a failed read leaves none (nothing is said about the approach).
    void askProcedures(planDest).then(
      (list) => live && setDestProcedures({dest: planDest, list}),
      () => live && setDestProcedures(null),
    );
    return () => {
      live = false;
    };
  }, [feature.sim, planNamesApproach, planDest, askProcedures, dataVersion]);
  const planApproachFound = useMemo(() => (flightPlan && destProcedures && destProcedures.dest === flightPlan.dest ? planApproach(flightPlan, destProcedures.list) : null), [flightPlan, destProcedures]);
  // Where the selected airport is: the navigation database's, else (an airport only X-Plane has) earth_aptmeta.dat's.
  const focus = useMemo(() => {
    if (!icao) return undefined;
    if (info && info.airport.ident === icao) return {icao, lat: info.airport.lat, lon: info.airport.lon};
    return meta ? {icao, lat: meta.lat, lon: meta.lon} : undefined;
  }, [info, meta, icao]);

  // An airport clicked on the map: the one search gives, else a bare one by its ident.
  const selectFromMap = async (ident: string) => {
    const found = (await api.searchAirports(ident)).find((a) => a.icao === ident);
    await selectAirport(found ?? {icao: ident, name: '', city: '', region: '', iata: '', hasCharts: false});
  };

  // Records an airport pick (auto or manual) so auto-select defers to it and debounces off its time.
  const noteSelection = (ident: string) => {
    lastSelected.current = {icao: ident, at: Date.now()};
  };

  const dropBriefing = () => {
    setBriefing(null);
    storeBriefing(null);
    // The Brief view lasts as long as its briefing: dropping it goes back to the map.
    setMode((m) => (m === 'brief' ? 'map' : m));
  };
  // A plan from a file or link has no briefing. It also wins over a SimBrief fetch still in flight.
  const loadPlanOnly = (plan: ParsedPlan) => {
    simbriefRequest();
    dropBriefing();
    loadFlightPlan(plan);
  };
  // A new briefing read in the Brief view stays there; from anywhere else it shows on the map.
  const loadBriefing = (b: Briefing) => {
    setBriefing(b);
    storeBriefing(b);
    loadFlightPlan(b.plan, true);
  };
  // A parsed flight plan: draw its line, switch to the map (or stay in the Brief view when `keepBrief`), and load the
  // origin's charts (not an overlay).
  const loadFlightPlan = (plan: ParsedPlan, keepBrief = false) => {
    setFlightPlanError(undefined);
    setFlightPlan(plan);
    storePlan(plan);
    setMode((m) => (keepBrief && m === 'brief' ? 'brief' : 'map'));
    noteSelection(plan.origin);
    void selectFromMap(plan.origin);
  };
  // A `?plan=` link (Kouro hand-off) is an explicit request: once the chart data is open it runs the normal import,
  // winning over the stored plan. No param: nothing happens. A bad param shows the inline error (once the header is up)
  // and leaves any stored plan alone.
  // Flight plans need the X-Plane folder: until it is open the link's plan is held, and the status bar says so.
  const [urlPlan, setUrlPlan] = useState<ParsedPlan | null>(null);
  useEffect(() => {
    const result = planFromUrl(window.location.search);
    if (!result) return;
    if ('error' in result) setFlightPlanError(result.error);
    else setUrlPlan(result);
  }, []);
  useEffect(() => {
    if (!feature.sim || !urlPlan) return;
    setUrlPlan(null);
    loadPlanOnly(urlPlan);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feature.sim, urlPlan]);
  // A route airport tapped: load its charts, like a map click.
  const pickRouteAirport = (icao: string) => {
    noteSelection(icao);
    void selectFromMap(icao);
  };
  // Clear removes the flight line and the quick picks; the current airport/charts stay as they are.
  const clearFlightPlan = () => {
    simbriefRequest();
    setFlightPlan(null);
    setFlightPlanError(undefined);
    storePlan(null);
    dropBriefing();
  };

  // Follow turns on only for a user-initiated Connect/Retry, so a manual pan stays broken across an
  // automatic reconnect; it turns off when the user disconnects or the link goes off.
  const connectSim = () => {
    setFollow(true);
    sim.connect();
  };
  const retrySim = () => {
    setFollow(true);
    sim.retry();
  };
  const disconnectSim = () => {
    setFollow(false);
    setTrackUp(false);
    sim.disconnect();
  };
  useEffect(() => {
    if (simState === 'off') {
      setFollow(false);
      setTrackUp(false);
    }
  }, [simState]);
  // Removing the X-Plane folder hides the sim controls, so the connection they own goes too.
  useEffect(() => {
    if (!live && simState !== 'off') disconnectSim();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, simState]);
  // Without the Jeppesen folder there is no Charts view, and without the X-Plane folder no Brief view: the map
  // stands in, and stays when the folder comes back.
  const shownMode = shownView(mode, feature, briefing !== null);
  const keptMode = keptView(mode, folders, briefing !== null, started);
  useEffect(() => {
    if (keptMode !== mode) setMode(keptMode);
  }, [keptMode, mode]);
  // VATSIM is asked for only while the map is on screen (or the Info tab's ATC list).
  const {setWatching: setOnlineWatching, setOwn: setOnlineOwn} = online;
  const [chartTab, setChartTab] = useState<string>();
  // The Info list is on screen when the sidebar shows the airport on the Info tab: always without chart tabs.
  const infoOnScreen = !!airport && feature.sim && (feature.charts ? chartTab === INFO_TAB : true);
  useEffect(() => {
    setOnlineWatching('info', infoOnScreen);
  }, [infoOnScreen, setOnlineWatching]);
  const mapOnScreen = phase === 'ready' && shownMode === 'map';
  useEffect(() => {
    setOnlineWatching('map', mapOnScreen);
  }, [mapOnScreen, setOnlineWatching]);
  // The user's own VATSIM connection is hidden near the ownship. Rounded (about 100 m, 50 ft) so the 10 Hz stream
  // doesn't render the app again for nothing; without an altitude from the sim, nothing is hidden.
  const ownKey = live && ownship && ownship.altitudeFt !== undefined ? `${ownship.lat.toFixed(3)} ${ownship.lon.toFixed(3)} ${Math.round(ownship.altitudeFt / 50) * 50}` : '';
  useEffect(() => {
    if (!ownKey) return setOnlineOwn(undefined);
    const [lat, lon, altitudeFt] = ownKey.split(' ').map(Number) as [number, number, number];
    setOnlineOwn({lat, lon, altitudeFt});
  }, [ownKey, setOnlineOwn]);

  // Plate-follow defaults on when the sim is connected and a georeferenced plate is open (the rising edge:
  // connecting, or opening such a plate while connected); it clears when disconnected or no georef plate is
  // open. A manual break leaves `plateFollowable` true, so follow stays off until the next rising edge.
  const plateFollowable = simState === 'connected' && Boolean(list?.georef);
  const prevPlateFollowable = useRef(false);
  useEffect(() => {
    if (plateFollowable && !prevPlateFollowable.current) setPlateFollow(true);
    else if (!plateFollowable) setPlateFollow(false);
    prevPlateFollowable.current = plateFollowable;
  }, [plateFollowable]);

  // Nearest-airport auto-select: at a low cadence while connected and on the ground, load the chart
  // list of the airport the ownship is parked at. Never per 10 Hz sample (the worker copies every
  // airport per call), never airborne, never overriding a recent manual pick (shouldAutoSelect).
  // The tick is held in a ref so the interval keeps running steady and only restarts with simState.
  const autoSelectTick = () => {
    const s = ownshipRef.current;
    if (!s || !s.onGround) return;
    void api.nearestAirport(s.lat, s.lon, AUTO_SELECT_NM).then((near) => {
      const ident = shouldAutoSelect(lastSelected.current, near, s, Date.now());
      if (!ident) return;
      noteSelection(ident);
      void selectFromMap(ident); // loads the chart list only; the owner picks which chart to overlay
    });
  };
  const autoSelectRef = useRef(autoSelectTick);
  useEffect(() => {
    autoSelectRef.current = autoSelectTick;
  });
  useEffect(() => {
    if (simState !== 'connected') return;
    const id = window.setInterval(() => autoSelectRef.current(), 2000);
    return () => window.clearInterval(id);
  }, [simState]);

  // While a plan is loaded, an approach chart opened is pinned for it (one at a time); only an approach counts.
  const pinOpenedApproach = (c: ChartRecord) => {
    if (!pinsForPlan || !flightPlan || !c.available) return;
    const plan = flightPlan;
    void api
      .chartsFor(c.icao)
      .then((found) => {
        // The plan may have been cleared or replaced while the lookup ran: its pins are gone, so this one is not added.
        if (loadedPlan.current !== plan) return;
        if (found.some((g) => /approach/i.test(g.category) && g.charts.some((x) => pinKey(x) === pinKey(c)))) setPins((prev) => withApproachPin(prev, c));
      })
      .catch(() => {});
  };

  const openChart = async (c: ChartRecord, picture = 1) => {
    const current = chartRequest();
    setChart(c);
    setList(null);
    setChartError(undefined);
    pinOpenedApproach(c);
    if (!c.available) {
      setChartError(`${c.fileName} is not in ${c.source === 'vfr' ? 'VFRCharts.bin' : 'Charts.bin'}, so this chart can't be shown.`);
      return;
    }
    setOpening(`${c.icao} ${c.indexNo} ${c.procId}`);
    try {
      const loaded = await api.loadChart(c.fileName, picture, c.source);
      if (current()) setList(loaded);
    } catch (e) {
      if (current()) setChartError(describeError(e, c.fileName));
    } finally {
      if (current()) setOpening(undefined);
    }
  };

  const options = useMemo<RenderOptions>(
    () => ({hiddenGroups: NO_GROUPS, showHidden, debugUnknown, fontFamily, night: dark}),
    [showHidden, debugUnknown, fontFamily, dark],
  );
  const hasHidden = list?.commands.some((c) => c.kind === 'hidden') ?? false;
  // Faces this chart uses that didn't load (only worth naming when some fonts did load).
  const fallback = useMemo(() => (list && !missingFonts ? fallbackFaces(list.commands, fontFiles.names, fontFiles.loaded) : []), [list, missingFonts, fontFiles]);
  const unknownRecords = list ? [...list.unknownTags.values()].reduce((a, b) => a + b, 0) : 0;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- indexReady: names arrive once the apt.dat index is ready, so the open search runs again
  const search = useCallback((q: string) => api.searchAirports(q), [api, indexReady]);
  const mapChart = useMemo(() => (list && chart ? {list, name: `${chart.icao} ${chart.indexNo}`, options} : undefined), [list, chart, options]);

  const switcher = (
    <div role="group" aria-label="View" className="view-switch">
      {feature.charts && (
        <button type="button" aria-pressed={shownMode === 'charts'} onClick={() => setMode('charts')}>
          Charts
        </button>
      )}
      <button type="button" aria-pressed={shownMode === 'map'} onClick={() => setMode('map')}>
        Map
      </button>
      {feature.sim && briefing && (
        <button type="button" aria-pressed={shownMode === 'brief'} onClick={() => setMode('brief')}>
          Brief
        </button>
      )}
    </div>
  );

  if (phase === 'starting') return null;
  if (phase === 'picking') {
    return (
      <>
        <FamilyBar />
        {served ? <ServerWithoutFolders error={folderError} /> : <FolderPicker onFiles={pickedFolder} onError={setFolderError} reopenable={reopenable} onReopen={(kind) => void reopen(kind)} error={folderError} busy={busy} />}
      </>
    );
  }

  // Hidden, not greyed out: what needs a folder that isn't open is left out. What it keeps in the browser stays.
  const shownTuning = canTune ? tuning : null;
  const shownOwnship = live ? ownship : null;
  const shownTrail = live ? trail : null;
  const shownPins = feature.sim ? pins : pins.filter((p) => !p.auto);
  const reopenOffered = served ? [] : reopenable.filter((kind) => folders[kind] === 'none');

  return (
    <div className="app">
      <header className="app-header">
        <FamilyBar compact />
        {/* The family bar's location sign names the app (Kōkūzu 航空図); the header adds what it is. */}
        <span className="wordmark">
          <span className="wordmark-sub">Aeronautical chart viewer</span>
        </span>
        <AirportSearch
          search={search}
          onSelect={(a) => {
            noteSelection(a.icao);
            void selectAirport(a);
          }}
        />
        {feature.sim && (
          <>
            <LoadFlightPlan activeWaypoint={activeWaypoint} destApproaches={destApproaches} recommended={recommended} onOpenChart={(c) => void openChart(c)} plan={flightPlan} approachNote={planApproachNote(planApproachFound, !!(cifpLost ?? xplaneInfo?.cifpPermissionLost))} error={flightPlanError} onLoad={loadPlanOnly} onError={setFlightPlanError} onPickAirport={pickRouteAirport} onClear={clearFlightPlan} source={briefing ? briefingSource(briefing.source) : undefined} />
            <SimbriefButton begin={simbriefRequest} onLoad={loadBriefing} onError={setFlightPlanError} />
          </>
        )}
        <button type="button" className="theme-cycle" onClick={() => setThemeChoice(nextTheme(themeChoice))}>
          Theme: {THEMES.find(([value]) => value === themeChoice)?.[1]}
        </button>
        <div className="theme-switch" role="group" aria-label="Theme">
          {THEMES.map(([value, label]) => (
            <button key={value} type="button" aria-pressed={themeChoice === value} onClick={() => setThemeChoice(value)}>
              {label}
            </button>
          ))}
        </div>
        {reopenOffered.map((kind) => (
          <button key={kind} type="button" className="reopen-folder" onClick={() => void reopen(kind)} disabled={busy !== undefined}>
            Reopen {FOLDER_NAMES[kind]} folder
          </button>
        ))}
        {!served && <FolderMenu open={{jeppesen: feature.charts, xplane: feature.sim}} onFiles={pickedFolder} onError={setFolderError} onRemove={(kind) => void removeFolder(kind)} busy={busy !== undefined} />}
      </header>
      <aside className="app-sidebar">
        {airport ? (
          <ChartList
            icao={airport.icao}
            place={[airport.name, airport.city].filter(Boolean).join(', ')}
            info={info}
            groups={groups}
            selected={chart?.fileName}
            onOpen={(c) => void openChart(c)}
            notams={notams}
            weather={feature.sim ? <AirportWeather weather={weather} runways={info?.runways} sim={simWxHere} tuning={shownTuning} /> : undefined}
            onlineAtc={feature.sim ? <OnlineAtc icao={airport.icao} online={online} tuning={shownTuning} /> : undefined}
            onTabChange={setChartTab}
            tuning={shownTuning}
            isPinned={(c) => isPinned(pins, c)}
            onTogglePin={feature.charts ? (c) => setPins((prev) => togglePin(prev, c)) : undefined}
            pins={pins}
            recommended={airport.icao === flightPlan?.dest ? recommended : undefined}
            charts={feature.charts}
            meta={meta && feature.sim ? <AirportMeta icao={airport.icao} meta={meta} cycle={xplaneInfo?.cycle} /> : undefined}
          />
        ) : (
          <p className="sidebar-empty">{feature.charts ? 'Search for an airport above to list its charts.' : 'Search for an airport above to show it on the map.'}</p>
        )}
      </aside>
      {shownMode === 'brief' && briefing ? (
        <BriefView briefing={briefing} activeIdent={activeWaypoint == null ? undefined : flightPlan?.points[activeWaypoint]?.ident} switcher={switcher} />
      ) : shownMode === 'charts' ? (
        <ChartView inkKey={chart && list ? `${chart.source}:${chart.fileName}:${list.picture ?? 1}` : undefined} list={list} error={chartError} opening={opening} options={options} cellHeight={cellHeight} switcher={switcher} ownship={shownOwnship} trail={shownTrail} follow={plateFollow} onBreakFollow={() => setPlateFollow(false)} onRecenter={() => setPlateFollow(true)} />
      ) : (
        <MapView
          loadArea={loadArea}
          mora={mora}
          focus={focus}
          icao={icao}
          onSelectAirport={(ident) => {
            noteSelection(ident);
            void selectFromMap(ident);
          }}
          switcher={switcher}
          chart={mapChart}
          loadProcedures={loadProcedures}
          planApproach={planApproachFound && 'view' in planApproachFound ? planApproachFound : null}
          ownship={shownOwnship}
          trail={shownTrail}
          flightPlan={feature.sim ? flightPlan : null}
          activeWaypoint={feature.sim ? activeWaypoint : null}
          follow={follow}
          onBreakFollow={() => {
            setFollow(false);
            setTrackUp(false);
          }}
          onRecenter={() => setFollow(true)}
          trackUp={follow && trackUp}
          onToggleTrackUp={() => setTrackUp((t) => !t)}
          winds={feature.sim ? winds : undefined}
          dark={dark}
          windsControl={feature.sim ? <WindsControl winds={winds} /> : undefined}
          tracksControl={feature.sim ? <TracksControl tracks={natTracks} /> : undefined}
          tracks={feature.sim ? natTracks.lines : undefined}
          hazardsControl={feature.sim ? <HazardsControl hazards={weatherHazards} /> : undefined}
          hazards={feature.sim ? weatherHazards.hazards : undefined}
          online={feature.sim ? online : undefined}
          simControl={live ? <SimConnect state={simState} host={sim.host} onHostChange={sim.setHost} onConnect={connectSim} onRetry={retrySim} onDisconnect={disconnectSim} hostless={served} /> : undefined}
          servedByKuukou={served}
          xplane={feature.sim}
        />
      )}
      {feature.charts && (
        <Pinboard
          pins={shownPins}
          selected={chart?.fileName}
          onOpen={(c) => {
            // A pin can be another airport's: bring its chart list along, and show the chart itself.
            if (c.icao !== airport?.icao) pickRouteAirport(c.icao);
            setMode('charts');
            void openChart(c);
          }}
          onUnpin={(c) => setPins((prev) => togglePin(prev, c))}
        />
      )}
      <StatusBar
        ident={chart ? `${chart.icao} ${chart.indexNo} ${chart.procId}` : undefined}
        unknownRecords={unknownRecords}
        debugUnknown={debugUnknown}
        onToggleUnknown={() => setDebugUnknown((d) => !d)}
        missingFonts={missingFonts}
        fallbackFaces={fallback}
        missingLineStyles={missingStyles.lineStyles}
        missingSymbols={missingStyles.symbols}
        picture={list?.picture}
        pictureCount={list?.pictureCount}
        onPicture={(n) => chart && void openChart(chart, n)}
        hasHidden={hasHidden}
        showHidden={showHidden}
        onToggleHidden={() => setShowHidden((v) => !v)}
        charts={feature.charts}
        xplane={feature.sim && xplaneInfo ? {...xplaneInfo, cifpPermissionLost: cifpLost ?? xplaneInfo.cifpPermissionLost} : undefined}
        planNote={urlPlan && !feature.sim ? HELD_PLAN_MESSAGE : undefined}
        planError={feature.sim ? undefined : flightPlanError}
        folderError={folderError}
        airportIndex={indexStatus}
      />
    </div>
  );
}
