import {describe, expect, it} from 'vitest';
import {j3nRecord} from '../../test/fixtures/build.ts';
import {decodeAirwaySegment, decodeNdb, decodeVor, decodeWaypoint, isLocalizerChannel, tacanChannel} from './navaid.ts';

const D = 2 ** 23;

describe('navaid decoders', () => {
  it('a VOR: ident, name, position and frequency (hundredths of MHz) (table 0)', () => {
    const r = j3nRecord(104, [
      [16, 'i32', Math.round(40.6125 * D)],
      [20, 'i32', Math.round(-73.8945 * D)],
      [24, 'ascii', 'CRI'],
      [72, 'u32', 1],
      [88, 'u32', 11230],
      [96, 'u32', 0x07],
    ]);
    expect(decodeVor(r, ['X', 'CANARSIE'])).toEqual({
      ident: 'CRI',
      name: 'CANARSIE',
      lat: expect.closeTo(40.6125, 6),
      lon: expect.closeTo(-73.8945, 6),
      mhz: 112.3,
      type: 'VOR/DME',
    });
  });

  it('the station type from the flags at 96: VOR 0x01, DME 0x02, TACAN 0x40, military TACAN 0x80', () => {
    const type = (flags: number) => decodeVor(j3nRecord(104, [[96, 'u32', flags]]), []).type;
    // KENNEDY 0x13, SPARTA 0x51, a VOR alone 0x05, EAST SALE 0x50, NELLIS 0x90, ARMIDALE 0x0a.
    expect([0x13, 0x51, 0x05, 0x50, 0x90, 0x0a].map(type)).toEqual(['VOR/DME', 'VORTAC', 'VOR', 'TACAN', 'TACAN', 'DME']);
    // The DME of an ILS has none of these bits (IJFK 0x04).
    expect(type(0x04)).toBeUndefined();
  });

  it('tacanChannel: the channel paired with a frequency, including the unpaired channels 1–16 and 60–69', () => {
    // KADENA 112.00, NELLIS 135.50, TYNDALL 133.70; Y channels on the 50 kHz steps.
    expect([112.0, 135.5, 133.7, 108.0, 108.05, 117.95, 134.4, 133.3, 134.2].map(tacanChannel)).toEqual(['57X', '12X', '64X', '17X', '17Y', '126Y', '1X', '60X', '69X']);
    expect([118.0, 134.3, 100].map(tacanChannel)).toEqual([undefined, undefined, undefined]);
  });

  it('an NDB: ident, name, position and frequency (tenths of kHz) (tables 1 and 2)', () => {
    const r = j3nRecord(104, [
      [24, 'ascii', 'BRS'],
      [68, 'u32', 3580],
      [80, 'u32', 0],
    ]);
    expect(decodeNdb(r, ['BISCARROSSE'])).toMatchObject({
      ident: 'BRS',
      name: 'BISCARROSSE',
      khz: 358,
    });
  });

  it('tells localizer channels (108–112 MHz, odd tenths) from VOR channels', () => {
    expect([109.5, 111.5, 110.9, 108.15, 111.95].map(isLocalizerChannel)).toEqual([true, true, true, true, true]);
    expect([108.2, 112.3, 115.9, 108.05, 113.65].map(isLocalizerChannel)).toEqual([false, false, false, false, false]);
  });

  it('a waypoint: ident and position (tables 3 and 4)', () => {
    expect(
      decodeWaypoint(
        j3nRecord(88, [
          [16, 'i32', 10 * D],
          [20, 'i32', -20 * D],
          [24, 'ascii', 'BUGUS'],
        ]),
      ),
    ).toEqual({ident: 'BUGUS', lat: 10, lon: -20});
  });

  it('an airway segment: airway ident and both ends (tables 9 and 10)', () => {
    const r = j3nRecord(184, [
      [16, 'ascii', 'J174'],
      [40, 'i32', 40 * D],
      [44, 'i32', -73 * D],
      [48, 'i32', 41 * D],
      [52, 'i32', -72 * D],
    ]);
    expect(decodeAirwaySegment(r)).toEqual({
      ident: 'J174',
      from: {lat: 40, lon: -73},
      to: {lat: 41, lon: -72},
    });
  });
});
