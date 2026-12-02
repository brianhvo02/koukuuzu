// The picture's real extent: the geometry bounds grown by each text's box, the bounding box
// of the content. The rectangle stored in the file is not reliable. Text boxes need the chart fonts, so this runs on the
// main thread, not in the parser.
//
// The text box is the measured width; a height one more than the font's cell height; and, for
// baseline-aligned text, the anchor 4/5 of the way down the box, whatever the font's
// real ascent is.

import type {DisplayList, Rect} from '../tcl/display-list.ts';

export function measureBounds(
  ctx: CanvasRenderingContext2D,
  list: DisplayList,
  fontFamily: (font: number) => string,
  /** Windows cell height of a font in ems (fonts/load.ts); the browser's metrics are the fallback. */
  cellHeight: (font: number) => number | undefined = () => undefined,
): Rect {
  const empty = list.bounds.width === 0 && list.bounds.height === 0;
  let minX = empty ? Infinity : list.bounds.x;
  let minY = empty ? Infinity : list.bounds.y;
  let maxX = empty ? -Infinity : list.bounds.x + list.bounds.width;
  let maxY = empty ? -Infinity : list.bounds.y + list.bounds.height;
  let hidden = false;

  for (const cmd of list.commands) {
    if (cmd.kind === 'hidden') hidden = cmd.begin;
    if (cmd.kind !== 'text' || hidden || cmd.text === '') continue;
    ctx.font = `${cmd.italic ? 'italic ' : ''}${cmd.bold ? 700 : 500} ${cmd.size}px ${fontFamily(cmd.font)}`;
    const m = ctx.measureText(cmd.text);
    const width = Math.round(m.width);
    const cell = cellHeight(cmd.font);
    const height = Math.round(cell === undefined ? m.fontBoundingBoxAscent + m.fontBoundingBoxDescent : cell * cmd.size) + 1;
    const before = Math.trunc((width * (cmd.align === 'right' ? 2 : cmd.align === 'center' ? 1 : 0)) / 2);
    const above = cmd.baseline === 'bottom' ? height : cmd.baseline === 'alphabetic' ? Math.trunc((height * 4) / 5) : 0;
    const t = (-cmd.angle * Math.PI) / 180;
    const cos = Math.cos(t);
    const sin = Math.sin(t);
    for (const [dx, dy] of [[-before, -above], [width - before, -above], [-before, height - above], [width - before, height - above]] as const) {
      const x = cmd.angle === 0 ? cmd.x + dx : Math.round(cmd.x + dx * cos - dy * sin);
      const y = cmd.angle === 0 ? cmd.y + dy : Math.round(cmd.y + dy * cos + dx * sin);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (minX > maxX) return list.bounds;
  return {x: minX, y: minY, width: maxX - minX, height: maxY - minY};
}
