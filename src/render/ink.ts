// Draws a chart's ink (see src/ui/ink.ts) over it, in the chart's own units so it stays put at any zoom.

import type {Stroke} from '../ui/ink.ts';
import type {View} from './view.ts';

/** Leaves the context's transform as it found it. `colorOf` gives each ink colour's CSS colour (they follow the theme). */
export function drawInk(ctx: CanvasRenderingContext2D, strokes: readonly Stroke[], view: View, colorOf: (color: Stroke['color']) => string): void {
  if (strokes.length === 0) return;
  ctx.save();
  const k = view.dpr * view.scale;
  ctx.setTransform(k, 0, 0, k, view.dpr * view.offsetX, view.dpr * view.offsetY);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of strokes) {
    const p = s.points;
    ctx.globalAlpha = s.tool === 'highlighter' ? 0.38 : 1;
    ctx.strokeStyle = colorOf(s.color);
    ctx.lineWidth = s.width;
    ctx.beginPath();
    ctx.moveTo(p[0]!, p[1]!);
    // A single point is a dot: a zero-length line with round caps draws one.
    if (p.length === 2) ctx.lineTo(p[0]!, p[1]!);
    for (let i = 2; i + 1 < p.length; i += 2) ctx.lineTo(p[i]!, p[i + 1]!);
    ctx.stroke();
  }
  ctx.restore();
}
