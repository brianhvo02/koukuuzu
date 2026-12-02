// The viewer's enroute chart (Auto, IFR high, IFR low, VFR), remembered in this browser like the layers and background.

import {parseChart, type Chart} from '../map/charts.ts';

const CHART_KEY = 'koukuuzu.map.chart';

/** The remembered chart, or Auto when none is stored, it is unknown, or the store can't be read. */
export function loadChart(): Chart {
  try {
    return parseChart(localStorage.getItem(CHART_KEY));
  } catch {
    return 'auto';
  }
}

/** Remembers the chart; a failure is ignored, the choice still applies now. */
export function saveChart(chart: Chart): void {
  try {
    localStorage.setItem(CHART_KEY, chart);
  } catch {
    // Not remembered.
  }
}
