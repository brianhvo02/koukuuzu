import {describe, expect, it} from 'vitest';
import {j3nRecord} from '../../test/fixtures/build.ts';
import {decodeHold, holdRacetrack} from './hold.ts';

const D = 2 ** 23;
const NONE = 8388607;
/** A HoldPat record: fix key and table, flags (turn in the low bits), courses magnetic and true ×10, leg NM ×10, variation ×10, leg minutes ×10, altitudes, fix position. */
const hold = (o: {flags: number; magnetic: number; trueCourse: number; legNm?: number; legMinutes?: number; min?: number; max?: number; lat: number; lon: number}) =>
  j3nRecord(96, [
    [4, 'u32', 17],
    [16, 'u32', 49899],
    [20, 'u32', 4],
    [32, 'u8', o.flags],
    [36, 'u16', o.magnetic * 10],
    [38, 'u16', o.trueCourse * 10],
    [40, 'u16', (o.legNm ?? 0) * 10],
    [42, 'i16', -124],
    [44, 'u32', (o.legMinutes ?? 0) * 10],
    [48, 'u32', o.min ?? NONE],
    [52, 'u32', o.max ?? NONE],
    [56, 'i32', Math.round(o.lat * D)],
    [60, 'i32', Math.round(o.lon * D)],
  ]);

describe('holding patterns', () => {
  it('a record: the fix, the inbound course (magnetic and true), the turn, the leg as distance or time, and the altitudes', () => {
    expect(decodeHold(hold({flags: 0x41, magnetic: 45, trueCourse: 32.6, legMinutes: 1, min: 6001, max: 14000, lat: 40.63, lon: -74}))).toEqual({
      lat: expect.closeTo(40.63, 5),
      lon: expect.closeTo(-74, 5),
      inboundMagnetic: 45,
      inboundTrue: expect.closeTo(32.6, 5),
      turn: 'L',
      legNm: undefined,
      legMinutes: 1,
      minFt: 6001,
      maxFt: 14000,
    });
    expect(decodeHold(hold({flags: 0x52, magnetic: 136, trueCourse: 123.6, legNm: 10, lat: 40.9, lon: -74.1}))).toMatchObject({turn: 'R', legNm: 10, legMinutes: undefined, minFt: undefined, maxFt: undefined});
  });

  it('the racetrack, in nautical miles from the fix (y grows south): inbound to the fix, the turn on the hold side, outbound, and back', () => {
    // Inbound due north, 4 NM legs, right turns: the pattern lies east of the inbound course, south of the fix.
    const right = holdRacetrack(0, 'R', 4);
    expect(right.inbound.map((v) => v + 0)).toEqual([0, 4, 0, 0]);
    expect(right.outbound[0]).toBeCloseTo(2 * right.radius, 9);
    expect(right.outbound[2]).toBeCloseTo(2 * right.radius, 9);
    expect(right.outbound[3]).toBeCloseTo(4, 9);
    expect(right.turns[0]).toMatchObject({x: expect.closeTo(right.radius, 9), y: expect.closeTo(0, 9)});
    // Left turns put it west.
    expect(holdRacetrack(0, 'L', 4).outbound[0]).toBeCloseTo(-2 * right.radius, 9);
    // Inbound east (090°): the inbound leg comes from the west.
    const east = holdRacetrack(90, 'R', 4);
    expect(east.inbound[0]).toBeCloseTo(-4, 9);
    expect(east.inbound[1]).toBeCloseTo(0, 9);
    expect(east.outbound[1]).toBeCloseTo(2 * east.radius, 9);
  });
});
