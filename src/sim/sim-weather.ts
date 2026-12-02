// The simulator's own weather where the aircraft is, from X-Plane's web API. It is what will actually be
// flown in (including custom weather the sim was given), but only at the aircraft: X-Plane exposes no
// per-airport report and no forecast, so this complements a METAR rather than replacing one.

export interface SimWeather {
  /**
   * The surface wind (degrees true, the direction it comes from), when the sim gives one: its lowest
   * wind layer under the aircraft, at any height; failing that, the wind at the aircraft itself, but
   * only near the ground (higher up that is the wind aloft). Absent when neither applies.
   */
  wind?: {dirDeg: number; kt: number};
  /** The aircraft's height above the ground, ft. */
  aglFt: number;
  visibilitySm?: number;
  /** Surface temperature: the lowest layer's, or the air at the aircraft when it is near the ground. */
  tempC?: number;
  dewC?: number;
  qnhHpa?: number;
  /** Cloud layers with any cover, lowest first. Bases are ft above sea level. */
  clouds: {cover: 'FEW' | 'SCT' | 'BKN' | 'OVC'; baseFtMsl: number}[];
}

/** The datarefs read, by the name used for them here. All are looked up best-effort. */
export const SIM_WX_DATAREFS = {
  windDir: 'sim/weather/aircraft/wind_now_direction_degt',
  windMs: 'sim/weather/aircraft/wind_now_speed_msc',
  // The wind and temperature by altitude layer under the aircraft; the first layer is the surface.
  layerWindDir: 'sim/weather/aircraft/wind_direction_degt',
  layerWindKt: 'sim/weather/aircraft/wind_speed_kts',
  layerTemp: 'sim/weather/aircraft/temperatures_aloft_deg_c',
  agl: 'sim/flightmodel/position/y_agl',
  visibility: 'sim/weather/aircraft/visibility_reported_sm',
  temp: 'sim/weather/aircraft/temperature_ambient_deg_c',
  dew: 'sim/weather/aircraft/dewpoint_deg_c',
  qnh: 'sim/weather/aircraft/qnh_pas',
  cloudCover: 'sim/weather/aircraft/cloud_coverage_percent',
  cloudBase: 'sim/weather/aircraft/cloud_base_msl_m',
} as const;

export type SimWxIds = Partial<Record<keyof typeof SIM_WX_DATAREFS, number>>;

const MS_TO_KT = 3600 / 1852;
const M_TO_FT = 1 / 0.3048;

const scalar = (v: unknown): number | undefined => {
  // The dewpoint comes as one value per altitude layer; the first is the surface.
  const x = Array.isArray(v) ? v[0] : v;
  return typeof x === 'number' && Number.isFinite(x) ? x : undefined;
};
const list = (v: unknown): number[] => (Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number' && Number.isFinite(x)) : []);

/** A layer's cover as a METAR would name it, or undefined for no cloud. Takes a fraction (0–1) or a percentage. */
export function coverName(coverage: number): 'FEW' | 'SCT' | 'BKN' | 'OVC' | undefined {
  const f = coverage > 1 ? coverage / 100 : coverage;
  if (f < 0.06) return undefined;
  if (f < 0.32) return 'FEW';
  if (f < 0.57) return 'SCT';
  if (f < 0.9) return 'BKN';
  return 'OVC';
}

/** The merged dataref values (keyed by id, as the web API sends them) as a SimWeather; null until the aircraft's height is known. */
export function parseSimWeather(data: Record<string, unknown>, ids: SimWxIds): SimWeather | null {
  const at = (key: keyof SimWxIds): unknown => (ids[key] === undefined ? undefined : data[String(ids[key])]);
  const agl = scalar(at('agl'));
  if (agl === undefined) return null;
  const out: SimWeather = {aglFt: Math.max(0, agl) * M_TO_FT, clouds: []};
  const low = out.aglFt <= SIM_WX_SURFACE_AGL_FT;
  // The surface layer, when the sim fills it in (it reads −1 kt when it doesn't, as with fixed weather).
  const layerKt = list(at('layerWindKt'))[0];
  const layerDir = list(at('layerWindDir'))[0];
  const nowDir = scalar(at('windDir'));
  const nowMs = scalar(at('windMs'));
  if (layerKt !== undefined && layerKt >= 0 && layerDir !== undefined) out.wind = {dirDeg: ((layerDir % 360) + 360) % 360, kt: layerKt};
  else if (low && nowDir !== undefined && nowMs !== undefined) out.wind = {dirDeg: ((nowDir % 360) + 360) % 360, kt: Math.max(0, nowMs) * MS_TO_KT};
  const vis = scalar(at('visibility'));
  if (vis !== undefined) out.visibilitySm = vis;
  const layerTemp = list(at('layerTemp'))[0];
  const temp = layerTemp ?? (low ? scalar(at('temp')) : undefined);
  if (temp !== undefined) out.tempC = temp;
  const dew = scalar(at('dew'));
  if (dew !== undefined) out.dewC = dew;
  const qnh = scalar(at('qnh'));
  if (qnh !== undefined && qnh > 0) out.qnhHpa = qnh / 100;
  const cover = list(at('cloudCover'));
  const base = list(at('cloudBase'));
  for (let i = 0; i < Math.min(cover.length, base.length); i++) {
    const name = coverName(cover[i]!);
    if (name) out.clouds.push({cover: name, baseFtMsl: Math.round(base[i]! * M_TO_FT)});
  }
  out.clouds.sort((a, b) => a.baseFtMsl - b.baseFtMsl);
  return out;
}

/** Within this distance of an airport, the sim's weather under the aircraft is shown as that airport's. */
export const SIM_WX_NEAR_NM = 10;
/** Without a surface wind layer, the wind at the aircraft stands in for the surface wind only below this height. */
export const SIM_WX_SURFACE_AGL_FT = 1000;
