// TCL parser.
//
// Records carry no length field: each record's size follows from its type's layout and
// from two attribute masks (shape `A`, text `T`) that persist from record to record. So
// the parser walks every field of every record, decoded or not.

import type {Command, DisplayList, Rect, Rgb} from './display-list.ts';
import {decodeGeoref, type InfoItem} from './georef.ts';
import {latin1, Reader, TclFormatError} from './reader.ts';
import {decodePath, PATH_TYPE} from './records/path.ts';
import {decodeRaster, RASTER_TYPE} from './records/raster.ts';
import {decodeShape, SHAPE_TYPES} from './records/shapes.ts';
import {decodeText, TEXT_TYPES} from './records/text.ts';
import {boxesMeet, commandBox, flattenArc, placeSymbols, placeSymbolsOnArc, stampMatrix, type ArcShape, type Stamp, symbolBase, symbolScale, type SymbolPicture} from './symbol-line.ts';
import {lineStyleScale, type LineStyle, type SymbolPlacement} from './tls.ts';

export {TclFormatError} from './reader.ts';

/** Attribute values in force for one record (reset per record from its level's base). */
interface Attributes {
  lineColour: number;
  lineWidth: number;
  /** 0 solid, 5 none; other values are styled lines from the line-style table. */
  lineStyle: number;
  /** Line style bit 0x80: the width follows the zoom. */
  lineWidthScales: boolean;
  fillColour: number;
  /** 0 solid, 15 custom pattern; any other value is hollow. */
  fillStyle: number;
  /** Fields of a custom pattern (fill style 15). */
  pattern: Pattern;
  /** Low nibble + 1 is the GDI draw mode; bit 0x20 selects the winding fill rule. */
  mode: number;
  textColour: number;
  /** Windows LOGFONT height: negative is a character height, positive a cell height. */
  textHeight: number;
  textWidth: number;
  /** GDI text alignment flags in the low bits, bold/italic/underline above them. */
  textAlign: number;
  textFlags: number;
  /** Font id, resolved to a face name through the font list file. */
  font: number;
  /** Degrees, anticlockwise. */
  textAngle: number;
  textMode: number;
}

interface Pattern {
  /** 0 is a hatch of parallel lines; 1 and 3 are other patterns. */
  type: number;
  /** Degrees. */
  angle: number;
  spacing: number;
  spacing2: number;
}

interface GroupFrame {
  /** Remaining records that belong to this level. */
  remaining: number;
  base: Attributes;
  /** How many groups were open when this level was pushed. */
  openGroups: number;
}

interface ParseOptions {
  /** The folder's line-style table; without it styled lines are drawn solid. */
  lineStyles?: ReadonlyMap<number, LineStyle>;
  /** The folder's symbol pictures (lssdef.tcl), by name; without them symbol-styled lines are drawn solid. */
  symbols?: ReadonlyMap<string, SymbolPicture>;
}

export interface ParseContext {
  rev: number;
  /** Picture header unit scale; line-style lengths are measured against it. */
  unitScale: number;
  shapeMask: number;
  textMask: number;
  /** Attributes of the record being read: a copy of the level's base plus the record's own prefix. */
  attrs: Attributes;
  palette: Rgb[];
  groupNames: string[];
  /** Grows the bounds to cover a coordinate, padded by half the current pen width. */
  touch(x: number, y: number): void;
  /** The pen the current record strokes with: its width in chart units and dash pattern. */
  pen(): {width: number; dash: number[] | null; dashOffset: number; dashRound: boolean; dashCap: 'butt' | 'round'};
  /** Half the pen width, applied around every coordinate a stroked record touches. */
  pad: number;
  /** The record being read is hidden (tag bit 0x80); hidden records don't grow the bounds. */
  hidden: boolean;
  /** Returns a style command when the pen, brush or fill rule differs from the last one emitted. */
  shapeStyle(): Command[];
  /** The commands that paint `area` with the current pattern brush (fill style 15); none when the pattern isn't one we draw. */
  patternFill(area: Extract<Command, {kind: 'fill' | 'ellipse' | 'region'}>): Command[];
  /** The commands that stroke a line with the current pen: a polyline, or symbols along it for a symbol style. */
  stroke(points: Float32Array, closed: boolean): Command[];
  /** The commands that stroke an arc with the current pen. */
  strokeArc(arc: Extract<Command, {kind: 'arc'}>): Command[];
  /** The commands that fill an ellipse with the current brush and outline it with the current pen. */
  ellipse(shape: Extract<Command, {kind: 'ellipse'}>): Command[];
}

