// Text records (0x0D short, 0x0E long).

import type {Command} from '../display-list.ts';
import {readCount, type ParseContext} from '../parse.ts';
import {latin1, type Reader} from '../reader.ts';

export const TEXT_TYPES: ReadonlySet<number> = new Set([0x0d, 0x0e]);

/** Decodes the body of a text record; the tag and any attribute prefix are already read. */
export function decodeText(r: Reader, type: number, ctx: ParseContext): Command[] {
  // Text doesn't grow the parser's bounds: its box needs real font metrics (render/bounds.ts).
  const x = r.i16();
  const y = r.i16();
  const text = latin1(r.bytes(type === 0x0d ? r.u8() : readCount(r)));
  const a = ctx.attrs;

  // The alignment byte holds GDI SetTextAlign flags in its low bits and the style above
  // them; the split moved at revision 3.
  const narrow = ctx.rev < 3;
  const flags = narrow ? (a.textAlign & 0x0f) | (a.textAlign & 0x80 ? 0x10 : 0) : a.textAlign & 0x1f;
  const style = narrow ? (a.textAlign >> 4) & 7 : a.textAlign >> 5;
  const horizontal = flags & 6;
  const vertical = flags & 24;

  const align = horizontal === 6 ? 'center' : horizontal === 2 ? 'right' : 'left';
  const baseline = vertical === 24 ? 'alphabetic' : vertical === 8 ? 'bottom' : 'top';
  const bold = (style & 1) !== 0;
  const italic = (style & 2) !== 0;

  return [
    {
      kind: 'text',
      x,
      y,
      text,
      font: a.font,
      // A negative height is a character height, a positive one a cell height (Windows LOGFONT).
      size: Math.abs(a.textHeight),
      angle: a.textAngle,
      align,
      baseline,
      bold,
      italic,
      underline: (style & 4) !== 0,
      color: ctx.palette[a.textColour] ?? {r: 0, g: 0, b: 0},
    },
  ];
}
