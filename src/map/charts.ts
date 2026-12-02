// Enroute chart presets: IFR high, IFR low and VFR, as pilots use separate charts for each. A chart sets each map
// layer's Auto (zoom still decides when there is room); the viewer's own On or Off under Layers still wins. Auto
// follows the aircraft when the sim reports an altitude, and is today's map otherwise.

import type {LayerKey} from './layers.ts';

export type Chart = 'auto' | 'ifr-high' | 'ifr-low' | 'vfr';
export type ResolvedChart = Exclude<Chart, 'auto'>;

export const CHART_LABELS: Record<Chart, string> = {'auto': 'Auto', 'ifr-high': 'IFR high', 'ifr-low': 'IFR low', 'vfr': 'VFR'};

const CHARTS: readonly Chart[] = ['auto', 'ifr-high', 'ifr-low', 'vfr'];

/** A stored value as a chart; anything unknown is Auto. */
export function parseChart(stored: string | null | undefined): Chart {
  return CHARTS.includes(stored as Chart) ? (stored as Chart) : 'auto';
}

/** Where Auto goes up to IFR high, and the lower edge it must fall below to come back down (no flicker at a level-off). */
export const HIGH_FROM_FT = 18000;
export const HIGH_UNTIL_FT = 17000;

/** Auto's chart: none without an altitude; IFR high from 18,000 ft (kept down to 17,000 ft); below, IFR low with a plan, else VFR. */
export function autoChart(prev: ResolvedChart | undefined, altitudeFt: number | undefined, planLoaded: boolean): ResolvedChart | undefined {
  if (altitudeFt === undefined) return undefined;
  if (altitudeFt >= HIGH_FROM_FT || (prev === 'ifr-high' && altitudeFt >= HIGH_UNTIL_FT)) return 'ifr-high';
  return planLoaded ? 'ifr-low' : 'vfr';
}

/** 'zoom': detailAt decides, as without a chart; 'off': hidden; 'on': shown (for layers that are off by default). */
export type ChartLayer = 'on' | 'off' | 'zoom';

type ChartTable = {layers: Partial<Record<LayerKey, ChartLayer>>; airwayLevel?: 'high' | 'low'; /** The airspace layer keeps only restricted, prohibited and other special-use areas (they reach the flight levels). */ airspaceKinds?: 'special-use'};

const TABLE: Record<ResolvedChart, ChartTable> = {
  'ifr-high': {layers: {ndbs: 'off', airports: 'off', classA: 'on', sectors: 'on', obstacles: 'off'}, airwayLevel: 'high', airspaceKinds: 'special-use'},
  'ifr-low': {layers: {classA: 'off', sectors: 'off'}, airwayLevel: 'low'},
  'vfr': {layers: {airways: 'off', waypoints: 'off', holds: 'off', classA: 'off', sectors: 'off'}},
};

/** The chart's default for each layer it changes, and the airways it keeps. Layers it doesn't name stay as today. */
export function chartDefaults(chart: ResolvedChart): ChartTable {
  return TABLE[chart];
}
