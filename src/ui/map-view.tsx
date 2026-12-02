import {useCallback, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {boxOf, moraColour, projectRings, projectRingsNear} from '../map/base.ts';
import {decodeBasemap, type Basemap, type EncodedBasemap} from '../map/basemap.ts';
import {detailAt} from '../map/detail.ts';
import {effectiveShow, type EffectiveShow, type LayerOverrides} from '../map/layers.ts';
import {IMAGERY_CREDIT, TileCache, type Tile} from '../map/imagery.ts';
import {MAPBOX_CREDIT} from '../map/mapbox.ts';
import {chartOnMap} from '../map/overlay.ts';
import {paintMap, type Ground} from '../map/paint.ts';
import {measureText, type Measurement} from '../map/measure.ts';
import {project, projectWhole, pxPerNm, unproject, type LatLon} from '../map/projection.ts';
import {airportAt, flightLineScene, mapScene, anchorFix, procedureFixAt, procedureScene, type ProcedureScene} from '../map/scene.ts';
import {renderOverlay, type RenderOptions} from '../render/canvas.ts';
import {drawNorthIndicator, drawOwnship, drawTrail} from '../render/ownship.ts';
import {cockpitFit, COCKPIT_NM, driftedOut, fitView, northAngle, panBy, pinch, recenterView, fromScreen, toScreen, zoomAt, type View} from '../render/view.ts';
import type {Rect} from '../tcl/display-list.ts';
import type {DisplayList} from '../tcl/display-list.ts';
import type {MapData, ProcedureView} from '../worker/api.ts';
import {ZoomControls} from './chart-view.tsx';
import {mapColors} from './map-colors.ts';
import {BackgroundPicker, imageLoader, MapboxToken, useBackground} from './map-background.tsx';
import {LayerFilter} from './layer-filter.tsx';
import {loadLayerOverrides, saveLayerOverrides} from './map-layers.ts';
import {loadChart, saveChart} from './map-chart.ts';
import type {Hazard} from '../wx/hazards.ts';
import {RADAR_CREDIT, radarBucket, radarTileUrl} from '../map/radar.ts';
import {CloudLayer, cloudTileLoader, gibsLabelTime, nextGibsTimes, probeGibsTimes, refreshWhileShown, type CloudTimes} from '../map/cloud-tiles.ts';
import {cloudsCredit, cloudsLabel, meteosatTime, type SatId} from '../map/satellite.ts';
import {HazardCard} from './hazard-card.tsx';
import {aircraftHitPx, anchorTraffic, arrowHalfAt, paintAircraft, paintSectorLabels, paintSectors, paintTags, placeRingNear, stationTags, type SectorLabelPending} from '../map/paint-online.ts';
import type {OnlineAircraft} from '../online/model.ts';
import type {UseOnline} from './use-online.ts';
import {ONLINE_CREDIT, OnlineControl} from './online-control.tsx';
import {TrafficCard} from './traffic-card.tsx';
import {autoChart, chartDefaults, CHART_LABELS, type Chart, type ResolvedChart} from '../map/charts.ts';
import type {LayerKey} from '../map/layers.ts';
import {FixCard} from './fix-card.tsx';
import {ProfileStrip} from './profile-strip.tsx';
import {profileOf} from '../flightplan/profile.ts';
import {isPlanApproach} from '../flightplan/plan-approach.ts';
import {MapKey} from './map-key.tsx';
import {NextWaypoint} from './next-waypoint.tsx';
import type {TrackLine} from './use-oceanic-tracks.ts';
import type {ParsedPlan} from '../flightplan/fms.ts';
import {drawBarb} from '../render/barb.ts';
import {windFromUv, type WindField} from 'kyouyuu/gfs/fields';
import {barbStepDeg, windAt, windGridPoints, windLattice} from '../wx/grid.ts';
import {ProcedurePicker, procedureLabel, transitionNames, useProcedures} from './procedure-picker.tsx';

/** The hazard colours when the page doesn't set them (--hazard-<kind>). */
const HAZARD_FALLBACK: Record<Hazard['kind'], string> = {convective: '#c62828', sigmet: '#ad1457', ice: '#1565c0', turb: '#b26a00', ifr: '#546e7a', mtn: '#6d4c41', other: '#5e35b1'};
/** Online traffic and controllers when the page doesn't set --traffic and --atc. */
const TRAFFIC_FALLBACK = '#2f6b12';
const ATC_FALLBACK = '#8a6500';
/** Under this groundspeed an online aircraft counts as on the ground, drawn only at airport zoom (where runways show). */
const GROUND_KT = 40;
/** How far outside the view an online aircraft is still drawn (its arrow and label can reach in), CSS px. */
const AIRCRAFT_VIEW_MARGIN = 120;
/** How far outside the view an airport's ATC tag is still laid out (the pill reaches up and right of its point), CSS px. */
const TAG_VIEW_MARGIN = 120;
/** The traffic card's width (20rem, at most 80% of the window) and its 0.6rem off the anchor, CSS px. */
const trafficCardWidth = () => Math.min(20 * 16, window.innerWidth * 0.8) + 10;

/** Whether a screen point is inside a polygon (even-odd). */
function insidePolygon(pts: readonly {x: number; y: number}[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]!, b = pts[j]!;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

interface Props {
  /** What the map draws within a radius of a point, given the layers to show (see effectiveShow); null without a navigation database. */
  loadArea: (centre: LatLon, show: EffectiveShow, radiusNm: number) => Promise<MapData | null>;
  /** The 1° grid of minimum off-route altitudes, when the folder has one. */
  mora: Int16Array | null;
  /** The selected airport and where it is: the map goes there whenever it changes. */
  focus?: {icao: string; lat: number; lon: number};
  /** The selected airport, drawn in the selection colour. */
  icao?: string;
  onSelectAirport: (icao: string) => void;
  /** The Charts/Map switch, at the left of the bar above the map. */
  switcher?: ReactNode;
  /** The open chart: drawn in place over the map when it is georeferenced. */
  chart?: {list: DisplayList; name: string; options: RenderOptions};
  /** The selected airport's SIDs and STARs, one of which can be drawn on the map. */
  loadProcedures?: (icao: string) => Promise<ProcedureView[]>;
  /** The flight plan's approach at its destination, drawn in the flight line's colour with the transition the plan names (all of them when it names none). */
  planApproach?: {view: ProcedureView; transition: string} | null;
  /** The live aircraft position and heading, drawn on top of everything; null or absent draws nothing. */
  ownship?: {lat: number; lon: number; headingDeg: number; groundspeedKt: number; altitudeFt?: number} | null;
  /** The ownship's recent track, oldest to newest, drawn as a fading trail behind the aircraft; null, absent or under two points draws nothing. */
  trail?: {lat: number; lon: number}[] | null;
  /** The loaded flight plan, drawn as a flight line; null or absent draws nothing. */
  flightPlan?: ParsedPlan | null;
  /** The route point being flown to (an index into the plan's points), or null with no plan or no ownship. */
  activeWaypoint?: number | null;
  /** When true, the map recentres on the ownship as it moves and the fit effects don't move the view. */
  follow: boolean;
  /** Called from any manual view gesture (pan/zoom/pinch/fit) so a deliberate move turns follow off. */
  onBreakFollow: () => void;
  /** Re-enable follow and snap back to the ownship (the Follow/recenter control). */
  onRecenter?: () => void;
  /** Track-up (heading-up) rotation: rotate the map so the ownship's heading points up. Off is north-up, byte-identical to before. */
  trackUp?: boolean;
  /** Toggle track-up (the Track up/North up control, shown while following). */
  onToggleTrackUp?: () => void;
  /** The Connect-to-X-Plane control, placed among the map controls (the app owns its hook). */
  simControl?: ReactNode;
  /** The winds-aloft barb layer: drawn only when on and the fetched field is ready; absent or off draws nothing. */
  /** The winds control, placed among the map controls (the app owns its hook). */
  windsControl?: ReactNode;
  /** The oceanic-tracks control, and the tracks to draw (each a line of placed points). */
  tracksControl?: ReactNode;
  tracks?: readonly TrackLine[];
  /** The weather-hazards switch, and the hazards standing now (drawn under the tracks, winds and aircraft). */
  hazardsControl?: ReactNode;
  hazards?: readonly Hazard[];
  /** VATSIM traffic and controllers, with their switches (shown after the hazards switch); absent hides both. */
  online?: UseOnline;
  winds?: {on: boolean; status: string; field: WindField | undefined};
  /** The dark theme: the map's own colours follow the stylesheet's tokens; this redraws them and restyles what they don't reach. */
  dark?: boolean;
  /** Served by Kakunōko: the site's built-in Mapbox token doesn't work there, so Mapbox needs the viewer's own. */
  servedByKuukou?: boolean;
  /** An X-Plane folder is open: the layers and key entries only its data fills are offered. */
  xplane?: boolean;
}

const SERVED_TOKEN_NOTE = 'Served from your Kakunōko, the Mapbox map needs your own Mapbox token.';

/** How much of the map shows around an airport: this many nautical miles either side of it. */
const FIT_NM = 25;
/** Where the map opens with no airport selected. */
const WORLD = {lat: 20, lon: 0};
/** The closest zoom, in CSS px per NM: an airport diagram's detail. */
const MAX_ZOOM = 1500;
/** Aimed spacing between wind barbs, CSS px. */
const WIND_SPACING_PX = 70;
/** Half a world across, in NM along the equator: the widest radius worth asking for. */
const WHOLE_WORLD_NM = 21_600;
/** The latitude the no-airport world view reaches, north and south. */
const WORLD_EDGE_LAT = 70;
/** Half a world of longitude in chart units (±180° at 60 per degree). */
const WORLD_HALF_X = 180 * 60;

/** The box the map fits with no airport selected: the whole world to ±70°, in Mercator chart units. */
function worldBox(centre: LatLon): Rect {
  const p = project(WORLD.lat, WORLD.lon, centre);
  const north = project(WORLD_EDGE_LAT, WORLD.lon, centre).y;
  const south = project(-WORLD_EDGE_LAT, WORLD.lon, centre).y;
  return {x: p.x - WORLD_HALF_X, y: north, width: 2 * WORLD_HALF_X, height: south - north};
}

// Natural Earth's land, lakes and borders, shipped with the app: 1:50m for the world, read
// once; 1:10m land and lakes for close zooms, read the first time the map zooms in that far.
/** A canvas for a clouds tile: offscreen where the browser has one. */
function newCanvas(w: number, h: number): HTMLCanvasElement | OffscreenCanvas {
  return typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), {width: w, height: h});
}

