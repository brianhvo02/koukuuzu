// Worldwide infrared clouds: NASA GIBS (GOES-East, GOES-West, Himawari) and EUMETSAT EUMETView (Meteosat MTG, IODC) as
// Web Mercator tiles. Each tile goes to the satellite whose sub-point is nearest, and each satellite's image fades out from
// 60 to 70 degrees of its sub-point, nothing drawn beyond.

import type {Tile} from './imagery.ts';

export type SatId = 'goes-east' | 'goes-west' | 'himawari' | 'mtg' | 'iodc';

export const SATELLITES: Record<SatId, {lon: number; source: 'gibs' | 'eumetsat'; layer: string}> = {
  'goes-east': {lon: -75.2, source: 'gibs', layer: 'GOES-East_ABI_Band13_Clean_Infrared'},
  'goes-west': {lon: -137.2, source: 'gibs', layer: 'GOES-West_ABI_Band13_Clean_Infrared'},
  himawari: {lon: 140.7, source: 'gibs', layer: 'Himawari_AHI_Band13_Clean_Infrared'},
  mtg: {lon: 0, source: 'eumetsat', layer: 'mtg_fd:ir105_hrfi'},
  iodc: {lon: 45.5, source: 'eumetsat', layer: 'msg_iodc:ir108'},
};

export const GIBS_PROBE_HEADER = 'layer-time-actual';
export const GIBS_MAX_ZOOM = 6;
const MAX_ANGLE = 70;
const FADE_FROM = 60;
const HOUR_MS = 3_600_000;
const SLOT_MS = 600_000;
/** Added to EUMETSAT's hour, so a clock a little fast never asks for an image under an hour old. */
const METEOSAT_MARGIN_MS = 600_000;
const WORLD_M = 20037508.342789244;
const RAD = Math.PI / 180;

/** Longitude and latitude (degrees) of a Web Mercator tile's centre; the column may lie in any world copy. */
function tileCentre({z, row, col}: Tile): {lon: number; lat: number} {
  const n = 2 ** z;
  const lon = (((((col + 0.5) / n) * 360 - 180 + 180) % 360) + 360) % 360 - 180;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (row + 0.5)) / n))) / RAD;
  return {lon, lat};
}

/** The satellite whose sub-point is nearest the tile centre, if within 70 degrees of it. */
export function satelliteFor(tile: Tile): SatId | undefined {
  const {lon, lat} = tileCentre(tile);
  return satelliteAt(lon, lat);
}

/** The satellite whose sub-point is nearest a point (longitude in [-180, 180)), if within 70 degrees of it. */
function satelliteAt(lon: number, lat: number): SatId | undefined {
  return nearest(lat, (sat) => lon - SATELLITES[sat].lon);
}

/** The satellite with the smallest great-circle angle to a point at `lat` and `dlon(sat)` degrees from its sub-point. */
function nearest(lat: number, dlon: (sat: SatId) => number): SatId | undefined {
  let best: SatId | undefined;
  let bestAngle = Infinity;
  for (const id of Object.keys(SATELLITES) as SatId[]) {
    const cos = Math.cos(lat * RAD) * Math.cos(dlon(id) * RAD);
    const angle = Math.acos(Math.min(1, Math.max(-1, cos))) / RAD;
    if (angle < bestAngle) {
      bestAngle = angle;
      best = id;
    }
  }
  return bestAngle < MAX_ANGLE ? best : undefined;
}

/** Half the width (degrees of longitude) of the band either side of a boundary between two disks where both are blended. */
export const FEATHER_DEG = 4;

const mod360 = (x: number) => ((x % 360) + 360) % 360;
/** Signed degrees from `from` to `to` the short way, in [-180, 180). */
const towards = (from: number, to: number) => mod360(to - from + 180) - 180;

/** The boundaries of a satellite's share of the world, halfway in longitude to its neighbours west and east, and who they are. */
function territory(sat: SatId): {west: number; east: number; westOf: SatId; eastOf: SatId} {
  const own = SATELLITES[sat].lon;
  let [west, east] = [-360, 360];
  let [westOf, eastOf] = [sat, sat];
  for (const id of Object.keys(SATELLITES) as SatId[]) {
    if (id === sat) continue;
    const d = towards(own, SATELLITES[id].lon);
    if (d < 0 && d > west) [west, westOf] = [d, id];
    if (d > 0 && d < east) [east, eastOf] = [d, id];
  }
  return {west: own + west / 2, east: own + east / 2, westOf, eastOf};
}

