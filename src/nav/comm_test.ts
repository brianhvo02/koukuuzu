import {describe, expect, it} from 'vitest';
import {j3nRecord} from '../../test/fixtures/build.ts';
import {decodeComm, decodeIls, frequencyGroups, SERVICES} from './comm.ts';

describe('decodeComm', () => {
  it('reads the airport, the ARINC 424 service and the frequency in kHz', () => {
    const r = j3nRecord(80, [[16, 'u32', 9058], [20, 'u32', 5], [24, 'u32', 1], [32, 'ascii', 'KJFK'], [38, 'u16', 39], [44, 'u32', 119100]]);
    expect(decodeComm(r, ['NEW YORK', 'KENNEDY'])).toEqual({airportKey: 9058, airportTable: 5, airport: 'KJFK', service: 'Tower', callsign: 'KENNEDY', mhz: 119.1});
    // No callsign (-1), as for ATIS.
    expect(decodeComm(j3nRecord(80, [[24, 'i32', -1], [38, 'u16', 7], [44, 'u32', 128725]]), ['X']).callsign).toBe('');
  });

  it('services are the ARINC 424 communication types numbered alphabetically from 1, without CTL', () => {
    expect([SERVICES[4], SERVICES[7], SERVICES[11], SERVICES[15], SERVICES[21], SERVICES[34], SERVICES[39], SERVICES[41]]).toEqual(['Approach', 'ATIS', 'Clearance', 'Departure', 'Ground', 'Terminal control', 'Tower', 'Unicom']);
  });

  it('an unknown code reads as its number', () => {
    expect(decodeComm(j3nRecord(80, [[24, 'i32', -1], [38, 'u16', 77], [44, 'u32', 122800]]), []).service).toBe('Service 77');
  });
});

describe('frequencyGroups', () => {
  const comm = (service: string, mhz: number, callsign = '') => ({airportKey: 1, airportTable: 5, airport: 'X', service, callsign, mhz});

  it('groups by service and callsign in the order a pilot uses them, each frequency once and in order', () => {
    const groups = frequencyGroups([comm('Approach', 132.4, 'NEW YORK'), comm('Tower', 123.9, 'KENNEDY'), comm('ATIS', 128.725), comm('Tower', 119.1, 'KENNEDY'), comm('Ramp', 128.925, 'KENNEDY'), comm('Tower', 119.1, 'KENNEDY'), comm('Clearance', 135.05, 'KENNEDY'), comm('Ground', 121.9, 'KENNEDY')]);
    expect(groups).toEqual([
      {service: 'ATIS', callsign: '', mhz: [128.725]}, {service: 'Clearance', callsign: 'KENNEDY', mhz: [135.05]}, {service: 'Ground', callsign: 'KENNEDY', mhz: [121.9]},
      {service: 'Tower', callsign: 'KENNEDY', mhz: [119.1, 123.9]}, {service: 'Approach', callsign: 'NEW YORK', mhz: [132.4]}, {service: 'Ramp', callsign: 'KENNEDY', mhz: [128.925]},
    ]);
  });

  it('the same service under two callsigns makes two groups', () => {
    expect(frequencyGroups([comm('Approach', 119.275, 'AQUITAINE'), comm('Approach', 120.5, 'BORDEAUX')]).map((g) => g.callsign)).toEqual(['AQUITAINE', 'BORDEAUX']);
  });
});

describe('decodeIls', () => {
  it('reads ident, runway, frequency (10 kHz), courses (tenths), glideslope (hundredths) and crossing height', () => {
    const r = j3nRecord(112, [[24, 'ascii', 'IHIQ'], [56, 'u32', 9058], [60, 'u32', 5], [64, 'u32', 21446], [68, 'u32', 6], [72, 'u32', 11090], [84, 'u16', 440], [86, 'u16', 310], [96, 'u16', 300], [98, 'u16', 57]]);
    expect(decodeIls(r)).toEqual({ident: 'IHIQ', airportKey: 9058, airportTable: 5, runwayKey: 21446, mhz: 110.9, magneticCourse: 44, trueCourse: 31, glideslope: 3, thresholdCrossingFt: 57});
  });
});
