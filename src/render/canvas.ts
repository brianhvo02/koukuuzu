// Draws a DisplayList onto a 2D canvas context. Plain data in, canvas calls out.

import type {Command, DisplayList, Rect, RegionPart, Rgb} from '../tcl/display-list.ts';
import type {View} from './view.ts';
import {NIGHT_PAGE, nightRgb} from './night.ts';

export interface RenderOptions {
  hiddenGroups: ReadonlySet<number>;
  /** Draw records the file marks hidden (tag bit 0x80). They are left out by default. */
  showHidden: boolean;
  /** Mark each undecoded record with a magenta square at the last drawn point. */
  debugUnknown: boolean;
  fontFamily: (font: number) => string;
  /**
   * Device pixels per canvas pixel of the device whose text greeking is imitated; 1 (the default)
   * greeks by the canvas's own pixels. Set it to imitate a printer's dpi.
   */
  greekScale?: number;
  /**
   * The chart's page box and the colour around it: only the page is painted white, the rest of
   * the canvas the surround colour. Without it the whole canvas is white (print).
   */
  page?: {rect: Rect; surround: string};
  /** A night chart: lightness turned over, hue kept (see night.ts). Off for print. */
  night?: boolean;
  /**
   * Horizontal scale of every glyph along its own baseline. Microsoft Print to PDF draws fonts
   * 0.19% narrower than tall on portrait pages (wider on landscape); set it to imitate that.
   * 1 (the default) everywhere else.
   */
  textScaleX?: number;
  /**
   * Device pixels per chart unit of a printer whose text layout is imitated: each character's
   * advance is rounded to whole pixels of it, as GDI does. Only set when imitating a printer's layout;
   * on screen text keeps the font's own fractional advances.
   */
  glyphGrid?: number;
}

interface StyleState {
  stroke: Rgb | null;
  fill: Rgb | null;
  lineWidth: number;
  dash: number[] | null;
  dashOffset: number;
  dashRound: boolean;
  dashCap: 'butt' | 'round';
  fillRule: CanvasFillRule;
}

const UNKNOWN_MARK_PX = 6;
/** Text whose height comes out under this many device pixels is drawn as a line. */
const GREEK_BELOW_PX = 3;
/** Distance of the first hatch line from its corner, in periods. */
const PATTERN_FIRST_LINE = 0.5;

/** Bitmaps built from raster commands, kept for as long as the display list lives. */
const rasterBitmaps = new WeakMap<Uint8ClampedArray, OffscreenCanvas>();

function rasterBitmap(cmd: Extract<Command, {kind: 'raster'}>): OffscreenCanvas | null {
  if (typeof OffscreenCanvas === 'undefined' || cmd.pixelWidth === 0 || cmd.pixelHeight === 0) return null;
  let bitmap = rasterBitmaps.get(cmd.rgba);
  if (!bitmap) {
    bitmap = new OffscreenCanvas(cmd.pixelWidth, cmd.pixelHeight);
    const pixels = new ImageData(cmd.rgba as Uint8ClampedArray<ArrayBuffer>, cmd.pixelWidth, cmd.pixelHeight);
    bitmap.getContext('2d')?.putImageData(pixels, 0, 0);
    rasterBitmaps.set(cmd.rgba, bitmap);
  }
  return bitmap;
}
// Whether the chart being drawn is a night chart. Set for the length of one (synchronous) render call,
// so every colour the chart names goes through nightRgb without threading a flag to each draw site.
let night = false;
const css = (c: Rgb) => {
  const m = night ? nightRgb(c) : c;
  return `rgb(${m.r} ${m.g} ${m.b})`;
};
/** The page a chart is drawn on: white, or the night sheet. */
const pageFill = () => (night ? NIGHT_PAGE : 'white');

/** GDI draws a pen narrower than one device pixel as one pixel; so do we. */
function applyStyle(ctx: CanvasRenderingContext2D, s: StyleState, minWidth: number): void {
  if (s.stroke) ctx.strokeStyle = css(s.stroke);
  if (s.fill) ctx.fillStyle = css(s.fill);
  ctx.lineWidth = Math.max(s.lineWidth, minWidth);
  // GDI pens end and join round; pattern dashes are square-ended quads.
  ctx.setLineDash(s.dash ?? []);
  ctx.lineDashOffset = s.dash ? s.dashOffset : 0;
  ctx.lineCap = s.dash ? s.dashCap : 'round';
  ctx.lineJoin = s.dash && !s.dashRound ? 'miter' : 'round';
}