/**
 * How much of a satellite's image to show at a longitude: 1 inside its share of the world, 0 outside, and across each
 * boundary a ramp over FEATHER_DEG either side, so two neighbours' weights sum to 1 and a seam becomes a blend. Given
 * the satellites that are drawn there (`drawn`), a boundary whose neighbour isn't among them is no boundary: this
 * satellite keeps full weight across it, so a polar tile only one of the pair sees isn't left half faded.
 */
export function featherWeight(sat: SatId, lon: number, drawn?: readonly SatId[]): number {
  const {west, east, westOf, eastOf} = territory(sat);
  const fromWest = drawn && !drawn.includes(westOf) ? Infinity : towards(west, lon);
  const toEast = drawn && !drawn.includes(eastOf) ? Infinity : towards(lon, east);
  return Math.min(1, Math.max(0, 0.5 + Math.min(fromWest, toEast) / (2 * FEATHER_DEG)));
}

/**
 * The satellites a tile needs: those with some weight across its longitudes that see some of it within 70 degrees (by
 * its point nearest each sub-point). Empty where no satellite sees it.
 */
export function satellitesFor({z, row, col}: Tile): SatId[] {
  const n = 2 ** z;
  const edgeLat = (r: number) => Math.atan(Math.sinh(Math.PI * (1 - (2 * r) / n))) / RAD;
  const [north, south] = [edgeLat(row), edgeLat(row + 1)];
  const lat = north > 0 && south < 0 ? 0 : north > 0 ? south : north;
  const west = mod360((col / n) * 360) - 180;
  const width = 360 / n;
  const out: SatId[] = [];
  for (const id of Object.keys(SATELLITES) as SatId[]) {
    const own = territory(id);
    // The weighted span, west edge and width, against the tile's span: cyclic intervals meet if either starts in the other.
    const start = own.west - FEATHER_DEG;
    const span = mod360(own.east - own.west) + 2 * FEATHER_DEG;
    if (!(mod360(west - start) < span || mod360(start - west) < width)) continue;
    const east = mod360(SATELLITES[id].lon - west);
    const dlon = east <= width ? 0 : Math.min(east - width, 360 - east);
    if (Math.acos(Math.cos(lat * RAD) * Math.cos(dlon * RAD)) / RAD < MAX_ANGLE) out.push(id);
  }
  return out;
}

/**
 * Opacity factor by great-circle angle from a satellite's sub-point: full to 60 degrees, fading linearly to nothing at
 * 70. Towards the edge of its view a satellite looks through a long slant of cold upper air, which reads as storm tops.
 * This replaces a fade by latitude (full to 60, none from 70): the angle to a sub-point on the equator is never less
 * than the latitude, so this fade is never weaker than that one and also fades the edge of a view east or west.
 */
export function limbFade(angleDeg: number): number {
  if (angleDeg <= FADE_FROM) return 1;
  if (angleDeg >= MAX_ANGLE) return 0;
  return (MAX_ANGLE - angleDeg) / (MAX_ANGLE - FADE_FROM);
}

/** Great-circle angle (degrees) from a satellite's sub-point (on the equator) to a point, at any longitude. */
export function subPointAngle(sat: SatId, lon: number, lat: number): number {
  const cos = Math.cos(lat * RAD) * Math.cos((lon - SATELLITES[sat].lon) * RAD);
  return Math.acos(Math.min(1, Math.max(-1, cos))) / RAD;
}

const COS_FULL = Math.cos(FADE_FROM * RAD);
const COS_NONE = Math.cos(MAX_ANGLE * RAD);

/** limbFade from the angle's cosine, without the arccosine away from the fade band. */
export function limbFadeOfCos(cos: number): number {
  if (cos >= COS_FULL) return 1;
  if (cos <= COS_NONE) return 0;
  return limbFade(Math.acos(cos) / RAD);
}

