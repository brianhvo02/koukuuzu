import {describe, expect, it} from 'vitest';
import {autoChart, CHART_LABELS, parseChart} from './charts.ts';
import {detailAt} from './detail.ts';
import {effectiveShow} from './layers.ts';

describe('parseChart', () => {
  it('reads a known chart and anything else as Auto', () => {
    expect(parseChart('ifr-high')).toBe('ifr-high');
    expect(parseChart('vfr')).toBe('vfr');
    expect(parseChart('x')).toBe('auto');
    expect(parseChart(null)).toBe('auto');
    expect(parseChart(undefined)).toBe('auto');
  });
  it('names each chart', () => {
    expect(CHART_LABELS).toEqual({'auto': 'Auto', 'ifr-high': 'IFR high', 'ifr-low': 'IFR low', 'vfr': 'VFR'});
  });
});

describe('autoChart', () => {
  it('picks nothing without an altitude', () => {
    expect(autoChart(undefined, undefined, true)).toBeUndefined();
    expect(autoChart('ifr-high', undefined, true)).toBeUndefined();
  });
  it('is IFR high from 18,000 ft and stays so down to 17,000 ft', () => {
    expect(autoChart(undefined, 18000, false)).toBe('ifr-high');
    expect(autoChart('ifr-high', 17500, true)).toBe('ifr-high');
    expect(autoChart('ifr-high', 16900, true)).toBe('ifr-low');
    expect(autoChart(undefined, 17500, true)).toBe('ifr-low');
  });
  it('is IFR low with a plan below that, VFR without', () => {
    expect(autoChart(undefined, 5000, true)).toBe('ifr-low');
    expect(autoChart(undefined, 5000, false)).toBe('vfr');
    expect(autoChart('ifr-high', 5000, false)).toBe('vfr');
  });
});

describe('effectiveShow with a chart', () => {
  const near = detailAt(10);
  it('is today\'s map without a chart', () => {
    expect(effectiveShow(near, {}, 10, undefined)).toEqual(effectiveShow(near, {}, 10));
    expect(effectiveShow(near, {}, 10).airwayLevel).toBeUndefined();
  });
  it('IFR high: jet routes, class A, sectors and special use; no small airports, B/C/D, NDBs or obstacles', () => {
    const s = effectiveShow(near, {}, 10, 'ifr-high');
    expect(s).toMatchObject({airways: true, airwayLevel: 'high', vors: true, ndbs: false, allAirports: false, airspace: true, airspaceKinds: 'special-use', classA: true, sectors: true, obstacleAgl: Infinity, waypoints: true});
  });
  it('a forced On for airspace brings back every kind, even in IFR high', () => {
    expect(effectiveShow(near, {airspace: 'on'}, 10, 'ifr-high').airspaceKinds).toBeUndefined();
  });
  it('IFR low: victor airways and B/C/D; no class A or sectors', () => {
    const s = effectiveShow(near, {}, 10, 'ifr-low');
    expect(s).toMatchObject({airways: true, airwayLevel: 'low', ndbs: true, allAirports: true, airspace: true, classA: false, sectors: false, obstacleAgl: near.obstacleAgl});
  });
  it('VFR: no airways, waypoints or holds; airspace and obstacles stay', () => {
    const s = effectiveShow(near, {}, 10, 'vfr');
    expect(s).toMatchObject({airways: false, waypoints: false, holds: false, airspace: true, allAirports: true, obstacleAgl: near.obstacleAgl});
    expect(s.airwayLevel).toBeUndefined();
  });
  it('leaves zoom in charge of what the chart shows', () => {
    expect(effectiveShow(detailAt(0.5), {}, 0.5, 'ifr-low').airways).toBe(false);
  });
  it('lets an explicit On or Off win over the chart', () => {
    expect(effectiveShow(near, {airways: 'on'}, 10, 'vfr').airways).toBe(true);
    expect(effectiveShow(near, {classA: 'off'}, 10, 'ifr-high').classA).toBe(false);
    expect(effectiveShow(near, {obstacles: 'on'}, 10, 'ifr-high').obstacleAgl).not.toBe(Infinity);
  });
});