/** One path for region parts: polygons and ellipses, each closed. */
function traceRegion(ctx: CanvasRenderingContext2D, parts: readonly RegionPart[]): void {
  ctx.beginPath();
  for (const part of parts) {
    const p = part.points;
    if (part.shape === 'ellipse') {
      const rx = (p[2]! - p[0]!) / 2;
      const ry = (p[3]! - p[1]!) / 2;
      ctx.moveTo(p[2]!, p[1]! + ry);
      ctx.ellipse(p[0]! + rx, p[1]! + ry, rx, ry, 0, 0, Math.PI * 2);
    } else {
      for (let i = 0; i + 1 < p.length; i += 2) {
        if (i === 0) ctx.moveTo(p[0]!, p[1]!);
        else ctx.lineTo(p[i]!, p[i + 1]!);
      }
    }
    ctx.closePath();
  }
}

/** Parts of a region since its last `copy`: what XOR of the sub-paths leaves, as one even-odd path. */
function liveParts(parts: readonly RegionPart[]): readonly RegionPart[] {
  const from = parts.findLastIndex((p) => p.op === 'copy');
  return parts.slice(Math.max(from, 0));
}

type PatternCommand = Extract<Command, {kind: 'pattern'}>;

/** Traces the area a pattern fills and returns the box around it (left, top, right, bottom), or null when it is empty. */
function tracePatternArea(ctx: CanvasRenderingContext2D, area: PatternCommand['area']): [number, number, number, number] | null {
  let xy: number[];
  if (area.kind === 'ellipse') {
    const rx = area.width / 2;
    const ry = area.height / 2;
    ctx.beginPath();
    ctx.ellipse(area.x + rx, area.y + ry, rx, ry, 0, 0, Math.PI * 2);
    xy = [area.x, area.y, area.x + area.width, area.y + area.height];
  } else if (area.kind === 'fill') {
    tracePath(ctx, area.points);
    ctx.closePath();
    xy = [...area.points];
  } else {
    const parts = liveParts(area.parts);
    traceRegion(ctx, parts);
    xy = parts.flatMap((p) => [...p.points]);
  }
  if (xy.length < 4) return null;
  const xs = xy.filter((_, i) => i % 2 === 0);
  const ys = xy.filter((_, i) => i % 2 === 1);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Give up on a pattern with more than this many rows or columns. */
const PATTERN_MAX_STEPS = 5000;

/** A pattern clipped to its area: hatch lines or a grid of corner marks. */
function drawPattern(ctx: CanvasRenderingContext2D, cmd: PatternCommand, minWidth: number): void {
  ctx.save();
  const box = tracePatternArea(ctx, cmd.area);
  if (box) {
    ctx.clip(cmd.area.kind === 'region' ? 'evenodd' : cmd.fillRule);
    ctx.strokeStyle = css(cmd.colour);
    ctx.setLineDash([]);
    if ('lines' in cmd) drawHatch(ctx, cmd.lines, box, minWidth);
    else drawMarks(ctx, cmd.marks, box, minWidth);
  }
  ctx.restore();
}

/**
 * Corner marks: grid points from the box's top-left corner, `across` apart in a
 * row and `down` apart between rows, the first row an arm lower; from each point one arm runs
 * left and one up, as one GDI polyline (round pen).
 */
function drawMarks(ctx: CanvasRenderingContext2D, marks: Extract<PatternCommand, {marks: unknown}>['marks'], box: [number, number, number, number], minWidth: number): void {
  const {across, down, arm, width} = marks;
  if (!(across > 0 && down > 0)) return;
  const [left, top, right, bottom] = box;
  ctx.lineWidth = Math.max(width, minWidth);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  let rows = 0;
  for (let y = top + down + arm; y <= bottom && rows++ < PATTERN_MAX_STEPS; y += down) {
    let columns = 0;
    for (let x = left + across; x <= right && columns++ < PATTERN_MAX_STEPS; x += across) {
      ctx.moveTo(x - arm, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y - arm);
    }
  }
  ctx.stroke();
}

/**
 * Hatch lines, ruled from a corner of the area's box: the
 * top-left for a positive angle, the top-right otherwise.
 */
function drawHatch(ctx: CanvasRenderingContext2D, lines: Extract<PatternCommand, {lines: unknown}>['lines'], box: [number, number, number, number], minWidth: number): void {
  const {angle, period, width} = lines;
  if (!(period > 0)) return;
  const [left, top, right, bottom] = box;
  ctx.lineWidth = Math.max(width, minWidth);
  ctx.lineCap = 'butt';
  const t = (angle * Math.PI) / 180;
  const nx = Math.cos(t);
  const ny = Math.sin(t);
  const leansBack = angle < 0;
  const reach = Math.hypot(right - left, bottom - top) + width;
  const extent = (right - left) * nx + (bottom - top) * Math.abs(ny);
  for (let c = lines.offset ?? period * PATTERN_FIRST_LINE; c <= extent + width; c += period) {
    // The point of the line nearest the corner, then out both ways along the line.
    const px = leansBack ? right - nx * c : left + nx * c;
    const py = leansBack ? top - ny * c : top + ny * c;
    ctx.beginPath();
    ctx.moveTo(px + ny * reach, py - nx * reach);
    ctx.lineTo(px - ny * reach, py + nx * reach);
    ctx.stroke();
  }
}

function tracePath(ctx: CanvasRenderingContext2D, points: Float32Array): void {
  ctx.beginPath();
  for (let i = 0; i + 1 < points.length; i += 2) {
    if (i === 0) ctx.moveTo(points[0]!, points[1]!);
    else ctx.lineTo(points[i]!, points[i + 1]!);
  }
}

export function renderDisplayList(ctx: CanvasRenderingContext2D, list: DisplayList, view: View, opts: RenderOptions): void {
  night = Boolean(opts.night);
  try {
    renderPage(ctx, list, view, opts);
  } finally {
    night = false;
  }
}

function renderPage(ctx: CanvasRenderingContext2D, list: DisplayList, view: View, opts: RenderOptions): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = opts.page ? opts.page.surround : pageFill();
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  const k = view.dpr * view.scale;
  const ky = view.dpr * (view.scaleY ?? view.scale);
  ctx.setTransform(k, 0, 0, ky, view.dpr * view.offsetX, view.dpr * view.offsetY);
  if (opts.page) {
    // A sheet of paper on the table: one soft shadow under the page (blur is in device pixels).
    const {x, y, width, height} = opts.page.rect;
    ctx.save();
    ctx.shadowColor = 'rgb(22 32 42 / 0.22)';
    ctx.shadowBlur = 14 * view.dpr;
    ctx.shadowOffsetY = 2 * view.dpr;
    ctx.fillStyle = pageFill();
    ctx.fillRect(x, y, width, height);
    ctx.restore();
  }

  drawCommands(ctx, list, list.commands, {view, opts, k, ky, minWidth: 1 / k, colour: null, showHidden: opts.showHidden});
  ctx.restore();
}

