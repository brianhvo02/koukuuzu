// Holding patterns (HoldPat.J3N, table 17, 96-byte records), keyed by latitude.
//
//   u32 number, u32 table, -1, 0, u32 fix key, u32 fix table (0 VHF navaid, 1–2 NDB, 3–4
//   waypoint), -1, -1, u8 flags (the low two bits the turn: 1 left, 2 right), 3 bytes,
//   u16 inbound course magnetic ×10, u16 inbound course true ×10, u16 leg NM ×10,
//   i16 magnetic variation ×10 (west negative), u32 leg minutes ×10, u32 minimum and
//   maximum altitude (feet; 8388607 none), i32 latitude and longitude of the fix (2⁻²³ degree) …

import {DEGREE} from './j3n.ts';

export interface Hold {
  lat: number;
  lon: number;
  inboundMagnetic: number;
  inboundTrue: number;
  turn: 'L' | 'R';
  /** The leg, by distance or by time; neither when the record gives neither. */
  legNm?: number;
  legMinutes?: number;
  minFt?: number;
  maxFt?: number;
}

const NONE = 8388607;

export function decodeHold(record: Uint8Array): Hold {
  const v = new DataView(record.buffer, record.byteOffset, record.byteLength);
  const legNm = v.getUint16(40, true) / 10;
  const legMinutes = v.getUint32(44, true) / 10;
  const altitude = (at: number) => {
    const ft = v.getUint32(at, true);
    return ft === NONE || ft === 0 ? undefined : ft;
  };
  return {
    lat: v.getInt32(56, true) / DEGREE,
    lon: v.getInt32(60, true) / DEGREE,
    inboundMagnetic: v.getUint16(36, true) / 10,
    inboundTrue: v.getUint16(38, true) / 10,
    turn: (record[32]! & 3) === 1 ? 'L' : 'R',
    legNm: legNm > 0 ? legNm : undefined,
    legMinutes: legMinutes > 0 ? legMinutes : undefined,
    minFt: altitude(48),
    maxFt: altitude(52),
  };
}

/** A leg given in minutes is drawn as flown at 210 knots; one with neither, as a minute. */
export const legLength = (h: Pick<Hold, 'legNm' | 'legMinutes'>) => h.legNm ?? (h.legMinutes ?? 1) * 3.5;

/** Two holds with the same key draw the same pattern: a fix often has one for several uses, at different altitudes. */
export const holdKey = (h: Hold): string => `${h.lat.toFixed(5)},${h.lon.toFixed(5)},${h.inboundTrue},${h.turn},${legLength(h)}`;

interface Racetrack {
  /** x0, y0, x1, y1 in NM from the fix, y south: inbound ends at the fix. */
  inbound: [number, number, number, number];
  outbound: [number, number, number, number];
  /** The turn at the fix, then the one at the far end: centre and start and end angles (canvas radians). */
  turns: {x: number; y: number; start: number; end: number}[];
  radius: number;
  /** Left turns go anticlockwise on screen. */
  anticlockwise: boolean;
}

/** The racetrack for an inbound true course, turn and leg length, the turns a third of the leg across. */
export function holdRacetrack(inboundTrue: number, turn: 'L' | 'R', legNm: number): Racetrack {
  const t = (inboundTrue * Math.PI) / 180;
  const [dx, dy] = [Math.sin(t), -Math.cos(t)];
  const side = turn === 'R' ? 1 : -1;
  const [nx, ny] = [side * -dy, side * dx];
  const r = legNm * 0.3;
  const angle = (x: number, y: number) => Math.atan2(y, x);
  return {
    inbound: [-legNm * dx, -legNm * dy, 0, 0],
    outbound: [2 * r * nx, 2 * r * ny, 2 * r * nx - legNm * dx, 2 * r * ny - legNm * dy],
    turns: [
      {x: r * nx, y: r * ny, start: angle(-nx, -ny), end: angle(nx, ny)},
      {x: r * nx - legNm * dx, y: r * ny - legNm * dy, start: angle(nx, ny), end: angle(-nx, -ny)},
    ],
    radius: r,
    anticlockwise: turn === 'L',
  };
}
