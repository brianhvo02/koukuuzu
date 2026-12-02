import {describe, expect, it} from 'vitest';
import {MORA_UNKNOWN} from '../nav/mora.ts';
import type {View} from '../render/view.ts';
import {boxOf} from './base.ts';
import {paintGround, type Ground} from './paint-ground.ts';
import type {MapColors} from './paint.ts';

// A Path2D stand-in for the Node test environment: paintGround builds the land, lakes and border
// paths with `new Path2D()`, so record the segments added to each.
class FakePath {
  segments = 0;
  moveTo(): void {
    this.segments++;
  }
  lineTo(): void {
    this.segments++;
  }
  closePath(): void {}
}
(globalThis as {Path2D?: unknown}).Path2D = FakePath;

/** A canvas context that records the drawing calls paintGround makes, with the style in force. */
function recorder() {
  const calls: {op: string; fill?: string; stroke?: string; alpha?: number; args: readonly unknown[]}[] = [];
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    globalAlpha: 1,
    imageSmoothingEnabled: false,
    textBaseline: '',
    textAlign: '',
    font: '',
    save(): void {},
    restore(): void {},
    setTransform(): void {},
    clip(): void {},
    fillRect(...args: unknown[]): void {
      calls.push({op: 'fillRect', fill: ctx.fillStyle, args});
    },
    fill(...args: unknown[]): void {
      calls.push({op: 'fill', fill: ctx.fillStyle, args});
    },
    stroke(...args: unknown[]): void {
      calls.push({op: 'stroke', stroke: ctx.strokeStyle, args});
    },
    drawImage(...args: unknown[]): void {
      calls.push({op: 'drawImage', alpha: ctx.globalAlpha, args});
    },
    measureText(t: string): {width: number} {
      return {width: t.length * 6};
    },
    fillText(...args: unknown[]): void {
      calls.push({op: 'fillText', fill: ctx.fillStyle, args});
    },
  };
  return {ctx: ctx as unknown as CanvasRenderingContext2D, calls};
}

const colors: MapColors = {
  paper: 'paper',
  ink: 'ink',
  pencil: 'pencil',
  selected: 'selected',
  vor: 'vor',
  ndb: 'ndb',
  classB: 'classB',
  classC: 'classC',
  specialUse: 'specialUse',
  sector: 'sector',
  obstacle: 'obstacle',
  hold: 'hold',
  msa: 'msa',
  procedure: 'procedure',
  flightLine: 'flightLine',
  sea: 'sea',
  land: 'land',
  border: 'border',
  mora: 'mora',
  font: 'sans-serif',
};

describe('paintGround with MORA data and no cultural or terrain layers', () => {
  it('draws the base ground: sea, land, the MORA shading, borders and a MORA figure', () => {
    const rings = (flat: number[]) => {
      const r = Float32Array.from(flat);
      return {rings: [r], boxes: [boxOf(r)]};
    };
    const grid = new Int16Array(360 * 180).fill(MORA_UNKNOWN);
    // The 1° square with its south-west corner at 0°N 0°E: 4,500 ft → a large "4" and a small "5".
    grid[90 * 360 + 180] = 45;
    const image = {width: 360, height: 180} as unknown as CanvasImageSource;
    const ground: Ground = {
      centre: {lat: 0, lon: 0},
      land: rings([-500, -500, 500, -500, 500, 500, -500, 500]),
      lakes: {rings: [], boxes: []},
      borders: rings([-500, 0, 500, 0]),
      relief: {image, grid},
    };
    const view = {scale: 2, offsetX: 100, offsetY: 100, dpr: 1, fitScale: 2} as View;
    const {ctx, calls} = recorder();
    paintGround(ctx, ground, view, colors, 400, 400);

    // The sea fills the whole canvas first.
    expect(calls.some((c) => c.op === 'fillRect' && c.fill === colors.sea)).toBe(true);
    // The land is filled, then shaded from the MORA grid image, and the borders stroked.
    expect(calls.some((c) => c.op === 'fill' && c.fill === colors.land)).toBe(true);
    expect(calls.some((c) => c.op === 'drawImage')).toBe(true);
    expect(calls.some((c) => c.op === 'stroke' && c.stroke === colors.border)).toBe(true);
    // The MORA figure for the on-screen square is drawn in the MORA colour.
    const figures = calls.filter((c) => c.op === 'fillText' && c.fill === colors.mora).map((c) => c.args[0]);
    expect(figures).toContain('4');
    expect(figures).toContain('5');
  });
});

describe('paintGround with tile layers', () => {
  const ground = (layers: Partial<Ground>): Ground => ({centre: {lat: 0, lon: 0}, land: {rings: [], boxes: []}, lakes: {rings: [], boxes: []}, borders: {rings: [], boxes: []}, ...layers});
  const view = {scale: 0.2, offsetX: 200, offsetY: 200, dpr: 1, fitScale: 0.2} as View;
  const tile = (name: string) => () => ({image: {width: 256, height: 256, name} as unknown as CanvasImageSource, crop: {x: 0, y: 0, size: 1}});
  const drawn = (calls: ReturnType<typeof recorder>['calls']) => calls.filter((c) => c.op === 'drawImage').map((c) => (c.args[0] as {name: string}).name);

  it('draws the satellite clouds over the background and under the radar', () => {
    const {ctx, calls} = recorder();
    paintGround(ctx, ground({mapbox: tile('mapbox'), clouds: tile('clouds'), radar: tile('radar')}), view, colors, 400, 400);
    const order = drawn(calls);
    expect(order).toContain('clouds');
    expect(order.lastIndexOf('mapbox')).toBeLessThan(order.indexOf('clouds'));
    expect(order.lastIndexOf('clouds')).toBeLessThan(order.indexOf('radar'));
    // The clouds carry their own alpha; the radar is drawn at 60%.
    const alphaOf = (name: string) => calls.find((c) => c.op === 'drawImage' && (c.args[0] as {name: string}).name === name)?.alpha;
    expect(alphaOf('clouds')).toBe(1);
    expect(alphaOf('radar')).toBe(0.6);
  });

  it('draws the same without clouds as before them', () => {
    const {ctx, calls} = recorder();
    paintGround(ctx, ground({mapbox: tile('mapbox'), radar: tile('radar')}), view, colors, 400, 400);
    expect(drawn(calls)).not.toContain('clouds');
    expect(drawn(calls)).toContain('radar');
  });
});