/**
 * Draws a chart over what is already on the canvas (the map): through `matrix`, chart units to
 * CSS pixels as canvas matrix values (a, b, c, d, e, f), on white, clipped to `keep` with the
 * `cut` boxes taken out of it.
 */
export function renderOverlay(
  ctx: CanvasRenderingContext2D,
  list: DisplayList,
  matrix: readonly [number, number, number, number, number, number],
  dpr: number,
  keep: Rect,
  cut: readonly Rect[],
  opts: RenderOptions,
): void {
  night = Boolean(opts.night);
  try {
    renderOver(ctx, list, matrix, dpr, keep, cut, opts);
  } finally {
    night = false;
  }
}

function renderOver(ctx: CanvasRenderingContext2D, list: DisplayList, matrix: readonly [number, number, number, number, number, number], dpr: number, keep: Rect, cut: readonly Rect[], opts: RenderOptions): void {
  const [a, b, c, d, e, f] = matrix;
  ctx.save();
  ctx.setTransform(dpr * a, dpr * b, dpr * c, dpr * d, dpr * e, dpr * f);
  ctx.beginPath();
  for (const r of [keep, ...cut]) ctx.rect(r.x, r.y, r.width, r.height);
  ctx.clip('evenodd');
  ctx.fillStyle = pageFill();
  ctx.fillRect(keep.x, keep.y, keep.width, keep.height);
  // Device pixels per chart unit; the turn, if any, is in the matrix.
  const k = dpr * Math.hypot(a, b);
  const view: View = {scale: k / dpr, offsetX: e, offsetY: f, dpr, fitScale: k / dpr};
  drawCommands(ctx, list, list.commands, {view, opts, k, ky: k, minWidth: 1 / k, colour: null, showHidden: opts.showHidden});
  ctx.restore();
}

interface DrawScope {
  view: View;
  opts: RenderOptions;
  /** Device pixels per chart unit, across and down. */
  k: number;
  ky: number;
  /** One device pixel in the units being drawn in. */
  minWidth: number;
  /** When set, every pen and brush uses this colour (a symbol drawn along a line). */
  colour: Rgb | null;
  showHidden: boolean;
}