const basemaps = new Map<string, Promise<Basemap | null>>();
function loadBasemap(file: 'basemap.json' | 'basemap-detail.json'): Promise<Basemap | null> {
  let found = basemaps.get(file);
  if (!found) {
    found = fetch(`${import.meta.env.BASE_URL}${file}`)
      .then((r) => (r.ok ? (r.json() as Promise<EncodedBasemap>) : null))
      .then((encoded) => (encoded ? decodeBasemap(encoded) : null))
      .catch(() => null);
    basemaps.set(file, found);
  }
  return found;
}
/** From this zoom (CSS px per NM) the 1:10m coastline is drawn. */
const DETAIL_PX = 2;

/** The MORA grid as a 360 × 180 image, north up. */
function reliefImage(grid: Int16Array, dark: boolean): HTMLCanvasElement | undefined {
  const canvas = document.createElement('canvas');
  canvas.width = 360;
  canvas.height = 180;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  const image = ctx.createImageData(360, 180);
  for (let row = 0; row < 180; row++) {
    for (let col = 0; col < 360; col++) {
      // Grid rows run from the south; image rows from the top.
      image.data.set(moraColour(grid[(179 - row) * 360 + col]!, dark), (row * 360 + col) * 4);
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

/** The box (NM) that shows `nm` either side of a point in the current frame. */
const around = (p: {x: number; y: number}, nm: number): Rect => ({x: p.x - nm, y: p.y - nm, width: 2 * nm, height: 2 * nm});

/** Degrees to radians. */
const RAD = Math.PI / 180;

/** The map position at the middle of a `width` × `height` view, where the zoom (px per NM) is judged. */
function viewMiddle(width: number, height: number, view: View, centre: LatLon): LatLon {
  return unproject((width / 2 - view.offsetX) / view.scale, (height / 2 - view.offsetY) / view.scale, centre);
}

export function MapView({loadArea, mora, focus, icao, onSelectAirport, switcher, chart, loadProcedures, planApproach, ownship, trail, flightPlan, activeWaypoint, follow, onBreakFollow, onRecenter, trackUp, onToggleTrackUp, simControl, windsControl, tracksControl, tracks, hazardsControl, hazards, online, winds, dark = false, servedByKuukou = false, xplane = false}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layerRef = useRef<HTMLCanvasElement | null>(null);
  const viewRef = useRef<View | null>(null);
  const frame = useRef(0);
  // The map is drawn in nautical miles from a centre (the frame). What's loaded and drawn is
  // `area`; as the view moves on, the area on screen is asked for and the frame moves with it.
  const [area, setArea] = useState<{data: MapData; radiusNm: number; pxPerNm: number; detail: string; show: EffectiveShow} | null>(null);
  const [noData, setNoData] = useState(false);
  // The viewer's per-layer Auto/On/Off overrides, remembered in this browser. Read through a ref in
  // refresh() so the [loadArea] memo deps don't change; an effect below refetches on a change.
  const [overrides, setOverrides] = useState<LayerOverrides>(loadLayerOverrides);
  const overridesRef = useRef(overrides);
  useEffect(() => {
    overridesRef.current = overrides;
  }, [overrides]);
  const changeOverrides = useCallback((next: LayerOverrides) => {
    setOverrides(next);
    saveLayerOverrides(next);
  }, []);
  // The enroute chart (IFR high, IFR low, VFR) sets each layer's Auto. Under Auto it follows the aircraft: the last
  // pick is kept for the hysteresis at the high/low boundary, and forgotten when the sim stops giving an altitude.
  const [enroute, setEnroute] = useState<Chart>(loadChart);
  const changeEnroute = useCallback((next: Chart) => {
    setEnroute(next);
    saveChart(next);
  }, []);
  const autoPick = useRef<ResolvedChart | undefined>(undefined);
  const picked = enroute === 'auto' ? autoChart(autoPick.current, ownship?.altitudeFt, Boolean(flightPlan)) : undefined;
  const enrouteChart: ResolvedChart | undefined = enroute === 'auto' ? picked : enroute;
  // What the chart in effect hides by default, for the Layers rows; and its name, shown over the map.
  const chartHidden = useMemo(
    () => (enrouteChart ? {name: CHART_LABELS[enrouteChart], layers: new Set((Object.entries(chartDefaults(enrouteChart).layers) as [LayerKey, string][]).filter(([, v]) => v === 'off').map(([k]) => k))} : undefined),
    [enrouteChart],
  );
  const enrouteRef = useRef(enrouteChart);
  // The weather hazards as drawn this frame (screen points), for a tap to find; and the one whose card is open.
  const hazardShapes = useRef<{hazard: Hazard; pts: {x: number; y: number}[]}[]>([]);
  const [hazardCard, setHazardCard] = useState<{hazard: Hazard; x: number; y: number; flip: boolean} | null>(null);
  // A card for a hazard no longer drawn (switched off, refreshed away) closes.
  if (hazardCard && !hazards?.includes(hazardCard.hazard)) setHazardCard(null);
  // Online aircraft as drawn this frame, for a tap to find; the open card is kept by callsign, since each second's
  // glide makes new aircraft objects, and shows the current one of that callsign. It closes when that aircraft is gone.
  const aircraftHits = useRef<{aircraft: OnlineAircraft; x: number; y: number}[]>([]);
  const [aircraftInView, setAircraftInView] = useState(0);
  const [trafficCard, setTrafficCard] = useState<{callsign: string; x: number; y: number; flip: boolean} | null>(null);
  const closeTrafficCard = useCallback(() => setTrafficCard(null), []);
  const onlineAircraft = online?.aircraft;
  const onlineStations = online?.stations;
  const trafficCardAircraft = trafficCard ? onlineAircraft?.find((a) => a.callsign === trafficCard.callsign) : undefined;
  if (trafficCard && !trafficCardAircraft) setTrafficCard(null);
  // The open card's callsign and its anchor element: each paint re-anchors the card to where that aircraft is drawn now
  // (it moves, and following recentres the view), and closes it when the aircraft isn't drawn on screen.
  const trafficCallsign = useRef<string | null>(null);
  const trafficAnchor = useRef<HTMLDivElement>(null);
  const trafficFlip = useRef(false);
  useEffect(() => {
    trafficCallsign.current = trafficCard?.callsign ?? null;
    trafficFlip.current = trafficCard?.flip ?? false;
  }, [trafficCard?.callsign, trafficCard?.flip]);
  const transitionFt = area?.data.transitionAltitudeFt;
  const atcTags = useMemo(() => stationTags(onlineStations ?? []), [onlineStations]);
  // Where each tagged airport is by VATSpy, for the tags of airports the map isn't drawing (zoomed out).
  const atcPlaces = useMemo(() => new Map((onlineStations ?? []).flatMap((s) => (s.airport && s.lat !== undefined && s.lon !== undefined ? [[s.airport, {lat: s.lat, lon: s.lon}] as const] : []))), [onlineStations]);
  useEffect(() => {
    autoPick.current = picked;
    enrouteRef.current = enrouteChart;
  }, [picked, enrouteChart]);
  const frameCentre = useRef<LatLon>(focus ?? WORLD);
  const [base, setBase] = useState<Basemap | null>(null);
  const [fine, setFine] = useState<Basemap | null>(null);
  const close = (area?.pxPerNm ?? 0) >= DETAIL_PX;
  const data = area?.data ?? null;
  const scene = useMemo(() => (data ? mapScene(data) : null), [data]);
  /** The scene's airports by ident, for the VATSIM tags. */
  const sceneAirports = useMemo(() => new Map((scene?.airports ?? []).map((a) => [a.ident, a])), [scene]);
  const moraImage = useMemo(() => (mora ? reliefImage(mora, dark) : undefined), [mora, dark]);
  const centre = data?.centre;
  const radiusNm = area?.radiusNm ?? 0;
  const ground = useMemo<Ground | undefined>(() => {
    if (!base || !centre) return undefined;
    // Close in, only what's near (the loaded radius and as much again), from the detailed
    // coastline once it has come; else the whole world, three times over for panning across 180°.
    const detailed = close && fine;
    const rings = (r: readonly Float64Array[], nearOnly: boolean) => {
      const projected = nearOnly ? projectRingsNear(r, centre, radiusNm * 2) : projectRings(r, centre);
      return {rings: projected, boxes: projected.map(boxOf)};
    };
    const from = detailed ? fine : base;
    // MORA Off drops the relief object, which is both the shading and the printed figures; Auto and On both show it.
    return {centre, land: rings(from.land, close), lakes: rings(from.lakes, close), borders: rings(base.borders, close), relief: moraImage && mora && overrides.mora !== 'off' ? {image: moraImage, grid: mora} : undefined};
  }, [base, fine, close, centre, radiusNm, moraImage, mora, overrides.mora]);
  // Counts imagery tiles as they arrive, so each one redraws the map.
  const [tilesLoaded, setTilesLoaded] = useState(0);
  const tileArrived = useCallback(() => setTilesLoaded((n) => n + 1), []);
  const [tileCache] = useState(() => new TileCache(imageLoader, tileArrived));
  // US radar: opt-in and remembered. Its tiles are asked for afresh each 5-minute bucket while it is on.
  const [radarOn, setRadarOn] = useState(() => {
    try {
      return localStorage.getItem('koukuuzu.map.radar') === 'on';
    } catch {
      return false;
    }
  });
  const changeRadar = useCallback((on: boolean) => {
    setRadarOn(on);
    try {
      if (on) localStorage.setItem('koukuuzu.map.radar', 'on');
      else localStorage.removeItem('koukuuzu.map.radar');
    } catch {
      // Not remembered; it still applies now.
    }
  }, []);
  // Left on but its switch hidden (no X-Plane folder, not served by Kakunōko): nothing is fetched or drawn.
  const radarShown = radarOn && (xplane || servedByKuukou);
  const [radarSlot, setRadarSlot] = useState(() => radarBucket(Date.now()));
  useEffect(() => {
    if (!radarShown) return;
    const timer = setInterval(() => setRadarSlot(radarBucket(Date.now())), 60_000);
    return () => clearInterval(timer);
  }, [radarShown]);
  const radarCache = useMemo(() => (radarShown ? new TileCache(imageLoader, tileArrived, undefined, 200, (t) => radarTileUrl(t, radarSlot)) : undefined), [radarShown, radarSlot, tileArrived]);
  // Satellite clouds: opt-in and remembered, offered where Radar is. Each tile is recoloured once as it comes and kept.
  const [cloudsOn, setCloudsOn] = useState(() => {
    try {
      return localStorage.getItem('koukuuzu.map.clouds') === 'on';
    } catch {
      return false;
    }
  });
  const changeClouds = useCallback((on: boolean) => {
    setCloudsOn(on);
    try {
      if (on) localStorage.setItem('koukuuzu.map.clouds', 'on');
      else localStorage.removeItem('koukuuzu.map.clouds');
    } catch {
      // Not remembered; it still applies now.
    }
  }, []);
  const cloudsShown = cloudsOn && (xplane || servedByKuukou) && !noData;
  const cloudLayer = useMemo(
    () => (cloudsShown ? new CloudLayer(cloudTileLoader({fetch: (input, init) => fetch(input, init), createCanvas: newCanvas}), tileArrived, newCanvas) : undefined),
    [cloudsShown, tileArrived],
  );
  // The satellites drawn in the last frame, each at the oldest image time drawn for it (a stand-in may be older than the
  // time asked), for the label and credit; the ref holds them between frames. The layer keeps the times it asks at.
  const [cloudsInView, setCloudsInView] = useState<CloudTimes>({});
  const cloudsDrawnLast = useRef('');
  const meteosatDrawn = [cloudsInView.mtg, cloudsInView.iodc].filter((t) => t !== undefined).sort()[0];
  const meteosatInView = meteosatDrawn !== undefined;
  // Every 10 minutes while on and the page is shown (once on being shown again if due): Meteosat's newest hour at least 70 minutes old, and
  // each GIBS layer's newest slot from a probe of its `default` time (a layer whose probe fails, says nothing or hangs keeps
  // its time if newer than the newest slot an hour old, else takes that slot, and is probed again next time).
  useEffect(() => {
    if (!cloudLayer) return;
    let closed = false;
    let probe: AbortController | undefined;
    // New times: the map is drawn again to ask for their tiles (the label follows what is drawn).
    const moved = () => tileArrived();
    const refresh = () => {
      probe?.abort();
      const now = Date.now();
      const meteosat = meteosatTime(now);
      if (cloudLayer.setTimes({mtg: meteosat, iodc: meteosat})) moved();
      const mine = (probe = new AbortController());
      void probeGibsTimes((input, init) => fetch(input, init), mine.signal).then((found) => {
        if (closed || probe !== mine) return;
        if (cloudLayer.setTimes(nextGibsTimes(found, cloudLayer.times, now))) moved();
      });
    };
    const stop = refreshWhileShown(refresh, 600_000, {
      isHidden: () => document.visibilityState === 'hidden',
      onChange: (listener) => {
        document.addEventListener('visibilitychange', listener);
        return () => document.removeEventListener('visibilitychange', listener);
      },
    });
    return () => {
      closed = true;
      stop();
      probe?.abort();
      cloudLayer.close();
      cloudsDrawnLast.current = '';
      setCloudsInView({});
    };
  }, [cloudLayer, tileArrived]);
  const {background, chooseBackground, mapboxStyle, mapboxToken, hasBuiltInToken, saveToken, mapboxCache} = useBackground(tileArrived, dark, servedByKuukou);
  const {list: procedureList, procedure, chosen: chosenProcedure, choose: setChosenProcedure, transition: procedureTransition, chooseTransition: setProcedureTransition} = useProcedures(icao, loadProcedures);
  const flightLineDrawn = useMemo(() => (flightPlan && centre ? flightLineScene(flightPlan, centre) : undefined), [flightPlan, centre]);
  const planApproachDrawn = useMemo(() => (planApproach && centre ? procedureScene(planApproach.view, centre, {role: 'plan', transition: planApproach.transition || undefined}) : undefined), [planApproach, centre]);
  // The plan's own approach picked in the list is drawn once, as the plan's.
  const procedureDrawn = useMemo(() => (procedure && centre && !isPlanApproach(procedure, planApproach) ? procedureScene(procedure, centre, {role: 'picked', transition: procedureTransition || undefined}) : undefined), [procedure, centre, procedureTransition, planApproach]);
  // The profile strip follows the plan's approach, else a picked approach; a fix hovered there or on the map is emphasised in both.
  const profiled = planApproach ? {role: 'plan' as const, view: planApproach.view, transition: planApproach.transition} : procedure?.kind === 'APPROACH' ? {role: 'picked' as const, view: procedure, transition: procedureTransition} : null;
  const [hotFix, setHotFix] = useState<string | undefined>();
  // Cheap enough to work out with each sample.
  const profile = profiled ? profileOf(profiled.view, profiled.transition, ownship && ownship.altitudeFt !== undefined ? {lat: ownship.lat, lon: ownship.lon, altitudeFt: ownship.altitudeFt} : undefined) : undefined;
  const profileRole = profiled?.role;
  const hotFixRef = useRef(hotFix);
  useEffect(() => {
    hotFixRef.current = hotFix;
  }, [hotFix]);
  const [showKey, setShowKey] = useState(false);
  // The fix card a tap on a procedure fix opened, with where it was tapped (CSS px in the stage). It goes with any change of procedure or airport, a pan or zoom, and the next tap elsewhere.
  const [fixCardState, setFixCard] = useState<{owner: unknown[]; fix: ProcedureScene['fixes'][number]; kind: ProcedureView['kind']; glideAngleDeg?: number; x: number; y: number; left: boolean; up: boolean} | null>(null);
  // The open card's fix (scene coordinates) and its anchor element: each paint re-anchors the card to where the fix is now drawn (following recentres the view ~10 Hz), and closes it when the fix has left the screen.
  const fixCardFix = useRef<ProcedureScene['fixes'][number] | null>(null);
  const fixAnchor = useRef<HTMLDivElement>(null);
  const closeFixCard = useCallback(() => {
    fixCardFix.current = null;
    setFixCard(null);
  }, []);
  // A pan, a zoom (wheel or buttons) or the connect's cockpit fit takes the hazard and traffic cards away. Following's
  // recentre doesn't: the hazard card stays put, the traffic card goes with its aircraft (re-anchored in each paint).
  const closeTapCards = useCallback(() => {
    setHazardCard(null);
    setTrafficCard(null);
  }, []);
  const fixCardOwner = [icao, procedure, procedureTransition, planApproach];
  const fixCard = fixCardState && fixCardOwner.every((o, i) => o === fixCardState.owner[i]) ? fixCardState : null;
  // Measuring: while on, a one-finger drag draws a line instead of panning. The line is kept as positions
  // (so it stays put under pan, zoom and track-up) in a ref the paint reads; only its readout is state.
  const [measuring, setMeasuring] = useState(false);
  const measureRef = useRef<Measurement | null>(null);
  const measureDrag = useRef(false);
  const [measured, setMeasured] = useState<string | null>(null);
  // Whether the barbs on screen are blended between GFS grid points (zoomed in past a degree apart), so the map can say so.
  const [windsBlended, setWindsBlended] = useState(false);
  const [showChart, setShowChart] = useState(true);
  const [opacity, setOpacity] = useState(85);
  // Composite the chart's white page with 'darken' so the map shows through it (dark linework stays).
  const [whiteThrough, setWhiteThrough] = useState(false);
  // Draw the chart's not-to-scale insets in place on the map; off cuts them out so the map shows through.
  const [showInsets, setShowInsets] = useState(true);
  // The open chart's plan view, placed on the map: chart units to the map's nautical miles.
  const georef = chart?.list.georef;
  const placed = useMemo(() => (georef && data ? chartOnMap(georef, data.centre) : undefined), [georef, data]);
  const overlay = useMemo(() => (placed && showChart && chart && georef ? {list: chart.list, georef, matrix: placed, options: chart.options} : undefined), [placed, showChart, chart, georef]);

  useEffect(() => {
    let live = true;
    void loadBasemap('basemap.json').then((b) => live && setBase(b));
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!close || fine) return;
    let live = true;
    void loadBasemap('basemap-detail.json').then((b) => live && setFine(b));
    return () => {
      live = false;
    };
  }, [close, fine]);

  const draw = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      const base = viewRef.current;
      const show = area?.show;
      if (!canvas || !ctx || !scene || !base || !show) return;
      // Track-up: rotate every layer by the ownship's heading about its screen position (the pivot).
      // Follow keeps the ownship at the canvas centre, so that screen point is the rotation centre.
      // `bearingDeg` is what the ownship symbol subtracts so it points straight up. Off → north-up,
      // the view is untouched (bearing/pivot unset), and the whole frame is byte-identical to before.
      const bearingDeg = trackUp && ownship ? ownship.headingDeg : 0;
      let view = base;
      if (trackUp && ownship) {
        const o = project(ownship.lat, ownship.lon, frameCentre.current);
        view = {...base, bearing: ownship.headingDeg * RAD, pivot: {x: o.x * base.scale + base.offsetX, y: o.y * base.scale + base.offsetY}};
      }
      if (fixCardFix.current) {
        const at = anchorFix(fixCardFix.current, view, canvas.clientWidth, canvas.clientHeight);
        if (!at) closeFixCard();
        else if (fixAnchor.current) {
          fixAnchor.current.style.left = `${at.x}px`;
          fixAnchor.current.style.top = `${at.y}px`;
          fixAnchor.current.classList.toggle('left', at.left);
          fixAnchor.current.classList.toggle('up', at.up);
        }
      }
      // Satellite or Mapbox tiles over the ground; the MORA shading shows through while they load.
      const cloudsDrawn: CloudTimes = {};
      if (ground) {
        ground.imagery = background === 'satellite' ? (t: Tile) => tileCache.get(t) : undefined;
        ground.mapbox = mapboxCache ? (t: Tile) => mapboxCache.get(t) : undefined;
        ground.radar = radarCache ? (t: Tile) => radarCache.get(t) : undefined;
        ground.clouds = cloudLayer?.source((sat, time) => {
          const seen = cloudsDrawn[sat];
          if (!seen || time < seen) cloudsDrawn[sat] = time;
        });
      }
      // VATSIM: the online centre sectors go under the airports and the map's other symbols, over its ground and airspace;
      // their labels wait for the airports' tags, written over everything below.
      const online = onlineStations?.length ? (() => {
        const css = getComputedStyle(canvas);
        return {font: css.getPropertyValue('--ui').trim() || 'sans-serif', color: css.getPropertyValue('--atc').trim() || ATC_FALLBACK, paper: css.getPropertyValue('--paper').trim() || '#fff'};
      })() : undefined;
      let sectorLabels: SectorLabelPending[] = [];
      const paintOnlineSectors = online && onlineStations ? () => {
        const c = frameCentre.current;
        sectorLabels = paintSectors(ctx, onlineStations, (ring, outer) => placeRingNear(ring, c, (x, y) => toScreen(x, y, view), outer), {color: online.color, font: online.font, width: canvas.clientWidth, height: canvas.clientHeight});
      } : undefined;
      paintMap(ctx, scene, view, mapColors(canvas), show, icao, ground, [procedureDrawn, planApproachDrawn].filter((d) => d !== undefined).map((d) => (d.role === profileRole && hotFix !== undefined ? {...d, highlighted: hotFix} : d)), flightLineDrawn, undefined, paintOnlineSectors);
      // Where each procedure fix was drawn (CSS px), for the tests to tap, only when a test has asked (window.__koukuuzuTest); nothing without a procedure.
      if ((window as {__koukuuzuTest?: boolean}).__koukuuzuTest) {
        const drawnProcedures = [procedureDrawn, planApproachDrawn].filter((d) => d !== undefined);
        if (drawnProcedures.length) canvas.dataset.procedureFixes = JSON.stringify(drawnProcedures.flatMap((d) => d.fixes.map((f) => ({ident: f.ident, role: d.role, ...toScreen(f.x, f.y, view)}))));
        else delete canvas.dataset.procedureFixes;
      }
      // Tiles this frame didn't ask for stop loading.
      tileCache.settle();
      mapboxCache?.settle();
      radarCache?.settle();
      cloudLayer?.settle();
      // Which satellites are on screen and at what times, for the label and the credit: state only when they change.
      const cloudsDrawnNow = (Object.keys(cloudsDrawn) as SatId[]).sort().map((sat) => `${sat} ${cloudsDrawn[sat]}`).join();
      if (cloudLayer && cloudsDrawnNow !== cloudsDrawnLast.current) {
        cloudsDrawnLast.current = cloudsDrawnNow;
        setCloudsInView(cloudsDrawn);
      }
      // Weather hazards: each area outlined and lightly filled in its kind's colour, labelled at its top; kept on screen
      // for a tap to find. Under the chart laid over the map, the tracks, winds, trail and aircraft.
      hazardShapes.current = [];
      if (hazards?.length) {
        const css = getComputedStyle(canvas);
        const font = css.getPropertyValue('--ui').trim() || 'sans-serif';
        const colorOf = (kind: Hazard['kind']) => css.getPropertyValue(`--hazard-${kind}`).trim() || HAZARD_FALLBACK[kind];
        const c = frameCentre.current;
        ctx.save();
        ctx.font = `700 11px ${font}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        for (const h of hazards) {
          const color = colorOf(h.kind);
          for (const given of h.rings) {
            // A ring is unwrapped (whole across 180°), then placed on the copy of the world nearest the map's centre, as tracks are.
            const pts = placeRingNear(given, c, (x, y) => toScreen(x, y, view));
            if (!pts.length) continue;
            hazardShapes.current.push({hazard: h, pts});
            ctx.beginPath();
            pts.forEach((pt, i) => (i === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
            ctx.closePath();
            ctx.globalAlpha = 0.12;
            ctx.fillStyle = color;
            ctx.fill();
            ctx.globalAlpha = 1;
            ctx.strokeStyle = color;
            ctx.lineWidth = 1.5;
            ctx.stroke();
            const top = pts.reduce((a, b) => (b.y < a.y ? b : a));
            ctx.fillStyle = color;
            ctx.fillText(h.label, top.x, top.y - 3);
          }
        }
        ctx.restore();
      }
      // VATSIM: the controlled airports' tags beside their symbols (placed by VATSpy where the map draws no airport), from the
      // zoom where the map draws every airport; then the sector labels clear of them. Over the hazards, under the chart overlay
      // and the aircraft.
      if (online) {
        const {font, color, paper} = online;
        const c = frameCentre.current;
        ctx.save();
        ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
        const tagAt = (icao: string) => {
          const a = sceneAirports.get(icao);
          if (a) return toScreen(a.x, a.y, view);
          const p = atcPlaces.get(icao);
          if (!p) return undefined;
          const q = project(p.lat, p.lon, c);
          return {...toScreen(q.x, q.y, view), named: true};
        };
        // The zoom judged at the view's middle, as the area's detail is.
        const middle = viewMiddle(canvas.clientWidth, canvas.clientHeight, view, c);
        const tagBoxes = paintTags(ctx, atcTags, tagAt, {color, font, paper, pxPerNm: pxPerNm(view.scale, middle), view: {width: canvas.clientWidth, height: canvas.clientHeight, margin: TAG_VIEW_MARGIN}});
        const sectorsWritten = paintSectorLabels(ctx, sectorLabels, tagBoxes, {color, font, paper});
        // The tags drawn this frame, where (for the tests).
        if ((window as {__koukuuzuTest?: boolean}).__koukuuzuTest) canvas.dataset.atcTags = JSON.stringify(tagBoxes.map((b) => ({icao: b.icao, tag: atcTags.get(b.icao), ...tagAt(b.icao)})));
        // The sector labels written this frame (for the tests).
        if ((window as {__koukuuzuTest?: boolean}).__koukuuzuTest) canvas.dataset.atcSectors = JSON.stringify(sectorsWritten.map((l) => l.text));
        ctx.restore();
      } else {
        delete canvas.dataset.atcTags;
        delete canvas.dataset.atcSectors;
      }
      if (overlay) {
        // The chart goes on a layer of its own, laid over the map at the chosen opacity.
        const layer = (layerRef.current ??= document.createElement('canvas'));
        layer.width = canvas.width;
        layer.height = canvas.height;
        const lctx = layer.getContext('2d');
        if (lctx) {
          const [a, b, c, d, e, f] = overlay.matrix;
          const s = view.scale;
          let screen = [a * s, b * s, c * s, d * s, e * s + view.offsetX, f * s + view.offsetY] as const;
          if (view.bearing) {
            // Track-up: rotate the plate with the map — pre-multiply by the screen-space rotation
            // about the pivot by −bearing (the same transform as toScreen). Identity at bearing 0.
            const pivot = view.pivot ?? {x: 0, y: 0};
            const [rc, rs] = [Math.cos(-view.bearing), Math.sin(-view.bearing)];
            // Rot: q → pivot + R(q − pivot), as affine [rc, rs, −rs, rc, re, rf].
            const re = pivot.x - rc * pivot.x + rs * pivot.y;
            const rf = pivot.y - rs * pivot.x - rc * pivot.y;
            const [m0, m1, m2, m3, m4, m5] = screen;
            screen = [rc * m0 - rs * m1, rs * m0 + rc * m1, rc * m2 - rs * m3, rs * m2 + rc * m3, rc * m4 - rs * m5 + re, rs * m4 + rc * m5 + rf] as const;
          }
          renderOverlay(lctx, overlay.list, screen, view.dpr, overlay.georef.plan, showInsets ? [] : overlay.georef.insets, {...overlay.options, debugUnknown: false});
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.globalAlpha = opacity / 100;
          // 'darken' keeps the darker of chart vs map per pixel, so the white page lets the map through.
          // A night chart is the other way round (dark page, light linework), so it takes 'lighten'.
          if (whiteThrough) ctx.globalCompositeOperation = overlay.options.night ? 'lighten' : 'darken';
          ctx.drawImage(layer, 0, 0);
          ctx.restore();
        }
      }
      // Oceanic tracks: each a line through its points, with its letter or number at both ends, under the winds, trail and aircraft.
      if (tracks?.length) {
        const css = getComputedStyle(canvas);
        const color = css.getPropertyValue('--track').trim() || '#b45309';
        const font = css.getPropertyValue('--ui').trim() || 'sans-serif';
        ctx.save();
        ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.font = `700 12px ${font}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const line of tracks) {
          // A track's longitudes run on continuously (past ±180 across the date line), so it is placed whole:
          // shifted by whole turns to the copy of the world nearest the map's centre, not point by point.
          const c = frameCentre.current;
          const mid = (line.points[0]!.lon + line.points.at(-1)!.lon) / 2;
          const turn = 360 * Math.round((c.lon - mid) / 360);
          const pts = line.points.map((p) => toScreen((p.lon + turn - c.lon) * 60, project(p.lat, c.lon, c).y, view));
          ctx.strokeStyle = color;
          ctx.lineWidth = 2;
          ctx.beginPath();
          pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
          ctx.stroke();
          // Its letter in a disc at each end, so a track can be told from its neighbours where it starts and finishes.
          for (const end of [pts[0]!, pts.at(-1)!]) {
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(end.x, end.y, line.track.id.length > 1 ? 11 : 9, 0, 2 * Math.PI);
            ctx.fill();
            ctx.fillStyle = css.getPropertyValue('--paper').trim() || '#fff';
            ctx.fillText(line.track.id, end.x, end.y + 0.5);
          }
        }
        ctx.restore();
      }
      // Wind barbs: only for a field that is ready (status gates a mid-change stale frame), under the trail and ownship.
      if (winds?.on && winds.status === 'ready' && winds.field) {
        const field = winds.field;
        const [w, h] = [canvas.clientWidth, canvas.clientHeight];
        // The circle around the screen (its half-diagonal), so a rotated (track-up) view is still covered.
        const cx = (w / 2 - view.offsetX) / view.scale, cy = (h / 2 - view.offsetY) / view.scale, r = Math.hypot(w, h) / 2 / view.scale;
        const nw = unproject(cx - r, cy - r, frameCentre.current), se = unproject(cx + r, cy + r, frameCentre.current);
        const span = Math.min(se.lon - nw.lon, 359);
        // Barbs about WIND_SPACING_PX apart: one degree of latitude is 60 NM, so judge it at the middle. Out to a
        // degree apart they stand on GFS grid points; zoomed in closer (following, say), they fall between them,
        // blended from the four around, so there is still wind on screen.
        const ppn = pxPerNm(view.scale, unproject(cx, cy, frameCentre.current));
        const stepDeg = barbStepDeg(60 * ppn, WIND_SPACING_PX);
        const bbox = {north: Math.max(nw.lat, se.lat), south: Math.min(nw.lat, se.lat), west: nw.lon, east: nw.lon + span};
        setWindsBlended(stepDeg < 1);
        const samples = stepDeg >= 1 ? windGridPoints(bbox, stepDeg).map((p) => ({lat: p.lat, lon: p.lon, u: field.u[p.row * field.nx + p.col], v: field.v[p.row * field.nx + p.col]})) : windLattice(bbox, stepDeg).map((p) => ({...p, ...windAt(field, p.lat, p.lon)}));
        const color = getComputedStyle(canvas).getPropertyValue('--wind-barb').trim() || '#0f766e';
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        for (const p of samples) {
          const {u, v} = p;
          if (u === undefined || v === undefined || !Number.isFinite(u) || !Number.isFinite(v)) continue;
          const {dirDeg, speedKt} = windFromUv(u, v);
          const pr = project(p.lat, p.lon, frameCentre.current);
          const sp = toScreen(pr.x, pr.y, view);
          drawBarb(ctx, sp.x * view.dpr, sp.y * view.dpr, dirDeg, speedKt, view.dpr, color);
        }
        ctx.restore();
      }
      // VATSIM aircraft over the chart overlay, the tracks and the winds, under the trail and ownship. On the ground only at airport zoom.
      aircraftHits.current = [];
      if (onlineAircraft?.length) {
        const css = getComputedStyle(canvas);
        const c = frameCentre.current;
        const drawnAircraft = show.runways ? onlineAircraft : onlineAircraft.filter((a) => a.groundspeedKt >= GROUND_KT);
        const middle = viewMiddle(canvas.clientWidth, canvas.clientHeight, view, c);
        ctx.save();
        ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
        aircraftHits.current = paintAircraft(ctx, drawnAircraft, (lat, lon) => {
          const q = project(lat, lon, c);
          return toScreen(q.x, q.y, view);
        }, {color: css.getPropertyValue('--traffic').trim() || TRAFFIC_FALLBACK, font: css.getPropertyValue('--ui').trim() || 'sans-serif', paper: css.getPropertyValue('--paper').trim() || '#fff', labels: show.waypoints, bearingDeg, transitionFt, view: {width: canvas.clientWidth, height: canvas.clientHeight, margin: AIRCRAFT_VIEW_MARGIN}, arrow: arrowHalfAt(pxPerNm(view.scale, middle))});
        ctx.restore();
      }
      {
        const [w, h] = [canvas.clientWidth, canvas.clientHeight];
        const inView = aircraftHits.current.filter((p) => p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h);
        setAircraftInView(inView.length);
        const open = trafficCallsign.current;
        if (open) {
          const at = anchorTraffic(aircraftHits.current, open, w, h, trafficCardWidth());
          if (!at) {
            trafficCallsign.current = null;
            setTrafficCard(null);
          } else if (trafficAnchor.current) {
            trafficAnchor.current.style.left = `${at.x}px`;
            trafficAnchor.current.style.top = `${at.y}px`;
            // The card's side lives in state (React owns its class), updated only when the aircraft crosses the middle.
            if (at.flip !== trafficFlip.current) {
              trafficFlip.current = at.flip;
              setTrafficCard((card) => (card && card.flip !== at.flip ? {...card, flip: at.flip} : card));
            }
          }
        }
        if ((window as {__koukuuzuTest?: boolean}).__koukuuzuTest) {
          if (onlineAircraft?.length) canvas.dataset.traffic = JSON.stringify(inView.map((p) => ({callsign: p.aircraft.callsign, x: p.x, y: p.y})));
          else delete canvas.dataset.traffic;
        }
      }
      // The trail sits under the ownship. Each point goes through toScreen with the same `view` the map uses, so it rotates under track-up (identity at bearing 0).
      if (trail && trail.length >= 2) {
        const pts = trail.map((t) => {
          const pr = project(t.lat, t.lon, frameCentre.current);
          const sp = toScreen(pr.x, pr.y, view);
          return {x: sp.x * view.dpr, y: sp.y * view.dpr};
        });
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        drawTrail(ctx, pts, view.dpr);
        ctx.restore();
      }
      // The ownship goes last, over the chart; at the same device-pixel position paintMap puts a point of the frame.
      if (ownship) {
        const p = project(ownship.lat, ownship.lon, frameCentre.current);
        // paintMap leaves a dpr scale on the context; drawOwnship takes device pixels, so reset it like the overlay does.
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        // Under track-up the ownship points straight up (heading − bearing = 0); north-up draws it at its heading.
        drawOwnship(ctx, (p.x * view.scale + view.offsetX) * view.dpr, (p.y * view.scale + view.offsetY) * view.dpr, ownship.headingDeg - bearingDeg, view.dpr);
        // A north indicator at a fixed screen corner, rotated to point to true north (−bearing).
        if (trackUp) {
          // Top-left: the corner no panel opens over (panels open top-right, winds sit bottom-left).
          const margin = 30;
          const c = mapColors(canvas);
          drawNorthIndicator(ctx, margin * view.dpr, margin * view.dpr, northAngle(view), view.dpr, {paper: c.paper, rule: c.pencil, ink: c.ink});
        }
        ctx.restore();
      }
      // The measured line goes over everything, ends marked, in the same rotated frame as the map.
      const measure = measureRef.current;
      if (measure) {
        const c = mapColors(canvas);
        const at = (p: LatLon) => {
          const q = project(p.lat, p.lon, frameCentre.current);
          const sc = toScreen(q.x, q.y, view);
          return {x: sc.x * view.dpr, y: sc.y * view.dpr};
        };
        const a = at(measure.from);
        const b = at(measure.to);
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.lineCap = 'round';
        // A paper casing under the ink line keeps it readable over any background.
        for (const [colour, width] of [[c.paper, 5], [c.ink, 2]] as const) {
          ctx.strokeStyle = colour;
          ctx.lineWidth = width * view.dpr;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
        for (const p of [a, b]) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, 4 * view.dpr, 0, Math.PI * 2);
          ctx.fillStyle = c.paper;
          ctx.fill();
          ctx.strokeStyle = c.ink;
          ctx.lineWidth = 2 * view.dpr;
          ctx.stroke();
        }
        ctx.restore();
      }
    });
  }, [scene, area?.show, icao, overlay, opacity, whiteThrough, showInsets, ground, background, tileCache, mapboxCache, radarCache, cloudLayer, procedureDrawn, planApproachDrawn, hotFix, profileRole, flightLineDrawn, ownship, trail, trackUp, winds, dark, tracks, hazards, onlineAircraft, onlineStations, atcTags, atcPlaces, sceneAirports, transitionFt, closeFixCard]);

  // Asks for the area on screen when the view has left what's loaded or needs other detail;
  // when it comes, the frame moves to its centre and the view with it, so nothing jumps.
  const request = useRef(0);
  const areaRef = useRef(area);
  useEffect(() => {
    areaRef.current = area;
  }, [area]);
  // Returns whether a request went out (false when what's loaded already covers the view).
  const refresh = useCallback(
    (force = false): boolean => {
      const canvas = canvasRef.current;
      const view = viewRef.current;
      if (!canvas || !view) return false;
      const [w, h] = [canvas.clientWidth, canvas.clientHeight];
      const middle = viewMiddle(w, h, view, frameCentre.current);
      const needed = Math.min(WHOLE_WORLD_NM, Math.hypot(w, h) / 2 / view.scale);
      // Detail is judged in pixels per ground mile at the middle, which grows with latitude under Mercator.
      const ppn = pxPerNm(view.scale, middle);
      // The layers to show at this zoom, with the viewer's overrides: what the worker reads and the painter draws.
      const show = effectiveShow(detailAt(ppn), overridesRef.current, ppn, enrouteRef.current);
      // A change in what's shown at this zoom asks again.
      const detail = JSON.stringify(show);
      const loaded = areaRef.current;
      if (!force && loaded && loaded.detail === detail) {
        const p = project(middle.lat, middle.lon, loaded.data.centre);
        if (loaded.radiusNm >= WHOLE_WORLD_NM || Math.hypot(p.x, p.y) + needed <= loaded.radiusNm) return false;
      }
      const radiusNm = Math.min(WHOLE_WORLD_NM, needed * 1.5);
      const id = ++request.current;
      void loadArea(middle, show, radiusNm).then((data) => {
        if (id !== request.current) return;
        if (!data) {
          setNoData(true);
          return;
        }
        const now = viewRef.current;
        if (now) {
          const p = project(data.centre.lat, data.centre.lon, frameCentre.current);
          viewRef.current = {...now, offsetX: p.x * now.scale + now.offsetX, offsetY: p.y * now.scale + now.offsetY};
        }
        frameCentre.current = data.centre;
        setArea({data, radiusNm, pxPerNm: pxPerNm(view.scale, data.centre), detail, show});
      });
      return true;
    },
    [loadArea],
  );
  const settle = useRef(0);
  const later = useCallback(() => {
    clearTimeout(settle.current);
    settle.current = window.setTimeout(() => refresh(), 200);
  }, [refresh]);

  // Follow mode, read through refs so the effects it gates don't re-run when it flips.
  const followRef = useRef(follow);
  useEffect(() => {
    followRef.current = follow;
  }, [follow]);
  const onBreakFollowRef = useRef(onBreakFollow);
  useEffect(() => {
    onBreakFollowRef.current = onBreakFollow;
  }, [onBreakFollow]);
  // Turns follow off only when it was on, so a gesture is inert when not following and never churns state.
  const ownshipRef = useRef(ownship);
  useEffect(() => {
    ownshipRef.current = ownship;
  }, [ownship]);
  // After a zoom while following: the zoom is the pilot's, and follow recentres on the ownship at it
  // (so zooming keeps follow, and with it track-up). A no-op when not following.
  const refollow = useCallback(() => {
    const canvas = canvasRef.current;
    const view = viewRef.current;
    const os = ownshipRef.current;
    if (!followRef.current || !canvas || !view || !os) return;
    viewRef.current = recenterView(view, canvas.clientWidth, canvas.clientHeight, project(os.lat, os.lon, frameCentre.current));
  }, []);
  const breakFollow = useCallback(() => {
    if (followRef.current) onBreakFollowRef.current();
  }, []);
  // A refetch is in flight until the next area lands (refresh resets frameCentre then, which resets drift):
  // guards against launching overlapping drift refetches under the steady ~10 Hz ownship stream.
  const refetching = useRef(false);
  useEffect(() => {
    refetching.current = false;
  }, [area]);

  // Fit the chart's plan view when one is shown, else this many miles around the selected
  // airport, else the world. Turning the chart off or on keeps the view.
  const showChartRef = useRef(showChart);
  useEffect(() => {
    showChartRef.current = showChart;
  }, [showChart]);
  const fit = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let box: Rect;
    // A chosen procedure first: all of it, with a margin.
    const along = procedure ? projectWhole(procedure.routes.flatMap((r) => [...r.points, ...r.pieces.flatMap((p) => p.points)]), frameCentre.current) : [];
    if (along.length > 0) {
      const xs = along.map((p) => p.x);
      const ys = along.map((p) => p.y);
      const margin = 5;
      box = {x: Math.min(...xs) - margin, y: Math.min(...ys) - margin, width: Math.max(...xs) - Math.min(...xs) + 2 * margin, height: Math.max(...ys) - Math.min(...ys) + 2 * margin};
    } else if (placed && georef && showChartRef.current) {
      const [a, b, c, d, e, f] = placed;
      const {x, y, width, height} = georef.plan;
      const corners = [
        [x, y],
        [x + width, y],
        [x, y + height],
        [x + width, y + height],
      ].map(([u, v]) => [a * u! + c * v! + e, b * u! + d * v! + f] as const);
      const xs = corners.map((p) => p[0]);
      const ys = corners.map((p) => p[1]);
      box = {x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys)};
    } else if (focus) {
      box = around(project(focus.lat, focus.lon, frameCentre.current), FIT_NM);
    } else {
      box = worldBox(frameCentre.current);
    }
    viewRef.current = fitView(box, canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio || 1);
  }, [placed, georef, focus, procedure]);

  // A new airport or chart fits the map to it and asks for what's there; so does a chart that
  // becomes placeable once the area round it has loaded. Moving the frame doesn't refit.
  const drawRef = useRef(draw);
  const fitRef = useRef(fit);
  useEffect(() => {
    fitRef.current = fit;
  }, [fit]);
  const focusKey = focus?.icao;
  const canPlace = Boolean(placed);
  useEffect(() => {
    // While following, load the data but keep the view on the ownship: don't fit.
    if (!followRef.current) fitRef.current();
    refresh(true);
    drawRef.current();
  }, [focusKey, georef, canPlace, refresh]);
  // Choosing a procedure shows all of it.
  const procedureKey = procedure ? `${procedure.kind} ${procedure.name}` : '';
  useEffect(() => {
    if (!procedureKey) return;
    // While following, load the procedure but keep the view on the ownship: don't fit.
    if (!followRef.current) fitRef.current();
    refresh(true);
    drawRef.current();
  }, [procedureKey, refresh]);
  // One-shot route framing: a newly loaded plan fits the whole route exactly once. Keyed on the
  // plan's identity so later focus changes don't re-frame (clicking an airport still zooms to it).
  // It runs AFTER the focus/procedure fit effects so, on import, it is the last fit and wins; and it
  // re-asserts once when the origin's auto-loaded focus settles (the focus effect would otherwise fit
  // the single origin airport and steal the framing). fit() is left unchanged; this builds the box here.
  const framedPlan = useRef<string | null>(null);
  const originFramed = useRef(false);
  const planId = flightPlan ? `${flightPlan.origin}->${flightPlan.dest}#${flightPlan.points.map((p) => p.ident).join(',')}` : '';
  useEffect(() => {
    if (!flightPlan || flightPlan.points.length === 0) {
      framedPlan.current = null;
      originFramed.current = false;
      return;
    }
    const newPlan = framedPlan.current !== planId;
    if (newPlan) {
      framedPlan.current = planId;
      originFramed.current = false;
    }
    // While following the live ownship, load and draw the line but never yank the view.
    if (followRef.current) {
      originFramed.current = true;
      return;
    }
    const settling = focusKey === flightPlan.origin && !originFramed.current;
    // A later focus change that isn't the import's origin settle: leave the focus fit to stand.
    if (!newPlan && !settling) return;
    // Consume the one-shot only on the origin settle, so the focusKey fit that lands 1–2 commits
    // after import (when selectFromMap(origin) resolves) is re-asserted back to the whole route
    // rather than left on the single origin airport. The newPlan commit must NOT consume it.
    if (settling) originFramed.current = true;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const pts = projectWhole(flightPlan.points, frameCentre.current);
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const margin = 20;
    const box: Rect = {x: Math.min(...xs) - margin, y: Math.min(...ys) - margin, width: Math.max(...xs) - Math.min(...xs) + 2 * margin, height: Math.max(...ys) - Math.min(...ys) + 2 * margin};
    viewRef.current = fitView(box, canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio || 1);
    refresh(true);
    drawRef.current();
  }, [planId, focusKey, flightPlan, refresh]);

  // Changing a layer override refetches what the worker sends and repaints, keeping the view.
  const mountedForOverrides = useRef(false);
  useEffect(() => {
    if (!mountedForOverrides.current) {
      // The focus effect already fetches on mount; only act on later changes.
      mountedForOverrides.current = true;
      return;
    }
    refresh(true);
    drawRef.current();
  }, [overrides, enrouteChart, refresh]);

  // Connect flow: when follow turns on, or the first ownship sample arrives while following, put the
  // ownship on screen and fetch the area round it — independent of focus/airport. Only the first time
  // in a connection sets the cockpit zoom; a later re-follow keeps the pilot's zoom and just recentres.
  const wasFollowing = useRef(follow);
  const hadOwnship = useRef(ownship != null);
  const cockpitSet = useRef(false);
  useEffect(() => {
    if (ownship == null) cockpitSet.current = false;
    const turnedOn = follow && !wasFollowing.current;
    const firstSample = follow && ownship != null && !hadOwnship.current;
    wasFollowing.current = follow;
    hadOwnship.current = ownship != null;
    const canvas = canvasRef.current;
    if (!(turnedOn || firstSample) || !ownship || !canvas) return;
    frameCentre.current = {lat: ownship.lat, lon: ownship.lon};
    const p = project(ownship.lat, ownship.lon, frameCentre.current);
    const view = viewRef.current;
    viewRef.current = cockpitSet.current && view ? recenterView(view, canvas.clientWidth, canvas.clientHeight, p) : cockpitFit(canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio || 1, p, COCKPIT_NM);
    cockpitSet.current = true;
    closeTapCards();
    refresh(true);
    drawRef.current();
  }, [follow, ownship, refresh, closeTapCards]);

  // Follow: each ownship sample recentres the view on it (cheap, no refetch). When it drifts past a
  // fraction of the loaded radius, refetch the area round it — driven by drift, not the 200ms debounce
  // (which never fires under a steady stream), and guarded so refetches don't overlap.
  useEffect(() => {
    if (!followRef.current || !ownship) return;
    const canvas = canvasRef.current;
    const view = viewRef.current;
    if (!canvas || !view) return;
    const here = project(ownship.lat, ownship.lon, frameCentre.current);
    viewRef.current = recenterView(view, canvas.clientWidth, canvas.clientHeight, here);
    drawRef.current();
    const loaded = areaRef.current;
    // refresh(false) only asks once the drift plus the needed radius leaves what's loaded (which depends on
    // the zoom, now the pilot's); it says whether it asked, so `refetching` is never latched without a request.
    if (loaded && !refetching.current && driftedOut(project(ownship.lat, ownship.lon, loaded.data.centre), loaded.radiusNm)) {
      refetching.current = refresh(false);
    }
  }, [ownship, refresh]);

  // A new size keeps the middle of the view where it is.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let size = {w: canvas.clientWidth, h: canvas.clientHeight};
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr));
      const [w, h] = [canvas.clientWidth, canvas.clientHeight];
      if (!viewRef.current || size.w === 0 || size.h === 0) fitRef.current();
      else viewRef.current = {...panBy(viewRef.current, (w - size.w) / 2, (h - size.h) / 2), dpr};
      size = {w, h};
      later();
      drawRef.current();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();
    return () => observer.disconnect();
  }, [later]);

  useEffect(() => {
    drawRef.current = draw;
    // `ownship` is a dependency of draw, so a new position repaints here.
    draw();
  }, [draw]);
  // Each imagery tile that arrives redraws the map (one frame for any that come together).
  useEffect(() => {
    if (tilesLoaded > 0) drawRef.current();
  }, [tilesLoaded]);

  const limits = useCallback(() => {
    const canvas = canvasRef.current;
    const [w, h] = [canvas?.clientWidth ?? 1000, canvas?.clientHeight ?? 1000];
    // The furthest zoom-out: the same world box fit() uses, so the width-fit and height-fit agree.
    const box = worldBox(frameCentre.current);
    return {min: Math.min(w / box.width, h / box.height) / 1.5, max: MAX_ZOOM};
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      if (!viewRef.current) return;
      e.preventDefault();
      closeFixCard();
      closeTapCards();
      viewRef.current = zoomAt(viewRef.current, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), e.offsetX, e.offsetY, limits());
      refollow();
      draw();
      later();
    };
    canvas.addEventListener('wheel', onWheel, {passive: false});
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [draw, later, limits, refollow, closeFixCard, closeTapCards]);

  // A drag pans; a click (no movement to speak of) on an airport selects it.
  const drag = useRef<{x: number; y: number; moved: number} | null>(null);
  // Active pointers by id; two of them pinch. `pinched` marks the gesture so its end is not a tap.
  const pointers = useRef(new Map<number, {x: number; y: number}>());
  const pinched = useRef(false);
  const zoomButton = (factor: number) => {
    const canvas = canvasRef.current;
    if (!canvas || !viewRef.current) return;
    closeFixCard();
    closeTapCards();
    viewRef.current = zoomAt(viewRef.current, factor, canvas.clientWidth / 2, canvas.clientHeight / 2, limits());
    refollow();
    draw();
    later();
  };
  const shown = !noData;
  // The label names the oldest time of NASA's infrared drawn in view, and Meteosat's.
  const cloudsLabelTimes = {gibs: gibsLabelTime(cloudsInView, Object.keys(cloudsInView) as SatId[]), meteosat: meteosatDrawn};

  // Hit-testing uses the forward (rotation-aware) transform: under track-up airportAt must rotate the
  // anchors the same way the paint did, else clicks miss. Off/no-ownship → the view unchanged (identity).
  const hitView = (): View | null => {
    const view = viewRef.current;
    if (!view || !trackUp || !ownship) return view;
    const o = project(ownship.lat, ownship.lon, frameCentre.current);
    return {...view, bearing: ownship.headingDeg * RAD, pivot: {x: o.x * view.scale + view.offsetX, y: o.y * view.scale + view.offsetY}};
  };

  /** Pixels per ground mile as the map is painted (paintMap judges its labels the same way), which says whether procedure fixes take taps. */
  const hitPxPerNm = (view: View): number => (centre ? pxPerNm(view.scale, centre) : view.scale);

  /** The position under a point of the canvas, through the same rotated view the map is drawn with. */
  const positionAt = (canvas: HTMLCanvasElement, clientX: number, clientY: number): LatLon | null => {
    const hv = hitView();
    if (!hv) return null;
    const rect = canvas.getBoundingClientRect();
    const f = fromScreen(clientX - rect.left, clientY - rect.top, hv);
    return unproject(f.x, f.y, frameCentre.current);
  };
  const setMeasure = (m: Measurement | null) => {
    measureRef.current = m;
    setMeasured(m ? measureText(m) : null);
    draw();
  };
  const toggleMeasuring = () => {
    measureDrag.current = false;
    setMeasure(null);
    setMeasuring((on) => !on);
  };

  return (
    <main className="chart-view map-view">
      <div className="view-bar">
        {switcher}
        {shown && chart && (
          <div className="chart-overlay">
            {georef ? (
              <>
                <label>
                  <input type="checkbox" checked={showChart} onChange={(e) => setShowChart(e.target.checked)} /> {chart.name} on the map
                </label>
                {showChart && <input type="range" min={20} max={100} step={5} value={opacity} aria-label="Chart opacity" onChange={(e) => setOpacity(Number(e.target.value))} />}
                {showChart && (
                  <label>
                    <input type="checkbox" checked={whiteThrough} onChange={(e) => setWhiteThrough(e.target.checked)} /> Map through white
                  </label>
                )}
                {showChart && (
                  <label>
                    <input type="checkbox" checked={showInsets} onChange={(e) => setShowInsets(e.target.checked)} /> Show insets
                  </label>
                )}
              </>
            ) : (
              <span>{chart.name} can't be placed on the map: it has no georeference.</span>
            )}
          </div>
        )}
        {shown && (
          <div className="bar-group bar-map">
            <ProcedurePicker list={procedureList} chosen={procedure ? chosenProcedure : ''} onChoose={setChosenProcedure} transitions={transitionNames(procedure)} transition={procedureTransition} onChooseTransition={setProcedureTransition} />
            <BackgroundPicker background={background} onChoose={chooseBackground} dark={dark} />
            {mapboxStyle && <MapboxToken token={mapboxToken} hasBuiltInToken={hasBuiltInToken} onSave={saveToken} why={servedByKuukou ? SERVED_TOKEN_NOTE : undefined} />}
            <LayerFilter
              overrides={overrides}
              onChange={changeOverrides}
              pxPerNm={area?.pxPerNm ?? 0}
              xplane={xplane}
              hiddenBy={chartHidden}
              chart={
                <>
                  <label className="enroute-picker">
                    Chart
                    <select value={enroute} onChange={(e) => changeEnroute(e.target.value as Chart)}>
                      {(Object.keys(CHART_LABELS) as Chart[]).map((c) => (
                        <option key={c} value={c}>
                          {c === 'auto' && picked ? `Auto: ${CHART_LABELS[picked]}` : CHART_LABELS[c]}
                        </option>
                      ))}
                    </select>
                  </label>
                  {!xplane && (enrouteChart === 'ifr-high' || enrouteChart === 'ifr-low') && <p className="note enroute-note">High and low airways need the X-Plane folder.</p>}
                </>
              }
            />
            <button type="button" className="map-key-button" aria-expanded={showKey} onClick={() => setShowKey((k) => !k)}>
              Key
            </button>
          </div>
        )}
        {shown && (
          <div className="bar-group bar-sim">
            {simControl}
            {ownship && onRecenter && (
              <button type="button" className="map-follow-button" aria-pressed={follow} onClick={onRecenter}>
                {follow ? 'Following' : 'Follow'}
              </button>
            )}
            {ownship && follow && onToggleTrackUp && (
              <button type="button" className="map-trackup-button" aria-pressed={Boolean(trackUp)} onClick={onToggleTrackUp}>
                {trackUp ? 'Track up' : 'North up'}
              </button>
            )}
          </div>
        )}
        {shown && (
          <ZoomControls
            onZoom={zoomButton}
            onFit={() => {
              breakFollow();
              fit();
              draw();
              later();
            }}
          />
        )}
      </div>
      {noData && <p className="placeholder">This folder has no navigation database, so there's no map.</p>}
      {/* The map and what floats over it, one job per corner: north marker top-left (drawn on the canvas),
          next waypoint beside it, panels top-right, winds bottom-left, credit bottom-right. */}
      <div className="map-stage" hidden={!shown}>
      {shown && flightPlan && ownship && activeWaypoint != null && <NextWaypoint plan={flightPlan} ownship={ownship} index={activeWaypoint} />}
      {shown && hazardCard && (
        <div className="hazard-card-anchor" style={{left: hazardCard.x, top: hazardCard.y}}>
          <HazardCard hazard={hazardCard.hazard} flip={hazardCard.flip} onClose={() => setHazardCard(null)} />
        </div>
      )}
      {shown && trafficCard && trafficCardAircraft && (
        <div ref={trafficAnchor} className="hazard-card-anchor" style={{left: trafficCard.x, top: trafficCard.y}}>
          <TrafficCard aircraft={trafficCardAircraft} transitionFt={transitionFt} flip={trafficCard.flip} onClose={closeTrafficCard} />
        </div>
      )}
      {shown && fixCard && (
        <div ref={fixAnchor} className={`fix-card-anchor${fixCard.left ? ' left' : ''}${fixCard.up ? ' up' : ''}`} style={{left: fixCard.x, top: fixCard.y}}>
          <FixCard fix={fixCard.fix} kind={fixCard.kind} glideAngleDeg={fixCard.glideAngleDeg} onClose={closeFixCard} />
        </div>
      )}
      {shown && showKey && <MapKey onClose={() => setShowKey(false)} xplane={xplane} />}
      {shown && enrouteChart && (
        <p className="enroute-badge">
          {CHART_LABELS[enrouteChart]} chart{enroute === 'auto' ? ' (Auto)' : ''}
        </p>
      )}
      {shown && (
        // The switches bottom-left and the credits bottom-right, in one row that wraps the credits under the switches
        // where both don't fit (a phone), so no credit is ever under a switch.
        <div className="map-foot">
        <div className="map-switches">
          <div className="map-switch map-measure">
            <label title="Drag on the map to measure a distance and bearing">
              <input type="checkbox" checked={measuring} onChange={toggleMeasuring} />
              Measure
            </label>
            {measuring && <span role="status">{measured ?? 'Drag on the map'}</span>}
          </div>
          {hazardsControl}
          {online && <OnlineControl online={online} aircraftInView={aircraftInView} />}
          {xplane || servedByKuukou ? (
            <div className="map-switch radar-control">
              <label title="NOAA's US radar mosaic, as map tiles from the Iowa Environmental Mesonet. Off, nothing is asked for.">
                <input type="checkbox" checked={radarOn} onChange={(e) => changeRadar(e.target.checked)} />
                Radar (US)
              </label>
            </div>
          ) : null}
          {xplane || servedByKuukou ? (
            <div className="map-switch clouds-control">
              <label title="Infrared cloud tops worldwide, from NASA GIBS (GOES, Himawari) and EUMETSAT (Meteosat), coldest and highest in colour. Off, nothing is asked for.">
                <input type="checkbox" checked={cloudsOn} onChange={(e) => changeClouds(e.target.checked)} />
                Satellite clouds
              </label>
              {cloudsShown && cloudsLabel(cloudsLabelTimes, meteosatInView) && <span className="clouds-label" title="Image times: NASA's infrared (GOES-East, GOES-West, Himawari) at the oldest of those drawn in view, and Meteosat's when in view">{cloudsLabel(cloudsLabelTimes, meteosatInView)}</span>}
            </div>
          ) : null}
          {tracksControl}
          {windsControl}
          {winds?.on && winds.status === 'ready' && windsBlended && <p className="winds-note">Barbs blended from GFS's 1° grid (about 60 NM apart), not local wind</p>}
        </div>
        {/* Stacked, the online credit on top and the background's at the bottom. */}
        <div className="map-credits">
          {online && (online.traffic.on || online.atc.on) && <p className="map-credit online-credit">{ONLINE_CREDIT}</p>}
          {radarShown && <p className="map-credit radar-credit">{RADAR_CREDIT}</p>}
          {cloudsShown && <p className="map-credit clouds-credit">{cloudsCredit(meteosatDrawn)}</p>}
          {mapboxCache && <p className="map-credit">{MAPBOX_CREDIT}</p>}
          {background === 'satellite' && <p className="map-credit">{IMAGERY_CREDIT}</p>}
        </div>
        </div>
      )}
      <canvas
        ref={canvasRef}
        data-testid="map-canvas"
        role="img"
        className="chart-canvas"
        aria-label={icao ? `Map around ${icao}` : 'World map'}
        hidden={!shown}
        onPointerDown={(e) => {
          closeFixCard();
          closeTapCards();
          pointers.current.set(e.pointerId, {x: e.clientX, y: e.clientY});
          if (pointers.current.size > 1) pinched.current = true;
          drag.current = {x: e.clientX, y: e.clientY, moved: 0};
          e.currentTarget.setPointerCapture(e.pointerId);
          if (measuring) {
            // One finger starts a new line; a second finger turns the gesture into a pinch and drops it.
            const from = pointers.current.size === 1 ? positionAt(e.currentTarget, e.clientX, e.clientY) : null;
            measureDrag.current = from !== null;
            setMeasure(from ? {from, to: from} : null);
          }
        }}
        onPointerMove={(e) => {
          const canvas = e.currentTarget;
          if (!drag.current) {
            if (measuring) {
              canvas.style.cursor = '';
              return;
            }
            // Hovering: a pointing hand over an airport says it can be clicked.
            const rect = canvas.getBoundingClientRect();
            const hv = hitView();
            const over = scene && hv && airportAt(scene, hv, e.clientX - rect.left, e.clientY - rect.top);
            const x = e.clientX - rect.left, y = e.clientY - rect.top;
            canvas.style.cursor = over || aircraftHits.current.some((p) => Math.hypot(p.x - x, p.y - y) <= aircraftHitPx(e.pointerType)) ? 'pointer' : '';
            // A fix of the approach in the strip, under the pointer, is picked out there too.
            const onFix = hv && profileRole ? procedureFixAt([procedureDrawn, planApproachDrawn].filter((d) => d !== undefined).filter((d) => d.role === profileRole), hv, e.clientX - rect.left, e.clientY - rect.top, hitPxPerNm(hv)) : undefined;
            if (onFix?.fix.ident !== hotFixRef.current) setHotFix(onFix?.fix.ident);
            return;
          }
          if (!viewRef.current) return;
          const next = {x: e.clientX, y: e.clientY};
          if (pointers.current.size >= 2) {
            const prev = pointers.current.get(e.pointerId);
            const other = [...pointers.current.entries()].find(([id]) => id !== e.pointerId)?.[1];
            if (!prev || !other) return;
            viewRef.current = pinch(viewRef.current, prev, other, next, other, limits());
            refollow();
            pointers.current.set(e.pointerId, next);
            draw();
            return;
          }
          if (measureDrag.current && measureRef.current) {
            // Measuring: the drag stretches the line and the map stays where it is.
            const to = positionAt(canvas, e.clientX, e.clientY);
            if (to) setMeasure({from: measureRef.current.from, to});
            drag.current = {x: e.clientX, y: e.clientY, moved: drag.current.moved + Math.hypot(e.clientX - drag.current.x, e.clientY - drag.current.y)};
            pointers.current.set(e.pointerId, next);
            return;
          }
          const dx = e.clientX - drag.current.x;
          const dy = e.clientY - drag.current.y;
          if (dx !== 0 || dy !== 0) breakFollow();
          viewRef.current = panBy(viewRef.current, dx, dy);
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            moved: drag.current.moved + Math.hypot(dx, dy),
          };
          pointers.current.set(e.pointerId, next);
          draw();
        }}
        onPointerLeave={() => setHotFix(undefined)}
        onPointerUp={(e) => {
          pointers.current.delete(e.pointerId);
          if (pinched.current) {
            // A finger lifting out of a pinch is not a tap; the one left re-anchors its pan.
            const left = [...pointers.current.values()][0];
            if (left) {
              drag.current = {x: left.x, y: left.y, moved: Infinity};
            } else {
              drag.current = null;
              pinched.current = false;
              later();
            }
            return;
          }
          const wasClick = drag.current && drag.current.moved < 4;
          drag.current = null;
          if (measuring) {
            // The line stays until the next drag; a tap without a drag takes it away. Airports are not picked while measuring.
            measureDrag.current = false;
            if (wasClick) setMeasure(null);
            return;
          }
          if (!wasClick) {
            later();
            return;
          }
          const hv = hitView();
          if (!scene || !hv) return;
          const rect = e.currentTarget.getBoundingClientRect();
          // A procedure fix under the tap wins over an airport; the card shows for the procedure the fix is drawn for.
          const fixHit = procedureFixAt([procedureDrawn, planApproachDrawn].filter((d) => d !== undefined), hv, e.clientX - rect.left, e.clientY - rect.top, hitPxPerNm(hv));
          if (fixHit) {
            const view = fixHit.scene.role === 'plan' ? planApproach?.view : procedure;
            fixCardFix.current = view ? fixHit.fix : null;
            if (view) setFixCard({owner: fixCardOwner, fix: fixHit.fix, kind: view.kind, glideAngleDeg: view.final?.verticalAngleDeg, ...anchorFix(fixHit.fix, hv, e.currentTarget.clientWidth, e.currentTarget.clientHeight)!});
            return;
          }
          // An airport under the tap wins over a weather hazard (an area can cover a whole region and its airports).
          const tx = e.clientX - rect.left;
          const ty = e.clientY - rect.top;
          const hit = airportAt(scene, hv, tx, ty);
          if (hit) {
            if (hit.ident !== icao) onSelectAirport(hit.ident);
            return;
          }
          // Else an online aircraft within reach of the tap opens its card (the nearest wins).
          let nearest: {aircraft: OnlineAircraft; d: number} | undefined;
          for (const p of aircraftHits.current) {
            const d = Math.hypot(p.x - tx, p.y - ty);
            if (d <= aircraftHitPx(e.pointerType) && (!nearest || d < nearest.d)) nearest = {aircraft: p.aircraft, d};
          }
          if (nearest) {
            // The card hangs at the aircraft (not the tap), as each paint will re-anchor it.
            const at = anchorTraffic(aircraftHits.current, nearest.aircraft.callsign, e.currentTarget.clientWidth, e.currentTarget.clientHeight, trafficCardWidth());
            if (at) setTrafficCard({callsign: nearest.aircraft.callsign, ...at});
            return;
          }
          // Else a weather hazard under the tap opens its card (the topmost drawn wins).
          const hazardHit = [...hazardShapes.current].reverse().find((sh) => insidePolygon(sh.pts, tx, ty));
          if (hazardHit) setHazardCard({hazard: hazardHit.hazard, x: tx, y: ty, flip: tx > e.currentTarget.clientWidth / 2});
        }}
        onPointerCancel={(e) => {
          pointers.current.delete(e.pointerId);
          const left = [...pointers.current.values()][0];
          if (left) {
            drag.current = {x: left.x, y: left.y, moved: Infinity};
            return;
          }
          drag.current = null;
          pinched.current = false;
          later();
        }}
        onLostPointerCapture={(e) => {
          // A pointer can vanish without an up or cancel (iPad); drop it so the next touch is not a phantom pinch.
          pointers.current.delete(e.pointerId);
          if (pointers.current.size >= 2) return;
          pinched.current = false;
          const left = [...pointers.current.values()][0];
          if (left && drag.current) drag.current = {x: left.x, y: left.y, moved: Infinity};
          else if (!left) drag.current = null;
        }}
      />
      </div>
      {shown && profile && profiled && <ProfileStrip profile={profile} onHoverFix={setHotFix} highlighted={hotFix} role={profiled.role} title={`${procedureLabel(profiled.view)}${profiled.transition ? ' from ' + profiled.transition : ''}`} />}
    </main>
  );
}
