// Per-layer Auto/On/Off map filter: turns detailAt's zoom-driven choices plus the user's
// overrides into what the map actually reads and draws.

import {chartDefaults, type ChartLayer, type ResolvedChart} from './charts.ts';
import type {detailAt} from './detail.ts';

export type LayerKey =
  | 'airports' | 'runways' | 'approaches' | 'vors' | 'ndbs' | 'waypoints' | 'airways'
  | 'airspace' | 'classA' | 'firs' | 'sectors' | 'obstacles' | 'holds' | 'msa' | 'mora';
/** Layers whose Auto means off: they show only when the viewer turns them On. */
export const DEFAULT_OFF: ReadonlySet<LayerKey> = new Set<LayerKey>(['classA', 'sectors', 'msa']);
export type LayerState = 'auto' | 'on' | 'off';
export type LayerOverrides = Partial<Record<LayerKey, LayerState>>;

/**
 * Minimum zoom (CSS px per NM) at which forcing a heavy layer On has any effect; below it the
 * layer is thousands of features. Each sits well under that layer's Auto threshold in detailAt
 * (airports 1.5, airways 1.5, waypoints 8, obstacles 1,000 ft band at 2): conservative, tune later.
 */
export const FLOORS: Partial<Record<LayerKey, number>> = {
  airports: 0.75,
  approaches: 1.5,
  airways: 0.75,
  waypoints: 4,
  obstacles: 1,
};

/** True when the layer has a floor and the zoom is below it (the UI hints "zoom in to see it"). */
export function floorSuppressed(key: LayerKey, pxPerNm: number): boolean {
  const floor = FLOORS[key];
  return floor !== undefined && pxPerNm < floor;
}

const BANDS = [Infinity, 1000, 400, 200, 100];

function pick(
    key: LayerKey, auto: boolean, overrides: LayerOverrides, pxPerNm: number, chart?: ChartLayer): boolean {
  const state = overrides[key] ?? 'auto';
  if (state === 'off') return false;
  if (state === 'on' && !floorSuppressed(key, pxPerNm)) return true;
  // Auto: the chart's default, if it has one for this layer, else zoom's.
  if (state === 'auto' && chart === 'off') return false;
  if (state === 'auto' && chart === 'on') return !floorSuppressed(key, pxPerNm);
  return auto;
}

function obstacleBand(
    auto: number, overrides: LayerOverrides, pxPerNm: number, chart?: ChartLayer): number {
  const state = overrides.obstacles ?? 'auto';
  if (state === 'off' || (state === 'auto' && chart === 'off')) return Infinity;
  if (state === 'on' && !floorSuppressed('obstacles', pxPerNm)) {
    const i = BANDS.indexOf(auto);
    return BANDS[Math.min(BANDS.length - 1, (i < 0 ? 0 : i) + 1)];
  }
  return auto;
}

/** What the worker reads and the painter draws: detailAt's layers plus the independently gated FIRs. */
export type EffectiveShow = ReturnType<typeof detailAt> & {firs: boolean; classA: boolean; sectors: boolean; msa: boolean; /** The enroute chart's airways (X-Plane's high or low); absent: all. */ airwayLevel?: 'high' | 'low'; /** The airspace layer's kinds under the chart: special use only (IFR high); absent: all. */ airspaceKinds?: 'special-use'};

export function effectiveShow(
    auto: ReturnType<typeof detailAt>, overrides: LayerOverrides,
    pxPerNm: number, chart?: ResolvedChart): EffectiveShow {
  const defaults = chart ? chartDefaults(chart) : undefined;
  const c = (key: LayerKey): ChartLayer | undefined => defaults?.layers[key];
  const show: EffectiveShow = {
    allAirports: pick('airports', auto.allAirports, overrides, pxPerNm, c('airports')),
    runways: pick('runways', auto.runways, overrides, pxPerNm, c('runways')),
    approaches: pick('approaches', auto.approaches, overrides, pxPerNm, c('approaches')),
    vors: pick('vors', auto.vors, overrides, pxPerNm, c('vors')),
    ndbs: pick('ndbs', auto.ndbs, overrides, pxPerNm, c('ndbs')),
    airways: pick('airways', auto.airways, overrides, pxPerNm, c('airways')),
    airspace: pick('airspace', auto.airspace, overrides, pxPerNm, c('airspace')),
    waypoints: pick('waypoints', auto.waypoints, overrides, pxPerNm, c('waypoints')),
    holds: pick('holds', auto.holds, overrides, pxPerNm, c('holds')),
    obstacleAgl: obstacleBand(auto.obstacleAgl, overrides, pxPerNm, c('obstacles')),
    firs: pick('firs', true, overrides, pxPerNm, c('firs')),
    classA: pick('classA', false, overrides, pxPerNm, c('classA')),
    sectors: pick('sectors', false, overrides, pxPerNm, c('sectors')),
    msa: pick('msa', false, overrides, pxPerNm, c('msa')),
  };
  if (defaults?.airwayLevel) show.airwayLevel = defaults.airwayLevel;
  // A forced On for airspace means every kind, as without a chart.
  if (defaults?.airspaceKinds && (overrides.airspace ?? 'auto') === 'auto') show.airspaceKinds = defaults.airspaceKinds;
  return show;
}