function drawCommands(ctx: CanvasRenderingContext2D, list: DisplayList, commands: readonly Command[], scope: DrawScope): void {
  const {view, opts, k, ky, minWidth, colour} = scope;
  const black: Rgb = {r: 0, g: 0, b: 0};
  const style: StyleState = {stroke: colour ?? black, fill: colour ?? black, lineWidth: 1, dash: null, dashOffset: 0, dashRound: false, dashCap: 'butt', fillRule: 'evenodd'};
  applyStyle(ctx, style, minWidth);
  const groups: number[] = [];
  let hiddenDepth = 0;
  let hiddenRecord = false;
  let lastX = list.bounds.x;
  let lastY = list.bounds.y;

  const remember = (points: Float32Array) => {
    if (points.length >= 2) {
      lastX = points[points.length - 2]!;
      lastY = points[points.length - 1]!;
    }
  };

  for (const cmd of commands) {
    if (cmd.kind === 'group') {
      if (cmd.begin) {
        groups.push(cmd.id);
        if (hiddenDepth > 0 || opts.hiddenGroups.has(cmd.id)) hiddenDepth++;
      } else if (groups.length > 0) {
        groups.pop();
        if (hiddenDepth > 0) hiddenDepth--;
      }
      continue;
    }
    if (cmd.kind === 'hidden') {
      if (!scope.showHidden) hiddenRecord = cmd.begin;
      continue;
    }
    if (hiddenDepth > 0 || hiddenRecord) continue;

    switch (cmd.kind) {
      case 'style':
        if (cmd.stroke !== undefined) style.stroke = cmd.stroke;
        if (cmd.fill !== undefined) style.fill = cmd.fill;
        if (cmd.lineWidth !== undefined) style.lineWidth = cmd.lineWidth;
        if (cmd.fillRule !== undefined) style.fillRule = cmd.fillRule;
        if (cmd.dash !== undefined) style.dash = cmd.dash;
        if (cmd.dashOffset !== undefined) style.dashOffset = cmd.dashOffset;
        if (cmd.dashRound !== undefined) style.dashRound = cmd.dashRound;
        if (cmd.dashCap !== undefined) style.dashCap = cmd.dashCap;
        // A symbol on a line takes the line's colour for its pens and brushes; hollow stays hollow.
        if (colour && style.stroke) style.stroke = colour;
        if (colour && style.fill) style.fill = colour;
        applyStyle(ctx, style, minWidth);
        break;
      case 'polyline':
        if (style.stroke) {
          tracePath(ctx, cmd.points);
          if (cmd.closed) ctx.closePath();
          ctx.stroke();
        }
        remember(cmd.points);
        break;
      case 'fill':
        if (style.fill) {
          tracePath(ctx, cmd.points);
          ctx.closePath();
          ctx.fill(style.fillRule);
        }
        remember(cmd.points);
        break;
      case 'region': {
        // Parts since the last `copy` form one even-odd path, which is what XOR of the
        // sub-path regions gives. The corpus only has copy and xor.
        const parts = liveParts(cmd.parts);
        if (style.fill && parts.length > 0) {
          traceRegion(ctx, parts);
          ctx.fill('evenodd');
        }
        const last = parts.at(-1)?.points;
        if (last) remember(last);
        break;
      }
      case 'pattern':
        drawPattern(ctx, cmd, minWidth);
        break;
      case 'stamps': {
        const symbol = list.symbols[cmd.symbol];
        if (!symbol) break;
        const t = cmd.transforms;
        for (let i = 0; i + 5 < t.length; i += 6) {
          ctx.save();
          ctx.transform(t[i]!, t[i + 1]!, t[i + 2]!, t[i + 3]!, t[i + 4]!, t[i + 5]!);
          const scale = Math.hypot(t[i]!, t[i + 1]!) || 1;
          drawCommands(ctx, list, symbol, {...scope, minWidth: minWidth / scale, colour: cmd.colour, showHidden: false});
          ctx.restore();
        }
        break;
      }
      case 'raster': {
        const bitmap = rasterBitmap(cmd);
        if (bitmap) ctx.drawImage(bitmap, cmd.x, cmd.y, cmd.width, cmd.height);
        lastX = cmd.x;
        lastY = cmd.y;
        break;
      }
      case 'ellipse': {
        const rx = cmd.width / 2;
        const ry = cmd.height / 2;
        ctx.beginPath();
        ctx.ellipse(cmd.x + rx, cmd.y + ry, rx, ry, 0, 0, Math.PI * 2);
        if (style.fill) ctx.fill(style.fillRule);
        if (style.stroke) ctx.stroke();
        lastX = cmd.x + rx;
        lastY = cmd.y + ry;
        break;
      }
      case 'arc': {
        const rx = cmd.width / 2;
        const ry = cmd.height / 2;
        const cx = cmd.x + rx;
        const cy = cmd.y + ry;
        lastX = cx;
        lastY = cy;
        if (!style.stroke || rx <= 0 || ry <= 0) break;
        ctx.beginPath();
        if (cmd.startX === cmd.endX && cmd.startY === cmd.endY) {
          ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        } else {
          // Parametric angles of the two radials; GDI's default direction is anticlockwise on screen.
          const start = Math.atan2((cmd.startY - cy) / ry, (cmd.startX - cx) / rx);
          const end = Math.atan2((cmd.endY - cy) / ry, (cmd.endX - cx) / rx);
          ctx.ellipse(cx, cy, rx, ry, 0, start, end, true);
        }
        ctx.stroke();
        break;
      }
      case 'text':
        // GDI: weight 500 unless bold (MF_CreateFont); escapement turns anticlockwise.
        ctx.save();
        ctx.translate(cmd.x, cmd.y);
        // Under a stretched view a font follows the y scale and keeps its shape, as in GDI.
        if (ky !== k) ctx.scale(ky / k, 1);
        if (cmd.angle) ctx.rotate((-cmd.angle * Math.PI) / 180);
        if (opts.textScaleX !== undefined && opts.textScaleX !== 1) ctx.scale(opts.textScaleX, 1);
        ctx.font = `${cmd.italic ? 'italic ' : ''}${cmd.bold ? 700 : 500} ${cmd.size}px ${opts.fontFamily(cmd.font)}`;
        if (cmd.size * ky * (opts.greekScale ?? 1) < GREEK_BELOW_PX) {
          // GDI "greeks" text this small: a one-pixel line across the middle of its box, from
          // the middle of the left edge to the middle of the right. The box is about as tall as
          // the text with its anchor 4/5 down (render/bounds.ts); at this size the difference is under a pixel.
          const width = ctx.measureText(cmd.text).width;
          const before = cmd.align === 'right' ? width : cmd.align === 'center' ? width / 2 : 0;
          const mid = cmd.baseline === 'alphabetic' ? -0.3 * cmd.size : cmd.baseline === 'bottom' ? -0.5 * cmd.size : 0.5 * cmd.size;
          ctx.strokeStyle = css(cmd.color);
          ctx.lineWidth = minWidth;
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(0 - before, mid);
          ctx.lineTo(width - before, mid);
          ctx.stroke();
        } else if (opts.glyphGrid) {
          // Windows prints each character's advance rounded to whole device pixels; lay the
          // string out the same way on the imitated device's grid (in the squeezed text space).
          const grid = opts.glyphGrid * (opts.textScaleX ?? 1);
          const chars = [...cmd.text];
          const advances = chars.map((ch) => Math.round(ctx.measureText(ch).width * grid) / grid);
          const total = advances.reduce((a, b) => a + b, 0);
          let x = cmd.align === 'right' ? -total : cmd.align === 'center' ? -total / 2 : 0;
          ctx.textAlign = 'left';
          ctx.textBaseline = cmd.baseline;
          ctx.fillStyle = css(cmd.color);
          chars.forEach((ch, i) => {
            ctx.fillText(ch, x, 0);
            x += advances[i]!;
          });
        } else {
          ctx.textAlign = cmd.align;
          ctx.textBaseline = cmd.baseline;
          ctx.fillStyle = css(cmd.color);
          ctx.fillText(cmd.text, 0, 0);
        }
        ctx.restore();
        lastX = cmd.x;
        lastY = cmd.y;
        break;
      case 'clip':
        ctx.save();
        ctx.beginPath();
        ctx.rect(cmd.rect.x, cmd.rect.y, cmd.rect.width, cmd.rect.height);
        ctx.clip();
        break;
      case 'unclip':
        ctx.restore();
        applyStyle(ctx, style, minWidth);
        break;
      case 'unknown':
        if (opts.debugUnknown) {
          const size = UNKNOWN_MARK_PX / view.scale;
          ctx.fillStyle = 'magenta';
          ctx.fillRect(lastX - size / 2, lastY - size / 2, size, size);
          if (style.fill) ctx.fillStyle = css(style.fill);
        }
        break;
    }
  }
}
