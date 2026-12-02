import {describe, expect, it} from 'vitest';
import type {PlacedStation} from '../online/vatspy.ts';
import {controlLabels, onlineLabel} from './online-control.tsx';
import {trafficCardContent} from './traffic-card.tsx';

describe('onlineLabel', () => {
  const at = Date.UTC(2026, 10, 20, 14, 5);
  it('counts what is shown while the picture is fresh', () => {
    expect(onlineLabel({status: 'ready', asOf: at}, 312, 'aircraft')).toBe('312 aircraft in view');
    expect(onlineLabel({status: 'ready', asOf: at}, 14, 'controllers')).toBe('14 controllers online');
    expect(onlineLabel({status: 'ready', asOf: at}, 1, 'controllers')).toBe('1 controller online');
  });

  it('says when the picture is old, coming, gone or off', () => {
    expect(onlineLabel({status: 'stale', asOf: at}, 312, 'aircraft')).toBe('as of 14:05Z');
    expect(onlineLabel({status: 'loading'}, 0, 'aircraft')).toBe('Loading VATSIM…');
    expect(onlineLabel({status: 'unavailable'}, 0, 'aircraft')).toBe('VATSIM unavailable');
    expect(onlineLabel({status: 'off'}, 0, 'aircraft')).toBe('');
  });
});

describe('controlLabels', () => {
  const st = (callsign: string, kind: PlacedStation['kind']): PlacedStation => ({callsign, kind, frequency: '118.000'});
  const o = (status: 'loading' | 'ready' | 'stale' | 'unavailable', mapData: 'loading' | 'ready' | 'unavailable', stations: PlacedStation[] = []) => ({status, asOf: Date.UTC(2026, 10, 20, 14, 5), stations, traffic: {on: true}, atc: {on: true, mapData}});
  it('counts the controllers once the sector data is in', () => {
    expect(controlLabels(o('ready', 'ready', [st('TST_TWR', 'twr'), st('TST_ATIS', 'atis'), st('TST_CTR', 'ctr')]), 3)).toEqual(['3 aircraft in view', '2 controllers online']);
  });
  it('does not claim 0 controllers while the sector data loads or after it failed', () => {
    expect(controlLabels(o('ready', 'loading'), 3)).toEqual(['3 aircraft in view', 'Loading sector data…']);
    expect(controlLabels(o('ready', 'unavailable'), 3)).toEqual(['3 aircraft in view', 'Sector data unavailable']);
    expect(controlLabels(o('stale', 'unavailable'), 3)).toEqual(['as of 14:05Z', 'Sector data unavailable']);
    expect(controlLabels(o('loading', 'loading'), 0)).toEqual(['Loading VATSIM…']);
  });
  it('says nothing of sector data with ATC off', () => {
    expect(controlLabels({...o('ready', 'unavailable'), atc: {on: false, mapData: 'unavailable'}}, 3)).toEqual(['3 aircraft in view']);
  });
});

describe('trafficCardContent', () => {
  const a = {callsign: 'TST12', lat: 40, lon: -73, altitudeFt: 35_020, groundspeedKt: 451.4, headingDeg: 90, squawk: '4521', plan: {type: 'B738', from: 'KAAA', to: 'KBBB', alternate: 'KCCC', level: '35000', rules: 'IFR' as const, route: 'DCT ABCDE J1 FGHIJ'}};

  it('gives the callsign, type, from and to with the alternate, the figures and the filed route', () => {
    expect(trafficCardContent(a)).toEqual({
      title: 'TST12',
      type: 'B738',
      route: 'KAAA → KBBB',
      alternate: 'KCCC',
      rows: [
        ['Altitude', 'FL350'],
        ['Groundspeed', '451 kt'],
        ['Squawk', '4521'],
        ['Filed', 'FL350 IFR'],
      ],
      filedRoute: 'DCT ABCDE J1 FGHIJ',
    });
  });

  it('writes feet below the transition, keeps a filed level it cannot read as given, and leaves out what is not known', () => {
    const low = trafficCardContent({callsign: 'TST3', lat: 0, lon: 0, altitudeFt: 4480, groundspeedKt: 120, headingDeg: 0, plan: {level: 'VFR', rules: 'VFR'}}, 5000);
    expect(low).toEqual({title: 'TST3', rows: [['Altitude', '4,500 ft'], ['Groundspeed', '120 kt'], ['Filed', 'VFR']]});
    expect(trafficCardContent({callsign: 'TST4', lat: 0, lon: 0, altitudeFt: 0, groundspeedKt: 0, headingDeg: 0}).rows).toEqual([['Altitude', '0 ft'], ['Groundspeed', '0 kt']]);
  });
});
