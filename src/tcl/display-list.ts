// The renderer-facing output of the TCL parser: plain data, no DOM.

import type {Georef} from './georef.ts';

export type Rect = {x: number; y: number; width: number; height: number};
export type Rgb = {r: number; g: number; b: number};

/** One sub-path of a region. Polygon points are x,y pairs; an ellipse has its box as left, top, right, bottom. */
export interface RegionPart {
  /** How this part combines with the region so far (GDI CombineRgn); `copy` replaces it. */
  op: 'and' | 'or' | 'xor' | 'diff' | 'copy';
  shape: 'polygon' | 'ellipse';
  points: Float32Array;
}

export type Command =
  /** Stroked with the current stroke; never filled. Points are x,y pairs in chart units. */
  | {kind: 'polyline'; points: Float32Array; closed: boolean}
  /** Filled with the current fill and fill rule; never stroked. */
  | {kind: 'fill'; points: Float32Array}
  /** A region built from sub-paths, filled with the current fill; never stroked. */
  | {kind: 'region'; parts: RegionPart[]}
  /** An image stretched into the box. `rgba` is top-down, 4 bytes per pixel. */
  | {kind: 'raster'; x: number; y: number; width: number; height: number; pixelWidth: number; pixelHeight: number; rgba: Uint8ClampedArray}
  /** Ellipse inscribed in the box: filled with the current fill, then stroked. */
  | {kind: 'ellipse'; x: number; y: number; width: number; height: number}
  /**
   * Elliptical arc inscribed in the box, stroked only. It runs anticlockwise on screen from the
   * radial through the start point to the radial through the end point (GDI `Arc`); equal start
   * and end points mean the whole ellipse.
   */
  | {kind: 'arc'; x: number; y: number; width: number; height: number; startX: number; startY: number; endX: number; endY: number}
  /**
   * Text anchored at (x, y). `font` is a font id from the font list file; `size` is the
   * character height in chart units; `angle` is in degrees, anticlockwise on screen.
   */
  | {
      kind: 'text';
      x: number;
      y: number;
      text: string;
      font: number;
      size: number;
      angle: number;
      align: 'left' | 'center' | 'right';
      baseline: 'top' | 'alphabetic' | 'bottom';
      bold: boolean;
      italic: boolean;
      underline: boolean;
      color: Rgb;
    }
  /**
   * A symbol picture (`DisplayList.symbols[symbol]`) drawn once per transform, with every
   * pen and brush in `colour`. Each transform is six numbers in canvas order (a, b, c, d, e, f)
   * taking picture coordinates to chart coordinates.
   */
  | {kind: 'stamps'; symbol: number; colour: Rgb; transforms: Float32Array}
  /**
   * A pattern of `colour` clipped to `area`, one of:
   * - `lines`, a hatch: a line is the set of points p with p · (cos angle, sin angle) constant
   *   (y down the page), so `angle` is the direction the lines are stacked in; `period` is the
   *   distance between lines and `width` their thickness; `offset`, when given, is the first
   *   line's distance from the corner it is ruled from;
   * - `marks`, a grid of corner marks (pattern type 3): from each grid point one arm runs left
   *   and one up, `arm` long, drawn with a pen `width` wide; the points are `across` apart
   *   along a row and `down` apart between rows.
   */
  | ({
      kind: 'pattern';
      colour: Rgb;
      area: Extract<Command, {kind: 'fill' | 'ellipse' | 'region'}>;
      fillRule: 'evenodd' | 'nonzero';
    } & ({lines: {angle: number; period: number; width: number; offset?: number}} | {marks: {across: number; down: number; arm: number; width: number}}))
  /** Brackets a record the file marks hidden (tag bit 0x80); these aren't drawn by default. */
  | {kind: 'hidden'; begin: boolean}
  /** Sets drawing state; omitted fields keep their value. `null` means no stroke or no fill. */
  | {
      kind: 'style';
      stroke?: Rgb | null;
      fill?: Rgb | null;
      lineWidth?: number;
      /** The file's line-style number, for reference; `dash` is what to draw. */
      lineStyle?: number;
      /** Dash pattern (on, off, …) in chart units; null for a solid line. */
      dash?: number[] | null;
      dashOffset?: number;
      /** Round joins between dashes instead of mitred ones. */
      dashRound?: boolean;
      /** Dash ends: square for dash patterns, round for dotted lines (zero-length dashes). */
      dashCap?: 'butt' | 'round';
      fillRule?: 'evenodd' | 'nonzero';
    }
  | {kind: 'clip'; rect: Rect}
  | {kind: 'unclip'}
  /** `id` indexes `DisplayList.groupNames`. */
  | {kind: 'group'; id: number; begin: boolean}
  /** A record not decoded yet. `tag` is the record type (low five bits of the tag byte). */
  | {kind: 'unknown'; tag: number; offset: number; length: number};

export interface DisplayList {
  bounds: Rect;
  pictureCount: number;
  /** 1-based picture number. */
  picture: number;
  commands: Command[];
  /** Name of each group, by group id (order of appearance). */
  groupNames: string[];
  /** Record type → number of records of that type left undecoded. */
  unknownTags: Map<number, number>;
  /** The picture header's unit scale (1 when the header has none). */
  unitScale: number;
  /** Symbol pictures that `stamps` commands draw, by index. */
  symbols: Command[][];
  /** Where the chart's plan view is on the earth, for a georeferenced chart. */
  georef?: Georef;
}
