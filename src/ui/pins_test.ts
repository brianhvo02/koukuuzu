import {describe, expect, it} from 'vitest';
import type {ChartGroup, ChartRecord} from '../catalog/catalog.ts';
import {airportDiagram, chartsPinnedFirst, isPinned, parsePins, pinsByAirport, planPins, procedureCharts, togglePin, withApproachPin, withAutoPins} from './pins.ts';

const chart = (icao: string, indexNo: string, procId: string, over: Partial<ChartRecord> = {}): ChartRecord => ({icao, fileName: `${icao}${indexNo.replace('-', '')}`, chartType: 'AP', indexNo, procId, dateEff: '', trimSize: '', georef: false, available: true, source: 'terminal', ...over});
const KSFO: ChartGroup[] = [
  {category: 'DEPARTURE', charts: [chart('KSFO', '10-3K', 'SNTNA 2 RNAV DEP'), chart('KSFO', '10-3J', 'SAN FRANCISCO 5 DEP')]},
  {category: 'AIRPORT', charts: [chart('KSFO', '10-8', 'CONSTRUCTION (TEMP)'), chart('KSFO', '10-9', 'AIRPORT, AIRPORT INFO'), chart('KSFO', '10-9A', 'AIRPORT INFO (CONTD)')]},
] as ChartGroup[];
const RJTT: ChartGroup[] = [
  {category: 'ARRIVAL', charts: [chart('RJTT', '10-2', 'AKSEL 2A RNAV ARR'), chart('RJTT', '10-2B', 'AKSEL 2B RNAV ARR', {available: false})]},
  {category: 'AIRPORT', charts: [chart('RJTT', '10-9', 'AIRPORT')]},
] as ChartGroup[];

describe('pins', () => {
  it('toggles a pin on and off', () => {
    const c = chart('KSFO', '10-9', 'AIRPORT');
    const on = togglePin([], c);
    expect(isPinned(on, c)).toBe(true);
    expect(togglePin(on, c)).toEqual([]);
  });

  it("the plan's pins are replaced by a new plan's, and go when it is cleared; the viewer's own stay", () => {
    const own = togglePin([], chart('KLAX', '10-9', 'AIRPORT'));
    const first = withAutoPins(own, [chart('KSFO', '10-9', 'AIRPORT')]);
    expect(first.map((p) => [p.icao, Boolean(p.auto)])).toEqual([['KLAX', false], ['KSFO', true]]);
    const second = withAutoPins(first, [chart('RJTT', '10-9', 'AIRPORT')]);
    expect(second.map((p) => p.icao)).toEqual(['KLAX', 'RJTT']);
    expect(withAutoPins(second, []).map((p) => p.icao)).toEqual(['KLAX']);
  });

  it("a chart the viewer already pinned isn't pinned again for the plan, and stays theirs", () => {
    const c = chart('KSFO', '10-9', 'AIRPORT');
    const pins = withAutoPins(togglePin([], c), [c]);
    expect(pins).toHaveLength(1);
    expect(pins[0]!.auto).toBeUndefined();
    expect(withAutoPins(pins, [])).toHaveLength(1);
  });

  it('reads stored pins, dropping anything malformed or repeated, and never throws', () => {
    const good = chart('KSFO', '10-9', 'AIRPORT');
    expect(parsePins(JSON.stringify([good, {icao: 'X'}, null, good, 'x']))).toEqual([good]);
    for (const junk of [null, '', 'not json', '{}', '42']) expect(parsePins(junk)).toEqual([]);
  });

  it('groups pins under their airports, in the order pinned', () => {
    const pins = [chart('KSFO', '10-9', 'A'), chart('RJTT', '10-9', 'B'), chart('KSFO', '10-3K', 'C')];
    expect(pinsByAirport(pins).map((g) => [g.icao, g.pins.map((p) => p.indexNo)])).toEqual([['KSFO', ['10-9', '10-3K']], ['RJTT', ['10-9']]]);
  });
});

