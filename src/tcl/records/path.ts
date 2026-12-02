// Path records (0x14): a filled region built from sub-paths.

import type {Command, RegionPart} from '../display-list.ts';
import {readCount, readPoints, type ParseContext} from '../parse.ts';
import {TclFormatError, type Reader} from '../reader.ts';

export const PATH_TYPE = 0x14;

/** Sub-path combine operations, by their GDI CombineRgn number. Anything else is a copy. */
const OPS: Record<number, RegionPart['op']> = {1: 'and', 2: 'or', 3: 'xor', 4: 'diff'};

/** Decodes the body of a path record; the tag and any attribute prefix are already read. */
export function decodePath(r: Reader, ctx: ParseContext): Command[] {
  const n = readCount(r);
  const parts: RegionPart[] = [];
  for (let k = 0; k < n; k++) {
    const at = r.offset;
    const flags = r.u8();
    const op = OPS[flags & 0x0f] ?? 'copy';
    if (flags & 0x80) {
      // An ellipse in the box given by two corners, put in order.
      const [x1, y1, x2, y2] = readPoints(r, ctx, 2);
      const points = new Float32Array([Math.min(x1!, x2!), Math.min(y1!, y2!), Math.max(x1!, x2!), Math.max(y1!, y2!)]);
      parts.push({op, shape: 'ellipse', points});
    } else {
      const count = readCount(r);
      if (count < 1) throw new TclFormatError('Empty sub-path', at);
      parts.push({op, shape: 'polygon', points: readPoints(r, ctx, count)});
    }
  }
  // The region is painted with the brush and never outlined. A hollow brush
  // paints nothing; a hatch pattern (fill style 15) is clipped to the region.
  if (parts.length === 0) return [];
  if (ctx.attrs.fillStyle !== 0) return ctx.patternFill({kind: 'region', parts});
  return [...ctx.shapeStyle(), {kind: 'region', parts}];
}
