import {describe, expect, it} from 'vitest';
import type {ChartGroup, ChartRecord} from '../catalog/catalog.ts';
import {approachCharts, procServesRunway} from './approaches.ts';

function chart(procId: string, chartType = 'APP'): ChartRecord {
  return {icao: 'KSFO', fileName: procId.replace(/\W+/g, '_').toUpperCase(), chartType, indexNo: '', procId, dateEff: '', trimSize: '', georef: false, available: true, source: 'terminal'};
}

const ils28r = chart('ILS RWY 28R');
const rnav10 = chart('RNAV (GPS) RWY 10');
const vor28r = chart('VOR RWY 28R');
const groups: ChartGroup[] = [
  {category: 'AIRPORT', charts: [chart('AIRPORT DIAGRAM', 'APT')]},
  {category: 'APPROACH', charts: [ils28r, rnav10, vor28r]},
  {category: 'STAR', charts: [chart('SADDE6')]},
  {category: 'Other', charts: [chart('MISC')]},
];

describe('approachCharts', () => {
  it('returns only the approach charts in order', () => {
    expect(approachCharts(groups)).toEqual([ils28r, rnav10, vor28r]);
  });

  it('matches the category case-insensitively', () => {
    expect(approachCharts([{category: 'Approach', charts: [ils28r]}, {category: 'approach', charts: [rnav10]}])).toEqual([ils28r, rnav10]);
  });

  it('moves runway-matched charts first, stably', () => {
    expect(approachCharts(groups, '28R')).toEqual([ils28r, vor28r, rnav10]);
  });

  it('returns [] with no approach group, no groups, or no approaches for a runway', () => {
    expect(approachCharts([groups[0], groups[2]])).toEqual([]);
    expect(approachCharts([])).toEqual([]);
    expect(approachCharts([groups[0]], '28R')).toEqual([]);
  });
});

describe('procServesRunway', () => {
  it('matches the full designator token', () => {
    expect(procServesRunway('ILS RWY 28R', '28R')).toBe(true);
    expect(procServesRunway('RNAV (GPS) RWY 28R', '28R')).toBe(true);
    expect(procServesRunway('28R', '28R')).toBe(true);
    expect(procServesRunway('RNAV (GPS) RWY 10', '28R')).toBe(false);
    expect(procServesRunway('ILS RWY 28', '28R')).toBe(false);
    expect(procServesRunway('ILS RWY 28R', '28')).toBe(false);
    expect(procServesRunway('ILS RWY 28L', '28R')).toBe(false);
  });

  it('handles RW-prefixed procs and runways, case-insensitively', () => {
    expect(procServesRunway('RW28R DEP', '28R')).toBe(true);
    expect(procServesRunway('ils rwy 28r', '28R')).toBe(true);
    expect(procServesRunway('ILS RWY 28R', 'RW28R')).toBe(true);
    expect(procServesRunway('ILS RWY 28R', 'RWY 28R')).toBe(true);
    expect(procServesRunway('ILS RWY 28R', 'rwy28r')).toBe(true);
  });
});