/**
 * One satellite's share of a pixel, from each satellite's feather weight there and fade from its own sub-point (`own`
 * among `parts`). Each image is faded first, then the feather is renormalised over what is left, so where one fades the
 * other fills in: the shares are weight × fade over their sum, scaled to the larger fade. On each side of a boundary
 * the satellite there is the nearer one (the angle grows with the longitude from the sub-point), so that larger fade
 * is its own and the shares meet each satellite's own fade at the band's edges without a step.
 */
export function blendShare(own: number, parts: readonly {weight: number; fade: number}[]): number {
  let sum = 0;
  let most = 0;
  for (const {weight, fade} of parts) {
    if (weight <= 0) continue;
    sum += weight * fade;
    most = Math.max(most, fade);
  }
  const mine = parts[own];
  return sum > 0 && mine ? ((mine.weight * mine.fade) / sum) * most : 0;
}

/**
 * How much of a satellite's image to show at a point: its feather weight among the satellites drawn there (`drawn`, all
 * by default) and each one's fade from its own sub-point, blended by blendShare. Zero beyond 70 degrees of its sub-point.
 */
export function seamWeight(sat: SatId, lon: number, lat: number, drawn?: readonly SatId[]): number {
  const sats = drawn ? (drawn.includes(sat) ? drawn : [...drawn, sat]) : (Object.keys(SATELLITES) as SatId[]);
  const parts = sats.map((id) => ({weight: featherWeight(id, lon, drawn), fade: limbFade(subPointAngle(id, lon, lat))}));
  return blendShare(sats.indexOf(sat), parts);
}

function iso(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Newest 10-minute slot at least 60 minutes old: used when the GIBS probe fails. */
export function gibsSlotFallback(now: number): string {
  return iso(Math.floor((now - HOUR_MS) / SLOT_MS) * SLOT_MS);
}

/** Newest whole UTC hour at least 70 minutes old: EUMETSAT's free terms ask for an hour; 10 minutes more is a margin. */
export function meteosatTime(now: number): string {
  return iso(Math.floor((now - HOUR_MS - METEOSAT_MARGIN_MS) / HOUR_MS) * HOUR_MS);
}

/** The tile's address for its satellite: GIBS WMTS for GOES and Himawari, EUMETView WMS (EPSG:3857 bounds) for Meteosat. */
export function satelliteTileUrl({z, row, col}: Tile, sat: SatId, times: {gibs: string; meteosat: string}): string {
  const {source, layer} = SATELLITES[sat];
  if (source === 'gibs') return `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${layer}/default/${times.gibs}/GoogleMapsCompatible_Level6/${z}/${row}/${col}.png`;
  const size = (2 * WORLD_M) / 2 ** z;
  const minx = -WORLD_M + col * size;
  const maxy = WORLD_M - row * size;
  return `https://view.eumetsat.int/geoserver/ows?service=WMS&request=GetMap&version=1.3.0&layers=${layer}&styles=&crs=EPSG:3857&bbox=${minx},${maxy - size},${minx + size},${maxy}&width=256&height=256&format=image/png&transparent=true&time=${times.meteosat}`;
}

function hhmm(isoTime: string): string {
  return isoTime.slice(11, 16);
}

/** Label beside the switch, e.g. `IR 03:30Z · Meteosat 02:00Z`. */
export function cloudsLabel(times: {gibs?: string; meteosat?: string}, meteosatInView: boolean): string {
  const parts: string[] = [];
  if (times.gibs) parts.push(`IR ${hhmm(times.gibs)}Z`);
  if (meteosatInView && times.meteosat) parts.push(`Meteosat ${hhmm(times.meteosat)}Z`);
  return parts.join(' · ');
}

/** The credit while the clouds are on; the EUMETSAT part (its year from the image time) only with Meteosat in view. */
export function cloudsCredit(meteosatTimeIso?: string): string {
  const nasa = 'Satellite: NASA GIBS (GOES, Himawari)';
  return meteosatTimeIso ? `${nasa} · Contains modified EUMETSAT Meteosat data ${meteosatTimeIso.slice(0, 4)}` : nasa;
}