describe('what a plan pins', () => {
  it("finds an airport's diagram: its 10-9, not whatever is listed first", () => {
    expect(airportDiagram(KSFO)?.indexNo).toBe('10-9');
    expect(airportDiagram([{category: 'AIRPORT', charts: [chart('KAAA', '10-8', 'X', {available: false}), chart('KAAA', '11-0', 'PARKING')]}] as ChartGroup[])?.indexNo).toBe('11-0');
    expect(airportDiagram([])).toBeUndefined();
  });

  it("finds a named procedure's chart by its title, and doesn't guess when the chart spells the name out", () => {
    expect(procedureCharts(KSFO, /departure/i, 'SNTNA2').map((c) => c.indexNo)).toEqual(['10-3K']);
    expect(procedureCharts(KSFO, /departure/i, 'SFO5')).toEqual([]);
    expect(procedureCharts(KSFO, /departure/i, undefined)).toEqual([]);
    // Too short a name would match half the list.
    expect(procedureCharts(KSFO, /departure/i, 'S')).toEqual([]);
  });

  it("finds a chart whose 5-letter fix the nav data cut to 4 letters to fit 6 characters (POLI1D is POLIX 1D)", () => {
    const arr = [{category: 'ARRIVAL', charts: [chart('RJTT', '10-2C', 'POLIX 1D RNAV ARR'), chart('RJTT', '10-2D', 'POLIX 1E RNAV ARR'), chart('RJTT', '10-2E', 'POLIX 11D RNAV ARR')]}] as ChartGroup[];
    expect(procedureCharts(arr, /arrival/i, 'POLI1D').map((c) => c.indexNo)).toEqual(['10-2C']);
    // A name that already matches a title as written isn't widened.
    expect(procedureCharts(RJTT, /arrival/i, 'AKSEL2A').map((c) => c.indexNo)).toEqual(['10-2']);
    // Only a full 6-character name can have been cut.
    expect(procedureCharts(arr, /arrival/i, 'POLI1')).toEqual([]);
  });

  it('pins, in flying order: origin diagram, SID chart, STAR chart (when in the folder), destination diagram', () => {
    expect(planPins({sid: {name: 'SNTNA2'}, star: {name: 'AKSEL2A'}}, KSFO, RJTT).map((c) => `${c.icao} ${c.indexNo}`)).toEqual(['KSFO 10-9', 'KSFO 10-3K', 'RJTT 10-2', 'RJTT 10-9']);
    expect(planPins({}, KSFO, RJTT).map((c) => `${c.icao} ${c.indexNo}`)).toEqual(['KSFO 10-9', 'RJTT 10-9']);
    expect(planPins({}, [], [])).toEqual([]);
  });
});

describe('pinned first', () => {
  const a = chart('KSFO', '1', 'A');
  const b = chart('KSFO', '2', 'B');
  const c = chart('KSFO', '3', 'C');
  const d = chart('KSFO', '4', 'D');

  it('puts pinned charts first in the order they were pinned, the rest in catalog order', () => {
    const pins = [{...c}, {...a}];
    expect(chartsPinnedFirst([a, b, c, d], pins).map((x) => x.indexNo)).toEqual(['3', '1', '2', '4']);
  });

  it('unpinning puts a chart back in its catalog place', () => {
    expect(chartsPinnedFirst([a, b, c, d], [{...c}]).map((x) => x.indexNo)).toEqual(['3', '1', '2', '4']);
    expect(chartsPinnedFirst([a, b, c, d], []).map((x) => x.indexNo)).toEqual(['1', '2', '3', '4']);
  });

  it('orders pinned, then recommended (in their order), then the rest', () => {
    expect(chartsPinnedFirst([a, b, c, d], [{...d}], [c, b]).map((x) => x.indexNo)).toEqual(['4', '3', '2', '1']);
  });

  it('a pinned recommended chart counts once, among the pinned', () => {
    expect(chartsPinnedFirst([a, b, c, d], [{...c}], [c, b]).map((x) => x.indexNo)).toEqual(['3', '2', '1', '4']);
  });
});

describe('the plan-approach pin', () => {
  const app1 = chart('KSFO', '11-1', 'ILS RWY 28R');
  const app2 = chart('KSFO', '11-2', 'RNAV RWY 28R');
  const diagram = chart('KSFO', '10-9', 'AIRPORT');

  it('pins an approach as an auto pin, and the next one replaces it', () => {
    const one = withApproachPin([], app1);
    expect(one.map((p) => [p.indexNo, Boolean(p.auto)])).toEqual([['11-1', true]]);
    const two = withApproachPin(one, app2);
    expect(two.map((p) => p.indexNo)).toEqual(['11-2']);
  });

  it("leaves the viewer's own pins and the plan's other auto pins", () => {
    const planned = withAutoPins(togglePin([], chart('KLAX', '10-9', 'AIRPORT')), [diagram]);
    const out = withApproachPin(withApproachPin(planned, app1), app2);
    expect(out.map((p) => p.indexNo)).toEqual(['10-9', '10-9', '11-2']);
    expect(out.map((p) => p.icao)).toEqual(['KLAX', 'KSFO', 'KSFO']);
  });

  it('changes nothing for a chart already pinned (by hand or by the plan)', () => {
    const own = togglePin([], app1);
    expect(withApproachPin(own, app1)).toEqual(own);
    const own2 = withApproachPin(own, app2);
    expect(own2.map((p) => p.indexNo)).toEqual(['11-1', '11-2']);
    const auto = withApproachPin([], app1);
    expect(withApproachPin(auto, app1)).toEqual(auto);
  });

  it('goes when the plan is replaced or cleared', () => {
    const pinned = withApproachPin([], app1);
    expect(withAutoPins(pinned, [])).toEqual([]);
    expect(withAutoPins(pinned, [diagram]).map((p) => p.indexNo)).toEqual(['10-9']);
  });
});
