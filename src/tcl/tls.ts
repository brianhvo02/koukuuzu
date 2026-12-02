// Line-style file (jeppesen.tls).
//
//   magic "ZO", u8 version, u8 count, then count × (u32 id, u32 offset of the style record),
//   the records, and a 4-byte checksum. A record starts with 16 bytes: an 8-byte name,
//   a zero, the kind, the unit mode, a zero, and a u32 "lead" length.

import {latin1, Reader, TclFormatError} from './reader.ts';

interface DashSegment {
  on: number;
  off: number;
  /** Thickness of the dash. */
  width: number;
}

/** A symbol style: a picture from the symbol file (lssdef.tcl) placed along the line. */
export interface SymbolPlacement {
  /** Distance between symbols along the line, in style units. */
  period: number;
  /** Name of the picture in the symbol file. */
  picture: string;
  /** Degrees the picture is turned about the centre of its box before it is placed. */
  angle: number;
  /** Which point of the picture's box sits on the line. */
  anchorX: 'left' | 'center' | 'right';
  anchorY: 'top' | 'center' | 'bottom';
  /** `repeat`: every `period` along the line. `start`/`end`: once, at that end of the last segment. */
  place: 'repeat' | 'start' | 'end';
  /** A plain line `lineWidth` style units wide is drawn as well. */
  drawLine: boolean;
  /** On the last segment, parts of the picture that lie past the end of the line are left out. */
  cullAtEnd: boolean;
  lineWidth: number;
}

export interface LineStyle {
  name: string;
  /** `dash`: a repeating pattern of thick dashes. `dots`: round dots at a fixed period. `symbol`: a picture placed along the line. */
  kind: 'dash' | 'dots' | 'symbol';
  /** How lengths are measured: 0 in pen widths, 1 in tenths of a unit, 2 in units, 3 in tens of units. */
  units: number;
  /** Gap before the first dash; also added to the last gap of each repeat. */
  lead: number;
  /** Dashes are joined and capped round. */
  round: boolean;
  segments: DashSegment[];
  /** For `dots`: the dot's diameter and the gap between dots. */
  dot?: {diameter: number; gap: number};
  /** For `symbol`. */
  symbol?: SymbolPlacement;
}

const KINDS: Record<number, LineStyle['kind']> = {1: 'dash', 2: 'dots', 3: 'symbol'};
const MAX_SEGMENTS = 6;

export function parseTls(bytes: Uint8Array): Map<number, LineStyle> {
  const r = new Reader(bytes);
  if (bytes.length < 8 || r.u8() !== 0x5a || r.u8() !== 0x4f) throw new TclFormatError('Not a line-style file (no ZO magic)', 0);
  r.u8(); // version
  const count = r.u8();
  const styles = new Map<number, LineStyle>();
  for (let k = 0; k < count; k++) {
    const id = r.u32();
    const s = new Reader(bytes, r.u32());
    const nameBytes = s.bytes(8);
    const nul = nameBytes.indexOf(0);
    const name = latin1(nul < 0 ? nameBytes : nameBytes.subarray(0, nul));
    s.u8();
    const kindCode = s.u8();
    const kind = KINDS[kindCode];
    if (!kind) throw new TclFormatError(`Line style ${id} has unknown kind ${kindCode}`, s.offset - 1);
    const units = s.u8();
    s.u8();
    const lead = s.u32();
    const segments: DashSegment[] = [];
    let round = false;
    if (kind === 'dash') {
      const n = s.u8();
      round = s.u8() === 1;
      s.skip(2);
      if (n > MAX_SEGMENTS) throw new TclFormatError(`Line style ${id} has ${n} segments`, s.offset - 4);
      for (let i = 0; i < n; i++) {
        segments.push({on: s.u32(), off: s.u32(), width: s.u32()});
        s.skip(8);
      }
    }
    // A dotted style holds the dot diameter and the gap.
    const dot = kind === 'dots' ? {diameter: s.u32(), gap: s.u32()} : undefined;
    if (kind === 'symbol') {
      styles.set(id, {name, kind, units, lead, round, segments, dot, symbol: readSymbol(s)});
      continue;
    }
    styles.set(id, {name, kind, units, lead, round, segments, dot});
  }
  return styles;
}

function readSymbol(s: Reader): SymbolPlacement {
  const period = s.u32();
  const nameBytes = s.bytes(9);
  const nul = nameBytes.indexOf(0);
  s.skip(3);
  const angle = s.f32();
  const align = s.u8();
  const placeCode = s.u8();
  const flags = s.u8();
  s.skip(1);
  return {
    period,
    picture: latin1(nul < 0 ? nameBytes : nameBytes.subarray(0, nul)),
    angle,
    anchorX: (align & 0xf0) === 0 ? 'left' : (align & 0xf0) === 0x10 ? 'center' : 'right',
    anchorY: (align & 0x0f) === 0 ? 'top' : (align & 0x0f) === 1 ? 'center' : 'bottom',
    place: placeCode === 1 ? 'start' : placeCode === 2 ? 'end' : 'repeat',
    drawLine: (flags & 0x01) !== 0,
    cullAtEnd: (flags & 0x08) !== 0,
    lineWidth: s.u32(),
  };
}

/** Chart units per file unit for a style, at zoom 1. */
export function lineStyleScale(style: LineStyle, unitScale: number, penWidth: number): number {
  switch (style.units) {
    case 0:
      return Math.max(penWidth, 1);
    case 1:
      return 1 / (10 * unitScale);
    case 2:
      return 1 / unitScale;
    case 3:
      return 10 / unitScale;
    default:
      return 1;
  }
}
