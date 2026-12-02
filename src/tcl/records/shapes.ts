// Shape records: point, line, polyline, polygon, rectangle, circle, ellipse, arc.

import type {Command} from '../display-list.ts';
import {readCount, readPoints, type ParseContext} from '../parse.ts';
import {TclFormatError, type Reader} from '../reader.ts';

export const SHAPE_TYPES: ReadonlySet<number> = new Set([0x01, 0x02, 0x03, 0x04, 0x06, 0x08, 0x09, 0x0a]);

/** Decodes the body of a shape record; the tag and any attribute prefix are already read. */
export function decodeShape(r: Reader, type: number, ctx: ParseContext): Command[] {
  const style = () => ctx.shapeStyle();
  const stroked = ctx.attrs.lineStyle !== 5;
  const filled = ctx.attrs.fillStyle === 0;

  switch (type) {
    case 0x01: {
      // A point is drawn as a zero-length line: a dot as wide as the pen.
      const p = readPoints(r, ctx, 1);
      return [...style(), ...ctx.stroke(new Float32Array([p[0]!, p[1]!, p[0]!, p[1]!]), false)];
    }
    case 0x02:
      return [...style(), ...ctx.stroke(readPoints(r, ctx, 2), false)];
    case 0x03:
      return [...style(), ...ctx.stroke(readPoints(r, ctx, readCount(r)), false)];
    case 0x04:
    case 0x06: {
      // GDI Polygon: brush first, then the pen around it. A rectangle (0x06) is
      // stored as two corners and built as the polygon (x1,y1) (x2,y1) (x2,y2) (x1,y2).
      let points: Float32Array;
      if (type === 0x06) {
        const [x1, y1, x2, y2] = readPoints(r, ctx, 2);
        points = new Float32Array([x1!, y1!, x2!, y1!, x2!, y2!, x1!, y2!]);
      } else points = readPoints(r, ctx, readCount(r));
      const out = style();
      if (filled) out.push({kind: 'fill', points});
      else out.push(...ctx.patternFill({kind: 'fill', points}));
      if (stroked) out.push(...ctx.stroke(points, true));
      return out;
    }
    case 0x08: {
      const [x, y] = readPoints(r, ctx, 1);
      const size = r.i16();
      if (size < 0) throw new TclFormatError(`Negative circle size ${size}`, r.offset - 2);
      ctx.touch(x! + size, y! + size);
      return [...style(), ...ctx.ellipse({kind: 'ellipse', x: x!, y: y!, width: size, height: size})];
    }
    case 0x09: {
      const [x1, y1, x2, y2] = readPoints(r, ctx, 2);
      if (x2! < x1! || y2! < y1!) throw new TclFormatError('Ellipse box corners are out of order', r.offset - 8);
      return [...style(), ...ctx.ellipse({kind: 'ellipse', x: x1!, y: y1!, width: x2! - x1!, height: y2! - y1!})];
    }
    case 0x0a: {
      // Read without touching the bounds: the box is often far bigger than the page.
      const [x1, y1, x2, y2, sx, sy, ex, ey] = [r.i16(), r.i16(), r.i16(), r.i16(), r.i16(), r.i16(), r.i16(), r.i16()];
      if (x2 < x1 || y2 < y1) throw new TclFormatError('Arc box corners are out of order', r.offset - 16);
      // Only the end points count towards the bounds: arcs often belong to circles far
      // bigger than the page, and the page box doesn't cover even a full ring that
      // crosses the page edge (seen on FXMM 16-1).
      ctx.touch(sx, sy);
      ctx.touch(ex, ey);
      return [...style(), ...ctx.strokeArc({kind: 'arc', x: x1, y: y1, width: x2 - x1, height: y2 - y1, startX: sx, startY: sy, endX: ex, endY: ey})];
    }
    default:
      throw new TclFormatError(`Not a shape record: 0x${type.toString(16)}`, r.offset);
  }
}
