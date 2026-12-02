import {describe, expect, it} from 'vitest';
import type {ChartRecord} from '../catalog/catalog.ts';
import {approachNameParts, recommendedApproaches} from './recommended-approaches.ts';

const chart = (procId: string): ChartRecord => ({icao: 'KXYZ', fileName: procId.replace(/\W+/g, '_').toUpperCase(), chartType: '01', indexNo: '11-1', procId, dateEff: '', trimSize: '', georef: false, available: true, source: 'terminal'});

const ils28r = chart('ILS RWY 28R');
const ils28l = chart('ILS OR LOC RWY 28L');
const loc28r = chart('LOC RWY 28R');
const rnav28rY = chart('RNAV (GPS) Y RWY 28R');
const rnav28rZ = chart('RNAV (GPS) Z RWY 28R');
const vor28r = chart('VOR RWY 28R');
const vorDme10 = chart('VOR/DME RWY 10');
const rnav10 = chart('RNAV (RNP) RWY 10');
const all = [ils28l, ils28r, loc28r, rnav28rY, rnav28rZ, vor28r, vorDme10, rnav10];

describe('approachNameParts', () => {
  it('reads the CIFP name: type letter, runway, variant', () => {
    expect(approachNameParts('I28L')).toEqual({type: 'I', runway: '28L', variant: undefined});
    expect(approachNameParts('R28RY')).toEqual({type: 'R', runway: '28R', variant: 'Y'});
    expect(approachNameParts('L10')).toEqual({type: 'L', runway: '10', variant: undefined});
    expect(approachNameParts('I28-Z')).toEqual({type: 'I', runway: '28', variant: 'Z'});
    expect(approachNameParts('nonsense')).toBeNull();
  });
});

describe('recommendedApproaches', () => {
  it("puts the plan's own approach first, then the others to the arrival runway", () => {
    const out = recommendedApproaches(all, {approach: {name: 'I28R'}, star: {name: 'X1', runway: '28R'}});
    expect(out).toEqual([ils28r, loc28r, rnav28rY, rnav28rZ, vor28r]);
  });

  it('matches by type: L is a LOC, V a VOR (not VOR/DME), D a VOR/DME, R a RNAV', () => {
    expect(recommendedApproaches(all, {approach: {name: 'L28R'}, star: {name: 'X1', runway: '10'}})[0]).toEqual(loc28r);
    expect(recommendedApproaches(all, {approach: {name: 'V28R'}})[0]).toEqual(vor28r);
    expect(recommendedApproaches(all, {approach: {name: 'D10'}})[0]).toEqual(vorDme10);
    expect(recommendedApproaches(all, {approach: {name: 'H10'}})[0]).toEqual(rnav10);
  });

  it('matches the variant letter when the chart title carries one', () => {
    expect(recommendedApproaches(all, {approach: {name: 'R28RZ'}})[0]).toBe(rnav28rZ);
    expect(recommendedApproaches(all, {approach: {name: 'R28RY'}})[0]).toBe(rnav28rY);
  });

  it("uses the STAR's runway over the approach's, then the approach's runway when there is no STAR", () => {
    expect(recommendedApproaches(all, {approach: {name: 'I28R'}, star: {name: 'X1', runway: '10'}})).toEqual([ils28r, vorDme10, rnav10]);
    expect(recommendedApproaches(all, {approach: {name: 'I28R'}})).toEqual([ils28r, loc28r, rnav28rY, rnav28rZ, vor28r]);
    expect(recommendedApproaches(all, {arrivalRunway: '10'})).toEqual([vorDme10, rnav10]);
  });

  it('stars no approach for a plan approach with no matching chart; the runway ones still star', () => {
    expect(recommendedApproaches(all, {approach: {name: 'N28R'}, star: {name: 'X1', runway: '10'}})).toEqual([vorDme10, rnav10]);
  });

  it('recommends nothing for a plan with neither approach nor runway', () => {
    expect(recommendedApproaches(all, {})).toEqual([]);
  });
});