const TRAILER = 6;
/** Width of the pen pattern dashes and dots are outlined with. */
const OUTLINE = 1;
const BLACK: Rgb = {r: 0, g: 0, b: 0};
const WHITE: Rgb = {r: 255, g: 255, b: 255};

/** Starting attributes, for attributes no block ever sets. */
const DEFAULTS: Attributes = {
  lineColour: 0,
  lineWidth: 1,
  lineStyle: 0,
  lineWidthScales: false,
  fillColour: 0,
  fillStyle: 0,
  pattern: {type: 0xffff, angle: 0, spacing: 10, spacing2: 0},
  mode: 0x2c,
  textColour: 0,
  textHeight: 10,
  textWidth: 0,
  textAlign: 0,
  textFlags: 0,
  font: 0,
  textAngle: 0,
  textMode: 0x0c,
};

export function parseTcl(bytes: Uint8Array, picture = 1, options: ParseOptions = {}): DisplayList {
  const head = new Reader(bytes);
  if (bytes.length < 6 + TRAILER || head.u8() !== 0x58 || head.u8() !== 0x4f) {
    throw new TclFormatError('Not a TCL file (no XO magic)', 0);
  }
  const version = head.u8();
  const flags = head.u8();
  if (version < 4) throw new TclFormatError(`Unsupported TCL version ${version}`, 2);
  if ((flags & 0x80) === 0) throw new TclFormatError(`Unsupported TCL flags 0x${flags.toString(16)}`, 3);
  const pictureCount = head.u16();
  if (!Number.isInteger(picture) || picture < 1 || picture > pictureCount) {
    throw new TclFormatError(`Picture ${picture} is not in the directory (${pictureCount} pictures)`, 4);
  }

  const bodyEnd = bytes.length - TRAILER;
  const dirEnd = 14 + 12 * (pictureCount - 1);
  if (dirEnd > bodyEnd) throw new TclFormatError('Picture directory runs past the end', 6);
  const startOf = (n: number): number =>
    n === 1 ? dirEnd : new DataView(bytes.buffer, bytes.byteOffset).getUint32(14 + 12 * (n - 2) + 8, true);
  const start = startOf(picture);
  const end = picture === pictureCount ? bodyEnd : startOf(picture + 1);
  if (start < dirEnd || end > bodyEnd || start > end) {
    throw new TclFormatError(`Picture ${picture} spans ${start}–${end}, outside the file body`, 6);
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let lastStyle = '';
  const symbolLists: Command[][] = [];
  const symbolIds = new Map<string, number>();
  const ctx: ParseContext = {
    rev: flags & 0x0f,
    unitScale: 1,
    shapeMask: 0,
    textMask: 0,
    attrs: {...DEFAULTS},
    palette: [BLACK, WHITE],
    groupNames: [],
    pad: 0,
    hidden: false,
    touch(x, y) {
      if (ctx.hidden) return;
      if (x - ctx.pad < minX) minX = x - ctx.pad;
      if (x + ctx.pad > maxX) maxX = x + ctx.pad;
      if (y - ctx.pad < minY) minY = y - ctx.pad;
      if (y + ctx.pad > maxY) maxY = y + ctx.pad;
    },
    pen() {
      // A dash-pattern style replaces the pen: its dashes have their own thickness and its
      // lengths scale with the picture's unit scale.
      const a = ctx.attrs;
      const pattern = options.lineStyles?.get(a.lineStyle);
      const first = pattern?.segments[0];
      const styled = a.lineStyle !== 0 && a.lineStyle !== 5;
      if (styled && pattern?.kind === 'dots' && pattern.dot) {
        // A dotted style: a round dot every (diameter + gap), the first one `lead` along
        // the line. On canvas that is a zero-length dash with round ends.
        const f = lineStyleScale(pattern, ctx.unitScale, a.lineWidth);
        const period = (pattern.dot.diameter + pattern.dot.gap) * f;
        return {width: Math.max(pattern.dot.diameter * f, 1) + OUTLINE * 2, dash: [0, period], dashOffset: -pattern.lead * f, dashRound: true, dashCap: 'round'};
      }
      if (!styled || pattern?.kind !== 'dash' || !first) {
        return {width: a.lineWidth, dash: null, dashOffset: 0, dashRound: false, dashCap: 'butt'};
      }
      const f = lineStyleScale(pattern, ctx.unitScale, a.lineWidth);
      const lengths = pattern.segments.flatMap((s, i) => [s.on * f, (s.off + (i === pattern.segments.length - 1 ? pattern.lead : 0)) * f]);
      const dashed = lengths.some((v, i) => i % 2 === 1 && v > 0);
      // Each dash is a filled quad that is also outlined with a one-unit pen,
      // so it comes out a unit thicker and a unit longer, half on each side.
      const dash = dashed ? lengths.map((v, i) => (i % 2 === 0 ? v + OUTLINE : Math.max(v - OUTLINE, 0))) : null;
      return {width: first.width * f + OUTLINE, dash, dashOffset: dashed ? OUTLINE / 2 - pattern.lead * f : 0, dashRound: dashed && pattern.round, dashCap: 'butt'};
    },
    shapeStyle() {
      const a = ctx.attrs;
      const stroke = a.lineStyle === 5 ? null : (ctx.palette[a.lineColour] ?? BLACK);
      const fill = a.fillStyle === 0 ? (ctx.palette[a.fillColour] ?? BLACK) : null;
      const fillRule = a.mode & 0x20 ? 'nonzero' : 'evenodd';
      const key = `${a.lineStyle === 5 ? -1 : a.lineColour}|${a.lineWidth}|${a.lineStyle}|${fill ? a.fillColour : -1}|${fillRule}`;
      if (key === lastStyle) return [];
      lastStyle = key;

      const pen = ctx.pen();
      return [{kind: 'style', stroke, fill, lineWidth: pen.width, lineStyle: a.lineStyle, dash: pen.dash, dashOffset: pen.dashOffset, dashRound: pen.dashRound, dashCap: pen.dashCap, fillRule}];
    },
    patternFill(area) {
      const a = ctx.attrs;
      if (a.fillStyle !== 15) return [];
      const fillRule = a.mode & 0x20 ? 'nonzero' : 'evenodd';
      if (a.pattern.type === 3) {
        // Corner marks: sizes are fixed numbers of 1/unitScale units, the spacings add to them.
        const u = 1 / ctx.unitScale;
        const marks = {across: 35 * u + a.pattern.spacing2, down: 35 * u + a.pattern.spacing, arm: 28 * u, width: 7 * u};
        return [{kind: 'pattern', marks, colour: ctx.palette[a.fillColour] ?? BLACK, area, fillRule}];
      }
      // A dash style's thickness in chart units, looked up by name.
      const styleWidth = (name: string): number | undefined => {
        const style = [...(options.lineStyles?.values() ?? [])].find((st) => st.name === name && st.kind === 'dash');
        const segment = style?.segments[0];
        return style && segment ? segment.width * lineStyleScale(style, ctx.unitScale, a.lineWidth) : undefined;
      };
      let angle = a.pattern.angle;
      if (angle < 0) while (angle <= -90) angle += 180;
      else while (angle >= 90) angle -= 180;
      if (a.pattern.type === 1) {
        // Stripes: lines of the black style "lgbldgb" (width b) and the white style
        // "lgbldgw" (width w), every 2b + 2w, ruled in up to four passes from the box corner: black
        // at b and 2b, then white at 2b + w/2 and 2b + w, a further b on for a positive angle. The
        // last pass is left out when w is under one unit. Each line gets the one-unit outline.
        const b = styleWidth('lgbldgb');
        const w = styleWidth('lgbldgw');
        if (b === undefined || w === undefined) return [];
        const period = Math.max(2 * b + 2 * w, 1);
        const turn = angle > 0 ? b : 0;
        const black = ctx.palette[0] ?? BLACK;
        const white = ctx.palette[1] ?? WHITE;
        const passes = [
          {offset: b, width: b, colour: black},
          {offset: 2 * b, width: b, colour: black},
          {offset: 2 * b + turn + w / 2, width: w, colour: white},
          {offset: 2 * b + turn + w, width: w, colour: white},
        ].slice(0, w < 1 ? 3 : 4);
        return passes.map((p) => ({kind: 'pattern', lines: {angle, period, width: p.width + OUTLINE, offset: p.offset}, colour: p.colour, area, fillRule}));
      }
      if (a.pattern.type !== 0) return [];
      // A hatch (pattern type 0) is drawn with the line style named "slash":
      // its thickness, plus the record's spacing, is the distance between lines.
      const thickness = styleWidth('slash');
      if (thickness === undefined) return [];
      const lines = {angle, period: Math.max(a.pattern.spacing, 1) + thickness, width: thickness + OUTLINE};
      return [{kind: 'pattern', lines, colour: ctx.palette[a.fillColour] ?? BLACK, area, fillRule}];
    },
    stroke(points, closed) {
      const sym = symbolLine();
      if (!sym) return [{kind: 'polyline', points, closed}];
      const out = stampCommands(sym, placeSymbols(points, closed, sym.style, sym.f, sym.picture.box.bottom - sym.picture.box.top));
      if (sym.placement.drawLine) out.push(plainPen(sym), {kind: 'polyline', points, closed: closed && points.length > 4});
      return out;
    },
    strokeArc(arc) {
      const sym = symbolLine();
      const stamps = sym && placeSymbolsOnArc(arc, sym.style, sym.f, sym.picture.box);
      if (!sym) return [arc];
      // An arc that isn't circular is flattened and walked as a polyline.
      if (!stamps) return ctx.stroke(flattenArc(arc), false);
      const out = stampCommands(sym, stamps);
      if (sym.placement.drawLine) out.push(plainPen(sym), arc);
      return out;
    },
    ellipse(shape) {
      // The ellipse is filled with no pen, then walks the symbols round it anticlockwise
      // from the top.
      const sym = symbolLine();
      const topX = Math.trunc((shape.x + shape.x + shape.width) / 2);
      const top: ArcShape = {x: shape.x, y: shape.y, width: shape.width, height: shape.height, startX: topX, startY: shape.y, endX: topX, endY: shape.y};
      if (!sym || ctx.attrs.lineStyle === 5) return [...ctx.patternFill(shape), shape];
      const stamps = placeSymbolsOnArc(top, sym.style, sym.f, sym.picture.box);
      const out: Command[] = ctx.patternFill(shape);
      if (ctx.attrs.fillStyle === 0) {
        out.push({kind: 'style', stroke: null}, shape);
        lastStyle = '';
      }
      // One that isn't a circle is flattened and walked as a polyline from the polygon's first point.
      if (!stamps) return [...out, ...ctx.stroke(flattenArc(top), false)];
      out.push(...stampCommands(sym, stamps));
      if (sym.placement.drawLine) out.push(plainPen(sym), {kind: 'arc', ...top});
      return out;
    },
  };

  interface SymbolLine {
    style: LineStyle;
    placement: SymbolPlacement;
    picture: SymbolPicture;
    /** Chart units per picture unit. */
    f: number;
    colour: Rgb;
  }

  /** The symbol style of the current pen, when the folder has its picture. */
  function symbolLine(): SymbolLine | undefined {
    const a = ctx.attrs;
    const style = options.lineStyles?.get(a.lineStyle);
    const placement = style?.kind === 'symbol' ? style.symbol : undefined;
    const picture = placement && options.symbols?.get(placement.picture);
    if (!style || !placement || !picture) return undefined;
    return {style, placement, picture, f: symbolScale(style, ctx.unitScale, picture.unitScale), colour: ctx.palette[a.lineColour] ?? BLACK};
  }

  /**
   * A symbol style draws a picture from the symbol file along the line instead of stroking
   * it, every pen and brush of the picture in the line colour.
   */
  function stampCommands(sym: SymbolLine, stamps: Stamp[]): Command[] {
    const {placement, picture, f, colour} = sym;
    const base = symbolBase(placement, picture.box);
    const out: Command[] = [];
    let run: number[] = [];
    let runSymbol = -1;
    const flush = () => {
      if (run.length > 0) out.push({kind: 'stamps', symbol: runSymbol, colour, transforms: new Float32Array(run)});
      run = [];
    };
    for (const stamp of stamps) {
      const m = stampMatrix(stamp, f, base);
      let key = placement.picture;
      let commands = picture.commands;
      if (stamp.cull) {
        // Whole parts of the picture are dropped, not clipped.
        const kept = picture.commands.map((c) => {
          const box = commandBox(c, m);
          return !box || boxesMeet(box, stamp.cull!);
        });
        if (kept.includes(false)) {
          commands = picture.commands.filter((_, i) => kept[i]);
          key += `|${kept.map((k) => (k ? 1 : 0)).join('')}`;
        }
      }
      let id = symbolIds.get(key);
      if (id === undefined) {
        id = symbolLists.push(commands) - 1;
        symbolIds.set(key, id);
      }
      if (id !== runSymbol) flush();
      runSymbol = id;
      run.push(...m);
    }
    flush();
    return out;
  }

  /** The plain pen some symbol styles also stroke the line with; the next record sets its own style again. */
  function plainPen(sym: SymbolLine): Command {
    lastStyle = '';
    return {kind: 'style', lineWidth: sym.placement.lineWidth * sym.f, dash: null};
  }

  const r = new Reader(bytes.subarray(0, end), start);
  const header = readPictureHeader(r, ctx);

  // Group bookkeeping: every record starts
  // from its level's base attributes; a group pushes its parent's level unless the group
  // is the parent's last record, and the level ends when its last record has been read.
  let level: GroupFrame = {remaining: header.children, base: {...ctx.attrs}, openGroups: 0};
  const stack: GroupFrame[] = [];
  const open: number[] = [];

  const commands: Command[] = [];
  const unknownTags = new Map<number, number>();
  while (r.offset < end) {
    const at = r.offset;
    ctx.attrs = {...level.base};
    try {
      const t0 = r.u8();
      const t1 = ctx.rev < 4 ? 0 : r.u8();
      const type = t0 & 0x1f;
      if (type === 0x0f) {
        const group = readGroup(r, ctx, t0, t1);
        const id = ctx.groupNames.push(group.name) - 1;
        // A group that is its parent's last record doesn't push: when it ends, the level
        // below the parent comes back directly and both groups close together.
        let openGroups = level.openGroups;
        if (level.remaining !== 1) {
          level.remaining--;
          stack.push(level);
          openGroups = open.length;
        }
        level = {remaining: group.children, base: {...ctx.attrs}, openGroups};
        open.push(id);
        commands.push({kind: 'group', id, begin: true});
        continue;
      }
      const hidden = (t0 & 0x80) !== 0;
      ctx.hidden = hidden;
      if (hidden) commands.push({kind: 'hidden', begin: true});
      if (SHAPE_TYPES.has(type)) {
        if (t0 & 0x40) {
          ctx.shapeMask = r.u8();
          shapeAttributes(r, ctx);
        }
        ctx.pad = ctx.attrs.lineStyle === 5 ? 0 : ctx.pen().width / 2;
        commands.push(...decodeShape(r, type, ctx));
        ctx.pad = 0;
      } else if (type === PATH_TYPE) {
        if (t0 & 0x40) {
          ctx.shapeMask = r.u8();
          shapeAttributes(r, ctx);
        }
        commands.push(...decodePath(r, ctx));
      } else if (type === RASTER_TYPE) {
        const raster = decodeRaster(r, ctx);
        if (raster) {
          commands.push(...raster);
        } else {
          commands.push({kind: 'unknown', tag: type, offset: at, length: r.offset - at});
          unknownTags.set(type, (unknownTags.get(type) ?? 0) + 1);
        }
      } else if (TEXT_TYPES.has(type)) {
        if (t0 & 0x40) {
          ctx.textMask = r.u8();
          textAttributes(r, ctx);
        }
        commands.push(...decodeText(r, type, ctx));
      } else {
        skipRecord(r, ctx, type, t0);
        commands.push({kind: 'unknown', tag: type, offset: at, length: r.offset - at});
        unknownTags.set(type, (unknownTags.get(type) ?? 0) + 1);
      }
      if (hidden) commands.push({kind: 'hidden', begin: false});
    } catch (e) {
      if (e instanceof TclFormatError) throw new TclFormatError(e.message.replace(/ \(at byte \d+\)$/, ''), at);
      throw e;
    }
    if (level.remaining === 1) {
      const parent = stack.pop();
      if (parent) {
        while (open.length > level.openGroups) commands.push({kind: 'group', id: open.pop()!, begin: false});
        level = parent;
      }
    } else {
      level.remaining--;
    }
  }
  while (open.length > 0) commands.push({kind: 'group', id: open.pop()!, begin: false});

  // Bounds: the box around the geometry, pen widths included. A picture is sized from
  // its content, text boxes included; those need real font metrics, so
  // render/bounds.ts adds them. The rectangle stored in the file is sometimes far too big
  // and is used only for a picture with no geometry.
  const bounds: Rect = minX > maxX ? {x: 0, y: 0, width: 0, height: 0} : {x: minX, y: minY, width: maxX - minX, height: maxY - minY};
  const georef = decodeGeoref(header.info);
  return {bounds: minX > maxX && header.rect ? header.rect : bounds, pictureCount, picture, commands, groupNames: ctx.groupNames, unknownTags, unitScale: ctx.unitScale, symbols: symbolLists, ...(georef && {georef})};
}

/** Names of the pictures in the directory, in order. */
export function readPictureNames(bytes: Uint8Array): string[] {
  const count = bytes.length < 6 ? 0 : bytes[4]! | (bytes[5]! << 8);
  const names: string[] = [];
  for (let k = 0; k < count; k++) {
    const at = k === 0 ? 6 : 14 + 12 * (k - 1);
    if (at + 8 > bytes.length) break;
    const raw = bytes.subarray(at, at + 8);
    const nul = raw.indexOf(0);
    names.push(latin1(nul < 0 ? raw : raw.subarray(0, nul)));
  }
  return names;
}

/** Reads `n` points as x,y pairs. */
export function readPoints(r: Reader, ctx: ParseContext, n: number): Float32Array {
  const out = new Float32Array(n * 2);
  for (let k = 0; k < n; k++) {
    const x = r.i16();
    const y = r.i16();
    ctx.touch(x, y);
    out[2 * k] = x;
    out[2 * k + 1] = y;
  }
  return out;
}

export function readCount(r: Reader): number {
  const n = r.i16();
  if (n < 0) throw new TclFormatError(`Negative count ${n}`, r.offset - 2);
  return n;
}

/** Picture header. */
function readPictureHeader(r: Reader, ctx: ParseContext): {rect?: Rect; children: number; info: InfoItem[]} {
  const p1 = r.u8();
  const p2 = p1 & 0x80 ? r.u8() : 0;
  if (p2 & 0x80) ctx.shapeMask = r.u8();
  if (p2 & 0x40) ctx.textMask = r.u8();
  if (p1 & 0x04) ctx.unitScale = r.f32() || 1;
  const paletteMode = p1 & 0x02 ? r.u8() : -1;
  if (p1 & 0x01) {
    if (paletteMode === 2) ctx.palette.length = 0;
    const n = r.u8();
    for (let k = 0; k < n; k++) {
      const b = r.u8();
      const g = r.u8();
      ctx.palette.push({r: r.u8(), g, b});
    }
  }
  let rect: Rect | undefined;
  if (p2 & 0x20) {
    const left = r.i16();
    const top = r.i16();
    const right = r.i16();
    const bottom = r.i16();
    rect = {x: left, y: top, width: right - left, height: bottom - top};
  }
  const info = p2 & 0x08 ? infoList(r) : [];
  shapeAttributes(r, ctx);
  textAttributes(r, ctx);
  return {rect, children: r.i16(), info};
}

/** Info list: u16 count, then per item u16 id, u16 length, bytes. */
function infoList(r: Reader): InfoItem[] {
  const n = r.u16();
  const items: InfoItem[] = [];
  for (let k = 0; k < n; k++) {
    const id = r.u16();
    items.push({id, bytes: r.bytes(readCount(r)).slice()});
  }
  return items;
}

/** Shape attribute block: updates `ctx.attrs` per mask A. */
function shapeAttributes(r: Reader, ctx: ParseContext): void {
  const a = ctx.shapeMask;
  const v = ctx.attrs;
  if (a & 0x80) v.lineColour = r.u8();
  if (a & 0x40) v.lineWidth = r.u16();
  if (a & 0x20) {
    const s = r.u8();
    v.lineStyle = (s & 0x7f) === 6 ? 0 : s & 0x7f;
    v.lineWidthScales = (s & 0x80) !== 0;
  }
  if (a & 0x10) v.fillColour = r.u8();
  if (a & 0x08) {
    v.fillStyle = r.u16();
    if (v.fillStyle === 15) {
      // Pattern block: a mask byte, then the fields it names. Like every
      // attribute, a field left out keeps the value of the record's level.
      const m = r.u8();
      const p = {...v.pattern};
      if (m & 0x80) p.type = r.u16();
      if (m & 0x40) r.skip(2);
      if (m & 0x20) r.skip(2);
      if (m & 0x10) p.angle = r.f32();
      if (m & 0x08) p.spacing = r.u16();
      if (m & 0x04) p.spacing2 = r.u16();
      if (m & 0x02) r.skip(4);
      v.pattern = p;
    }
  }
  if (a & 0x04) r.u8();
  if (a & 0x02) r.skip(4);
  if (a & 0x01) v.mode = r.u8();
}

/** Text attribute block: updates `ctx.attrs` per mask T. */
function textAttributes(r: Reader, ctx: ParseContext): void {
  const t = ctx.textMask;
  const v = ctx.attrs;
  const narrow = ctx.rev < 3;
  if (t & 0x80) v.textColour = r.u8();
  if (t & 0x40) v.textHeight = narrow ? (r.u8() << 24) >> 24 : r.i16();
  if (t & 0x20) v.textWidth = narrow ? (r.u8() << 24) >> 24 : r.u16();
  if (t & 0x10) v.textAlign = r.u8();
  if (t & 0x08) v.textFlags = r.u8();
  if (t & 0x04) v.font = r.u8();
  if (t & 0x02) v.textAngle = r.i16();
  if (t & 0x01) v.textMode = r.u8();
}

/** Walks a record that isn't decoded yet . */
function skipRecord(r: Reader, ctx: ParseContext, type: number, t0: number): void {
  const hasPrefix = (t0 & 0x40) !== 0;
  const shapePrefix = () => {
    if (hasPrefix) {
      ctx.shapeMask = r.u8();
      shapeAttributes(r, ctx);
    }
  };

  switch (type) {
    case 0x05: // square: x, y, side
      shapePrefix();
      readPoints(r, ctx, 1);
      r.i16();
      break;
    case 0x0b:
    case 0x0c: // chord and pie, order unconfirmed
      shapePrefix();
      readPoints(r, ctx, 4);
      break;
    case 0x15:
    case 0x16:
    case 0x17:
    case 0x18:
    case 0x19:
    case 0x1a: // curves
      shapePrefix();
      readPoints(r, ctx, readCount(r));
      break;
    case 0x11: {
      // raster file reference
      const f = r.u8();
      if (f & 0x01) r.skip(4);
      const nameLength = f & 0x02 ? r.u8() : 14;
      readPoints(r, ctx, 4);
      r.skip(nameLength);
      break;
    }
    default:
      throw new TclFormatError(`Unknown record type 0x${type.toString(16)}`, r.offset);
  }
}

/** Group record. Both masks reset before the group's own. */
function readGroup(r: Reader, ctx: ParseContext, t0: number, t1: number): {name: string; children: number} {
  ctx.shapeMask = 0;
  ctx.textMask = 0;
  if (ctx.rev === 5 && t1 & 0x80) r.u8();
  const g = t0 & 0x40 ? r.u8() : 0;
  if (g & 0x80) ctx.shapeMask = r.u8();
  if (g & 0x40) ctx.textMask = r.u8();
  if (g & 0x20) r.skip(8);
  const name = g & 0x10 ? latin1(r.bytes(r.u8())) : '';
  if (g & 0x08) infoList(r);
  if (g & 0x04) r.skip(8);
  if (g & 0x02 && r.u8() === 10) r.skip(4);
  shapeAttributes(r, ctx);
  textAttributes(r, ctx);
  return {name, children: r.i16()};
}
