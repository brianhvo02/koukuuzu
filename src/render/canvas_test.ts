import {afterEach, describe, expect, it, vi} from 'vitest';
import type {Command, DisplayList} from '../tcl/display-list.ts';
import {renderDisplayList, renderOverlay, type RenderOptions} from './canvas.ts';
import type {View} from './view.ts';

type Call = [string, ...unknown[]];

/** Records method calls and property sets on a fake 2D context. */
export function fakeContext(): {ctx: CanvasRenderingContext2D; calls: Call[]} {
  const calls: Call[] = [];
  const target: Record<string, unknown> = {canvas: {width: 100, height: 100}};
  const ctx = new Proxy(target, {
    get(t, key: string) {
      if (key in t) return t[key];
      return (...args: unknown[]) => {
        calls.push([key, ...args]);
      };
    },
    set(t, key: string, value) {
      t[key] = value;
      calls.push([`set:${key}`, value]);
      return true;
    },
  });
  return {ctx: ctx as unknown as CanvasRenderingContext2D, calls};
}

const view: View = {scale: 2, offsetX: 10, offsetY: 20, dpr: 1.5, fitScale: 2};
const opts: RenderOptions = {hiddenGroups: new Set(), showHidden: false, debugUnknown: false, fontFamily: () => 'sans-serif'};

function list(commands: Command[], symbols: Command[][] = []): DisplayList {
  return {bounds: {x: 0, y: 0, width: 10, height: 10}, pictureCount: 1, picture: 1, commands, groupNames: [], unknownTags: new Map(), unitScale: 1, symbols};
}

const drawn = (calls: Call[]) => calls.filter(([k]) => ['moveTo', 'lineTo', 'closePath', 'stroke', 'fill', 'fillText', 'fillRect', 'ellipse'].includes(k));

describe('renderDisplayList', () => {
  it('transform applies dpr * scale and offsets', () => {
    const {ctx, calls} = fakeContext();
    renderDisplayList(ctx, list([]), view, opts);
    const transforms = calls.filter(([k]) => k === 'setTransform');
    expect(transforms.at(-1)).toEqual(['setTransform', 3, 0, 0, 3, 15, 30]);
  });

  it('a view with scaleY stretches geometry but keeps text glyphs at the y scale', () => {
    // GDI's anisotropic mapping (what a printer uses) scales positions
    // by x and y separately, while a font follows the y scale and keeps its shape.
    const {ctx, calls} = fakeContext();
    const stretched: View = {scale: 2, scaleY: 3, offsetX: 10, offsetY: 20, dpr: 1, fitScale: 2};
    const t: Command = {kind: 'text', x: 7, y: 8, text: 'A', font: 0, size: 12, angle: 90, align: 'left', baseline: 'alphabetic', bold: false, italic: false, underline: false, color: {r: 0, g: 0, b: 0}};
    renderDisplayList(ctx, list([t]), stretched, opts);
    expect(calls.filter(([k]) => k === 'setTransform').at(-1)).toEqual(['setTransform', 2, 0, 0, 3, 10, 20]);
    const text = calls.slice(calls.findIndex(([k]) => k === 'translate'));
    expect(text.slice(0, 3).map(([k]) => k)).toEqual(['translate', 'scale', 'rotate']);
    expect(text[1]).toEqual(['scale', 1.5, 1]);
  });

  it('polyline issues moveTo/lineTo in order and closePath when closed', () => {
    const {ctx, calls} = fakeContext();
    const points = new Float32Array([0, 0, 5, 1, 9, 9]);
    renderDisplayList(ctx, list([{kind: 'polyline', points, closed: true}]), view, opts);
    const path = drawn(calls).filter(([k]) => k !== 'fillRect');
    expect(path).toEqual([['moveTo', 0, 0], ['lineTo', 5, 1], ['lineTo', 9, 9], ['closePath'], ['stroke']]);
  });

  it('open polyline has no closePath', () => {
    const {ctx, calls} = fakeContext();
    renderDisplayList(ctx, list([{kind: 'polyline', points: new Float32Array([0, 0, 1, 1]), closed: false}]), view, opts);
    expect(calls.some(([k]) => k === 'closePath')).toBe(false);
  });

  it('fill traces the polygon and fills it', () => {
    const {ctx, calls} = fakeContext();
    renderDisplayList(ctx, list([{kind: 'fill', points: new Float32Array([0, 0, 4, 0, 4, 4])}]), view, opts);
    const path = drawn(calls).filter(([k]) => k !== 'fillRect');
    expect(path).toEqual([['moveTo', 0, 0], ['lineTo', 4, 0], ['lineTo', 4, 4], ['closePath'], ['fill', 'evenodd']]);
  });

  it('style sets strokeStyle/lineWidth', () => {
    const {ctx, calls} = fakeContext();
    renderDisplayList(ctx, list([{kind: 'style', stroke: {r: 255, g: 0, b: 10}, fill: {r: 1, g: 2, b: 3}, lineWidth: 4}]), view, opts);
    expect(calls).toContainEqual(['set:strokeStyle', 'rgb(255 0 10)']);
    expect(calls).toContainEqual(['set:fillStyle', 'rgb(1 2 3)']);
    expect(calls).toContainEqual(['set:lineWidth', 4]);
    expect(calls.filter(([k]) => k === 'set:strokeStyle').at(-1)).toEqual(['set:strokeStyle', 'rgb(255 0 10)']);
  });

  const text = (over: Partial<Extract<Command, {kind: 'text'}>> = {}): Command => ({
    kind: 'text', x: 7, y: 8, text: 'KJFK', font: 3, size: 12, angle: 0,
    align: 'left', baseline: 'alphabetic', bold: false, italic: false, underline: false, color: {r: 1, g: 2, b: 3},
    ...over,
  });

  it('text uses the font family, weight, colour and alignment, and draws at the anchor', () => {
    const {ctx, calls} = fakeContext();
    const o = {...opts, fontFamily: (f: number) => `jepp-${f}`};
    renderDisplayList(ctx, list([text({align: 'center', bold: true, italic: true})]), view, o);
    expect(calls).toContainEqual(['set:font', 'italic 700 12px jepp-3']);
    expect(calls).toContainEqual(['set:textAlign', 'center']);
    expect(calls).toContainEqual(['set:textBaseline', 'alphabetic']);
    expect(calls).toContainEqual(['set:fillStyle', 'rgb(1 2 3)']);
    expect(calls).toContainEqual(['translate', 7, 8]);
    expect(calls).toContainEqual(['fillText', 'KJFK', 0, 0]);
  });

  it('regular text uses weight 500', () => {
    const {ctx, calls} = fakeContext();
    renderDisplayList(ctx, list([text()]), view, opts);
    expect(calls).toContainEqual(['set:font', '500 12px sans-serif']);
  });

  it('a positive text angle rotates anticlockwise on screen', () => {
    const {ctx, calls} = fakeContext();
    renderDisplayList(ctx, list([text({angle: 90})]), view, opts);
    expect(calls.find(([k]) => k === 'rotate')![1]).toBeCloseTo(-Math.PI / 2);
  });

  it('text does not disturb the fill colour of later shapes', () => {
    const {ctx, calls} = fakeContext();
    renderDisplayList(ctx, list([{kind: 'style', fill: {r: 9, g: 9, b: 9}}, text(), {kind: 'fill', points: new Float32Array([0, 0, 4, 0, 4, 4])}]), view, opts);
    const fills = calls.filter(([k]) => k === 'set:fillStyle' || k === 'fill' || k === 'restore');
    const beforeFill = fills.slice(0, fills.findIndex(([k]) => k === 'fill'));
    // the text's colour is set inside save/restore, so the shape fill colour is back before fill()
    expect(beforeFill.map(([k]) => k).lastIndexOf('restore')).toBeGreaterThan(beforeFill.findLastIndex(([k, v]) => k === 'set:fillStyle' && v === 'rgb(1 2 3)'));
  });

  it('hidden records are skipped unless showHidden', () => {
    const cmds: Command[] = [{kind: 'hidden', begin: true}, text({text: 'OVERLAY'}), {kind: 'hidden', begin: false}, text({text: 'SHOWN'})];
    const off = fakeContext();
    renderDisplayList(off.ctx, list(cmds), view, opts);
    expect(off.calls.filter(([k]) => k === 'fillText').map(([, t]) => t)).toEqual(['SHOWN']);
    const on = fakeContext();
    renderDisplayList(on.ctx, list(cmds), view, {...opts, showHidden: true});
    expect(on.calls.filter(([k]) => k === 'fillText').map(([, t]) => t)).toEqual(['OVERLAY', 'SHOWN']);
  });

  it('commands between group begin/end of a hidden group are not drawn', () => {
    const {ctx, calls} = fakeContext();
    const line = (x: number): Command => ({kind: 'polyline', points: new Float32Array([x, 0, x, 1]), closed: false});
    renderDisplayList(
      ctx,
      list([
        {kind: 'group', id: 5, begin: true},
        line(1),
        {kind: 'group', id: 6, begin: true},
        line(2),
        {kind: 'group', id: 6, begin: false},
        {kind: 'group', id: 5, begin: false},
        line(3),
      ]),
      view,
      {...opts, hiddenGroups: new Set([5])},
    );
    expect(drawn(calls).filter(([k]) => k === 'moveTo')).toEqual([['moveTo', 3, 0]]);
  });

  it('unknown draws nothing unless debugUnknown', () => {
    const cmds: Command[] = [
      {kind: 'polyline', points: new Float32Array([0, 0, 40, 50]), closed: false},
      {kind: 'unknown', tag: 2, offset: 18, length: 10},
    ];
    const off = fakeContext();
    renderDisplayList(off.ctx, list(cmds), view, opts);
    const rects = (c: Call[]) => c.filter(([k]) => k === 'fillRect').slice(1); // first is the page background
    expect(rects(off.calls)).toEqual([]);

    const on = fakeContext();
    renderDisplayList(on.ctx, list(cmds), view, {...opts, debugUnknown: true});
    // 6 CSS px square centred on the last point; at scale 2 that is 3 chart units
    expect(rects(on.calls)).toEqual([['fillRect', 38.5, 48.5, 3, 3]]);
    expect(on.calls).toContainEqual(['set:fillStyle', 'magenta']);
  });

  it('clip saves and clips; unclip restores and re-applies the current style', () => {
    const {ctx, calls} = fakeContext();
    renderDisplayList(
      ctx,
      list([
        {kind: 'clip', rect: {x: 1, y: 2, width: 3, height: 4}},
        {kind: 'style', stroke: {r: 9, g: 9, b: 9}},
        {kind: 'unclip'},
      ]),
      view,
      opts,
    );
    const keys = calls.map(([k]) => k);
    expect(calls).toContainEqual(['rect', 1, 2, 3, 4]);
    expect(keys.indexOf('clip')).toBeGreaterThan(keys.indexOf('rect'));
    const unclipRestore = keys.indexOf('restore', keys.indexOf('clip'));
    const afterRestore = calls.slice(unclipRestore, keys.lastIndexOf('restore'));
    expect(afterRestore).toContainEqual(['set:strokeStyle', 'rgb(9 9 9)']);
  });

  it('a dashed style sets the dash pattern with butt caps, and a later solid style clears it', () => {
    const {ctx, calls} = fakeContext();
    renderDisplayList(ctx, list([{kind: 'style', lineWidth: 4, dash: [10, 5], dashOffset: -3}, {kind: 'style', dash: null}]), view, opts);
    const dashes = calls.filter(([k]) => k === 'setLineDash' || k === 'set:lineDashOffset' || k === 'set:lineCap');
    expect(dashes).toContainEqual(['setLineDash', [10, 5]]);
    expect(dashes).toContainEqual(['set:lineDashOffset', -3]);
    expect(dashes).toContainEqual(['set:lineCap', 'butt']);
    expect(dashes.at(-1)).toEqual(['set:lineCap', 'round']);
    expect(dashes).toContainEqual(['setLineDash', []]);
  });

  it('a dotted style draws round-capped zero-length dashes', () => {
    const {ctx, calls} = fakeContext();
    renderDisplayList(ctx, list([{kind: 'style', lineWidth: 5, dash: [0, 7.5], dashOffset: -3.5, dashCap: 'round'}]), view, opts);
    expect(calls).toContainEqual(['setLineDash', [0, 7.5]]);
    expect(calls.filter(([k]) => k === 'set:lineCap').at(-1)).toEqual(['set:lineCap', 'round']);
  });

  it('fill uses the current fill rule', () => {
    const {ctx, calls} = fakeContext();
    renderDisplayList(ctx, list([{kind: 'style', fillRule: 'nonzero'}, {kind: 'fill', points: new Float32Array([0, 0, 4, 0, 4, 4])}]), view, opts);
    expect(calls).toContainEqual(['fill', 'nonzero']);
  });

  it('a null stroke or fill suppresses the stroke or the fill', () => {
    const {ctx, calls} = fakeContext();
    renderDisplayList(
      ctx,
      list([
        {kind: 'style', stroke: null, fill: null},
        {kind: 'polyline', points: new Float32Array([0, 0, 1, 1]), closed: false},
        {kind: 'fill', points: new Float32Array([0, 0, 4, 0, 4, 4])},
        {kind: 'ellipse', x: 0, y: 0, width: 4, height: 4},
      ]),
      view,
      opts,
    );
    expect(calls.filter(([k]) => k === 'stroke' || k === 'fill')).toEqual([]);
  });

  it('line width never drops below one device pixel', () => {
    const {ctx, calls} = fakeContext();
    renderDisplayList(ctx, list([{kind: 'style', lineWidth: 0.1}]), view, opts);
    // view: scale 2, dpr 1.5 → one device pixel is 1/3 chart unit
    expect(calls.filter(([k]) => k === 'set:lineWidth').at(-1)![1]).toBeCloseTo(1 / 3);
  });

  it('ellipse fills, then strokes, an ellipse inscribed in its box', () => {
    const {ctx, calls} = fakeContext();
    renderDisplayList(ctx, list([{kind: 'style', fill: {r: 1, g: 2, b: 3}}, {kind: 'ellipse', x: 10, y: 20, width: 6, height: 4}]), view, opts);
    expect(calls).toContainEqual(['ellipse', 13, 22, 3, 2, 0, 0, Math.PI * 2]);
    const order = calls.map(([k]) => k).filter((k) => k === 'fill' || k === 'stroke');
    expect(order).toEqual(['fill', 'stroke']);
  });

  it('arc runs anticlockwise on screen from the start radial to the end radial', () => {
    const {ctx, calls} = fakeContext();
    // Circle of radius 5 centred (5,5); start due east, end due north (y grows down).
    renderDisplayList(ctx, list([{kind: 'arc', x: 0, y: 0, width: 10, height: 10, startX: 10, startY: 5, endX: 5, endY: 0}]), view, opts);
    const call = calls.find(([k]) => k === 'ellipse')!;
    expect(call.slice(1, 6)).toEqual([5, 5, 5, 5, 0]);
    expect(call[6]).toBeCloseTo(0);
    expect(call[7]).toBeCloseTo(-Math.PI / 2);
    expect(call[8]).toBe(true);
    expect(calls.some(([k]) => k === 'fill')).toBe(false);
  });

  it('an arc with equal start and end points is the whole ellipse', () => {
    const {ctx, calls} = fakeContext();
    renderDisplayList(ctx, list([{kind: 'arc', x: 0, y: 0, width: 10, height: 6, startX: 3, startY: 3, endX: 3, endY: 3}]), view, opts);
    expect(calls).toContainEqual(['ellipse', 5, 3, 5, 3, 0, 0, Math.PI * 2]);
  });

  it('region fills its sub-paths as one even-odd path, so XOR parts cut holes', () => {
    const {ctx, calls} = fakeContext();
    renderDisplayList(
      ctx,
      list([
        {
          kind: 'region',
          parts: [
            {op: 'copy', shape: 'polygon', points: new Float32Array([0, 0, 10, 0, 10, 10])},
            {op: 'xor', shape: 'ellipse', points: new Float32Array([2, 2, 6, 4])},
          ],
        },
      ]),
      view,
      opts,
    );
    const path = calls.filter(([k]) => ['beginPath', 'moveTo', 'lineTo', 'closePath', 'ellipse', 'fill', 'stroke'].includes(k));
    expect(path).toEqual([
      ['beginPath'], ['moveTo', 0, 0], ['lineTo', 10, 0], ['lineTo', 10, 10], ['closePath'],
      ['moveTo', 6, 3], ['ellipse', 4, 3, 2, 1, 0, 0, Math.PI * 2], ['closePath'],
      ['fill', 'evenodd'],
    ]);
  });

  it('a copy part discards the parts before it', () => {
    const {ctx, calls} = fakeContext();
    const tri = (x: number) => new Float32Array([x, 0, x + 1, 0, x + 1, 1]);
    renderDisplayList(
      ctx,
      list([{kind: 'region', parts: [{op: 'copy', shape: 'polygon', points: tri(0)}, {op: 'copy', shape: 'polygon', points: tri(50)}]}]),
      view,
      opts,
    );
    expect(calls.filter(([k]) => k === 'moveTo')).toEqual([['moveTo', 50, 0]]);
  });

  describe('raster', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('draws the image stretched into its box, building the bitmap once', () => {
      const puts: unknown[] = [];
      class FakeOffscreen {
        width: number;
        height: number;
        constructor(w: number, h: number) {
          this.width = w;
          this.height = h;
        }
        getContext() {
          return {putImageData: (...a: unknown[]) => puts.push(a)};
        }
      }
      class FakeImageData {
        data: Uint8ClampedArray;
        constructor(data: Uint8ClampedArray) {
          this.data = data;
        }
      }
      vi.stubGlobal('OffscreenCanvas', FakeOffscreen);
      vi.stubGlobal('ImageData', FakeImageData);
      const cmd: Command = {kind: 'raster', x: 10, y: 20, width: 100, height: 50, pixelWidth: 2, pixelHeight: 1, rgba: new Uint8ClampedArray(8)};
      const {ctx, calls} = fakeContext();
      renderDisplayList(ctx, list([cmd]), view, opts);
      renderDisplayList(ctx, list([cmd]), view, opts);
      const draws = calls.filter(([k]) => k === 'drawImage');
      expect(draws).toHaveLength(2);
      expect(draws[0]!.slice(2)).toEqual([10, 20, 100, 50]);
      expect(draws[0]![1]).toBeInstanceOf(FakeOffscreen);
      expect(puts).toHaveLength(1);
    });

    it('is skipped where OffscreenCanvas is missing', () => {
      const cmd: Command = {kind: 'raster', x: 0, y: 0, width: 1, height: 1, pixelWidth: 1, pixelHeight: 1, rgba: new Uint8ClampedArray(4)};
      const {ctx, calls} = fakeContext();
      renderDisplayList(ctx, list([cmd]), view, opts);
      expect(calls.some(([k]) => k === 'drawImage')).toBe(false);
    });
  });

  it('stamps draw the symbol once per transform, in the stamp colour whatever the symbol says', () => {
    const {ctx, calls} = fakeContext();
    const symbol: Command[] = [
      {kind: 'style', stroke: {r: 0, g: 0, b: 0}, fill: {r: 0, g: 0, b: 0}, lineWidth: 1},
      {kind: 'fill', points: new Float32Array([0, 0, 10, 0, 5, 8])},
    ];
    const red = {r: 255, g: 0, b: 0};
    const stamps: Command = {kind: 'stamps', symbol: 0, colour: red, transforms: new Float32Array([0.5, 0, 0, 0.5, 40, 0, 0, 0.5, -0.5, 0, 40, 40])};
    renderDisplayList(ctx, list([stamps], [symbol]), view, opts);
    expect(calls.filter(([k]) => k === 'transform')).toEqual([['transform', 0.5, 0, 0, 0.5, 40, 0], ['transform', 0, 0.5, -0.5, 0, 40, 40]]);
    expect(calls.filter(([k]) => k === 'fill')).toHaveLength(2);
    const from = calls.findIndex(([k]) => k === 'transform');
    const styles = calls.slice(from).filter(([k]) => k === 'set:fillStyle' || k === 'set:strokeStyle');
    expect(styles.length).toBeGreaterThan(0);
    expect(new Set(styles.map(([, v]) => v))).toEqual(new Set(['rgb(255 0 0)']));
    // Every symbol is drawn inside its own save/restore, so the chart's state comes back.
    const all = calls.map(([k]) => k);
    expect(all.filter((k) => k === 'save')).toHaveLength(3);
    expect(all.filter((k) => k === 'restore')).toHaveLength(3);
  });

  it('a symbol keeps a hollow fill hollow, and its pen is never thinner than a device pixel', () => {
    const {ctx, calls} = fakeContext();
    const symbol: Command[] = [
      {kind: 'style', stroke: {r: 0, g: 0, b: 0}, fill: null, lineWidth: 1},
      {kind: 'fill', points: new Float32Array([0, 0, 10, 0, 5, 8])},
      {kind: 'polyline', points: new Float32Array([0, 0, 10, 0]), closed: false},
    ];
    const stamps: Command = {kind: 'stamps', symbol: 0, colour: {r: 255, g: 0, b: 0}, transforms: new Float32Array([0.25, 0, 0, 0.25, 0, 0])};
    renderDisplayList(ctx, list([stamps], [symbol]), view, opts);
    expect(calls.some(([k]) => k === 'fill')).toBe(false);
    expect(calls.some(([k]) => k === 'stroke')).toBe(true);
    // View scale 3 device px per unit, symbol scale 0.25: one device pixel is 1 / 0.75 symbol units.
    const widths = calls.slice(calls.findIndex(([k]) => k === 'transform')).filter(([k]) => k === 'set:lineWidth').map(([, v]) => v as number);
    expect(widths.at(-1)).toBeCloseTo(1 / 0.75, 6);
  });

  it('stamps of a symbol the list does not have draw nothing', () => {
    const {ctx, calls} = fakeContext();
    renderDisplayList(ctx, list([{kind: 'stamps', symbol: 3, colour: {r: 0, g: 0, b: 0}, transforms: new Float32Array([1, 0, 0, 1, 0, 0])}]), view, opts);
    expect(calls.some(([k]) => k === 'transform')).toBe(false);
  });

  it('a pattern clips to its area and rules evenly spaced lines across it', () => {
    const {ctx, calls} = fakeContext();
    const area: Command = {kind: 'fill', points: new Float32Array([10, 20, 110, 20, 110, 70, 10, 70])};
    const pattern: Command = {kind: 'pattern', lines: {angle: 55, period: 8, width: 5}, colour: {r: 104, g: 104, b: 104}, area, fillRule: 'evenodd'};
    renderDisplayList(ctx, list([pattern]), view, opts);
    const names = calls.map(([k]) => k);
    expect(names.indexOf('clip')).toBeGreaterThan(names.indexOf('save'));
    expect(calls.find(([k]) => k === 'clip')).toEqual(['clip', 'evenodd']);
    const from = names.indexOf('clip');
    expect(calls.slice(from).find(([k]) => k === 'set:strokeStyle')).toEqual(['set:strokeStyle', 'rgb(104 104 104)']);
    expect(calls.slice(from).find(([k]) => k === 'set:lineWidth')).toEqual(['set:lineWidth', 5]);
    // Every line is p · (cos 55°, sin 55°) = c, with c stepping by the period from the
    // top-left corner of the area's box, far enough to cover the whole box.
    const nx = Math.cos((55 * Math.PI) / 180);
    const ny = Math.sin((55 * Math.PI) / 180);
    const moves = calls.slice(from).filter(([k]) => k === 'moveTo') as [string, number, number][];
    const ends = calls.slice(from).filter(([k]) => k === 'lineTo') as [string, number, number][];
    const cs = moves.map(([, x, y]) => (x - 10) * nx + (y - 20) * ny);
    cs.forEach((c, i) => {
      expect(c).toBeCloseTo(cs[0]! + i * 8, 6);
      expect((ends[i]![1] - 10) * nx + (ends[i]![2] - 20) * ny).toBeCloseTo(c, 6);
    });
    expect(cs[0]!).toBeLessThanOrEqual(8);
    expect(cs.at(-1)!).toBeGreaterThanOrEqual(100 * nx + 50 * ny - 8);
    // Each line reaches across the whole box.
    const [, x0, y0] = moves[3]!;
    const [, x1, y1] = ends[3]!;
    expect(Math.hypot(x1 - x0, y1 - y0)).toBeGreaterThanOrEqual(Math.hypot(100, 50));
    expect(names.filter((k) => k === 'save').length).toBe(names.filter((k) => k === 'restore').length);
  });

  it('text under 3 device pixels tall is a one-pixel line across the middle of its box, as GDI greeks it', () => {
    const {ctx, calls} = fakeContext();
    (ctx as unknown as {measureText: () => {width: number}}).measureText = () => ({width: 40});
    const text = (size: number, align: 'left' | 'center' = 'left'): Command => ({kind: 'text', x: 50, y: 60, text: 'TINY', font: 0, size, angle: 0, align, baseline: 'alphabetic', bold: false, italic: false, underline: false, color: {r: 0, g: 0, b: 255}});
    // The view draws 3 device pixels per unit: 0.8 units is 2.4 px, greeked; 1 unit is 3 px, drawn.
    renderDisplayList(ctx, list([text(0.8), text(0.8, 'center'), text(1)]), view, opts);
    expect(calls.filter(([k]) => k === 'fillText')).toEqual([['fillText', 'TINY', 0, 0]]);
    const from = calls.findIndex(([k]) => k === 'set:font');
    const lines = calls.slice(from).filter(([k]) => k === 'moveTo' || k === 'lineTo');
    // The box's middle is 3/10 of its height above the baseline (anchor 4/5 down a box as tall as the text).
    const mid = -0.3 * 0.8;
    expect(lines).toEqual([['moveTo', 0, mid], ['lineTo', 40, mid], ['moveTo', -20, mid], ['lineTo', 20, mid]]);
    expect(calls.slice(from).find(([k]) => k === 'set:strokeStyle')).toEqual(['set:strokeStyle', 'rgb(0 0 255)']);
    expect(calls.slice(from).find(([k]) => k === 'set:lineWidth')).toEqual(['set:lineWidth', 1 / 3]);
  });

  it('greeking is judged in the pixels of the device being imitated when greekScale says how many there are per canvas pixel', () => {
    const {ctx, calls} = fakeContext();
    (ctx as unknown as {measureText: () => {width: number}}).measureText = () => ({width: 40});
    const tiny: Command = {kind: 'text', x: 50, y: 60, text: 'TINY', font: 0, size: 0.8, angle: 0, align: 'left', baseline: 'alphabetic', bold: false, italic: false, underline: false, color: {r: 0, g: 0, b: 0}};
    // 2.4 canvas pixels stand for 9.6 pixels of a 600-dpi printer drawn at 150 dpi: not greeked.
    renderDisplayList(ctx, list([tiny]), view, {...opts, greekScale: 4});
    expect(calls.filter(([k]) => k === 'fillText')).toEqual([['fillText', 'TINY', 0, 0]]);
  });

  it('with a page box, the canvas is painted the surround colour and only the page white, under the chart', () => {
    const {ctx, calls} = fakeContext();
    renderDisplayList(ctx, list([]), view, {...opts, page: {rect: {x: 5, y: 6, width: 30, height: 40}, surround: '#d8dfe5'}});
    const fills = calls.filter(([k]) => k === 'fillRect' || k === 'set:fillStyle');
    expect(fills.slice(0, 4)).toEqual([['set:fillStyle', '#d8dfe5'], ['fillRect', 0, 0, 100, 100], ['set:fillStyle', 'white'], ['fillRect', 5, 6, 30, 40]]);
    // The page is drawn in chart units, after the view transform is set.
    // A sheet of paper: a soft shadow under the page only, cleared before the chart is drawn.
    const pageFill = calls.findIndex(([k, x]) => k === 'fillRect' && x === 5);
    const blur = calls.findIndex(([k, v]) => k === 'set:shadowBlur' && (v as number) > 0);
    expect(blur).toBeGreaterThan(-1);
    expect(blur).toBeLessThan(pageFill);
    expect(calls.slice(pageFill).findIndex(([k]) => k === 'restore')).toBeGreaterThan(-1);
    const viewTransform = calls.findIndex(([k, a]) => k === 'setTransform' && a === 3);
    expect(viewTransform).toBeGreaterThan(-1);
    expect(viewTransform).toBeLessThan(calls.findIndex(([k, x]) => k === 'fillRect' && x === 5));
  });

  it('textScaleX squeezes text along its own baseline, after its turn, as a printer with uneven x and y resolution does', () => {
    const {ctx, calls} = fakeContext();
    const text: Command = {kind: 'text', x: 50, y: 60, text: 'ABC', font: 0, size: 12, angle: 90, align: 'left', baseline: 'alphabetic', bold: false, italic: false, underline: false, color: {r: 0, g: 0, b: 0}};
    renderDisplayList(ctx, list([text]), view, {...opts, textScaleX: 0.9981});
    const from = calls.findIndex(([k]) => k === 'rotate');
    expect(from).toBeGreaterThan(-1);
    const scale = calls.findIndex(([k, x, y]) => k === 'scale' && x === 0.9981 && y === 1);
    expect(scale).toBeGreaterThan(from);
    expect(scale).toBeLessThan(calls.findIndex(([k]) => k === 'fillText'));
  });

  it('without textScaleX text is not rescaled', () => {
    const {ctx, calls} = fakeContext();
    const text: Command = {kind: 'text', x: 50, y: 60, text: 'ABC', font: 0, size: 12, angle: 0, align: 'left', baseline: 'alphabetic', bold: false, italic: false, underline: false, color: {r: 0, g: 0, b: 0}};
    renderDisplayList(ctx, list([text]), view, opts);
    expect(calls.some(([k]) => k === 'scale')).toBe(false);
  });

  it('glyphGrid lays text out a character at a time, each advance rounded to whole pixels of the device imitated', () => {
    const {ctx, calls} = fakeContext();
    (ctx as unknown as {measureText: () => {width: number}}).measureText = () => ({width: 7.3});
    const text = (align: 'left' | 'center'): Command => ({kind: 'text', x: 50, y: 60, text: 'ABC', font: 0, size: 12, angle: 0, align, baseline: 'alphabetic', bold: false, italic: false, underline: false, color: {r: 0, g: 0, b: 0}});
    // 2 device pixels per chart unit: 7.3 units is 14.6 px, rounded to 15, so each advance is 7.5 units.
    renderDisplayList(ctx, list([text('left'), text('center')]), view, {...opts, glyphGrid: 2});
    const glyphs = calls.filter(([k]) => k === 'fillText');
    expect(glyphs).toEqual([
      ['fillText', 'A', 0, 0], ['fillText', 'B', 7.5, 0], ['fillText', 'C', 15, 0],
      ['fillText', 'A', -11.25, 0], ['fillText', 'B', -3.75, 0], ['fillText', 'C', 3.75, 0],
    ]);
  });

  it('glyphGrid rounds the advance at the squeezed width when textScaleX is set too', () => {
    const {ctx, calls} = fakeContext();
    (ctx as unknown as {measureText: () => {width: number}}).measureText = () => ({width: 7.3});
    const text: Command = {kind: 'text', x: 50, y: 60, text: 'AB', font: 0, size: 12, angle: 0, align: 'left', baseline: 'alphabetic', bold: false, italic: false, underline: false, color: {r: 0, g: 0, b: 0}};
    // 7.3 units at half width on a 2-px grid is 7.3 px, rounded to 7: 7 units in the squeezed space.
    renderDisplayList(ctx, list([text]), view, {...opts, glyphGrid: 2, textScaleX: 0.5});
    expect(calls.filter(([k]) => k === 'fillText')).toEqual([['fillText', 'A', 0, 0], ['fillText', 'B', 7, 0]]);
  });

  it('a corner-mark pattern draws a mark at each grid point inside the box, arms left and up', () => {
    const {ctx, calls} = fakeContext();
    const area: Command = {kind: 'fill', points: new Float32Array([10, 20, 110, 20, 110, 70, 10, 70])};
    const pattern: Command = {kind: 'pattern', marks: {across: 23.5, down: 21.5, arm: 14, width: 3.5}, colour: {r: 0, g: 0, b: 255}, area, fillRule: 'nonzero'};
    renderDisplayList(ctx, list([pattern]), view, opts);
    const from = calls.findIndex(([k]) => k === 'clip');
    expect(calls[from]).toEqual(['clip', 'nonzero']);
    expect(calls.slice(from).find(([k]) => k === 'set:strokeStyle')).toEqual(['set:strokeStyle', 'rgb(0 0 255)']);
    expect(calls.slice(from).find(([k]) => k === 'set:lineWidth')).toEqual(['set:lineWidth', 3.5]);
    // Columns from left + across while x ≤ right; rows from top + down + arm while y ≤ bottom: one row at y 55.5.
    const path = calls.slice(from).filter(([k]) => k === 'moveTo' || k === 'lineTo');
    const expected = [33.5, 57, 80.5, 104].flatMap((x) => [['moveTo', x - 14, 55.5], ['lineTo', x, 55.5], ['lineTo', x, 41.5]]);
    expect(path).toEqual(expected);
    expect(calls.slice(from).some(([k]) => k === 'stroke')).toBe(true);
  });

  it('a hatch with an offset puts its first line that far from the corner instead of half a period', () => {
    const {ctx, calls} = fakeContext();
    const area: Command = {kind: 'fill', points: new Float32Array([10, 20, 110, 20, 110, 70, 10, 70])};
    renderDisplayList(ctx, list([{kind: 'pattern', lines: {angle: 0, period: 8, width: 2, offset: 3}, colour: {r: 0, g: 0, b: 0}, area, fillRule: 'evenodd'}]), view, opts);
    const from = calls.findIndex(([k]) => k === 'clip');
    const xs = (calls.slice(from).filter(([k]) => k === 'moveTo') as [string, number, number][]).map(([, x]) => x);
    expect(xs.slice(0, 3)).toEqual([13, 21, 29]);
  });

  it('a pattern leaning the other way is ruled from the top-right corner', () => {
    const {ctx, calls} = fakeContext();
    const area: Command = {kind: 'ellipse', x: 10, y: 20, width: 100, height: 50};
    renderDisplayList(ctx, list([{kind: 'pattern', lines: {angle: -35, period: 8, width: 5}, colour: {r: 0, g: 0, b: 0}, area, fillRule: 'nonzero'}]), view, opts);
    const from = calls.findIndex(([k]) => k === 'clip');
    const nx = Math.cos((-35 * Math.PI) / 180);
    const ny = Math.sin((-35 * Math.PI) / 180);
    const moves = calls.slice(from).filter(([k]) => k === 'moveTo') as [string, number, number][];
    // Distances are measured back from the corner (110, 20).
    const cs = moves.map(([, x, y]) => -((x - 110) * nx + (y - 20) * ny));
    cs.forEach((c, i) => expect(c).toBeCloseTo(cs[0]! + i * 8, 6));
    expect(cs[0]!).toBeGreaterThanOrEqual(0);
    expect(cs[0]!).toBeLessThanOrEqual(8);
  });
});

describe('renderOverlay', () => {
  it("draws through the matrix (times dpr), on white, clipped to the plan view with the insets cut out, and leaves the canvas around it alone", () => {
    const {ctx, calls} = fakeContext();
    const line: Command = {kind: 'polyline', points: new Float32Array([1, 1, 5, 5]), closed: false};
    renderOverlay(ctx, list([line]), [2, 0.1, -0.1, 2, 30, 40], 1.5, {x: 0, y: 0, width: 8, height: 6}, [{x: 6, y: 0, width: 2, height: 2}], opts);
    expect(calls.find(([k]) => k === 'setTransform')).toEqual(['setTransform', 3, expect.closeTo(0.15, 9), expect.closeTo(-0.15, 9), 3, 45, 60]);
    // No full-canvas clear: the map underneath stays.
    expect(calls.some(([k, ...args]) => k === 'fillRect' && args[2] === 100)).toBe(false);
    expect(calls.filter(([k]) => k === 'rect').map(([, ...args]) => args)).toEqual([
      [0, 0, 8, 6],
      [6, 0, 2, 2],
    ]);
    expect(calls).toContainEqual(['clip', 'evenodd']);
    expect(calls).toContainEqual(['fillRect', 0, 0, 8, 6]);
    expect(drawn(calls).some(([k, ...args]) => k === 'lineTo' && args[0] === 5)).toBe(true);
  });

  it('with no cut boxes clips to the plan view only, so content inside a would-be inset draws (insets shown)', () => {
    const {ctx, calls} = fakeContext();
    // A line that runs into the top-right corner, where the cut box sat in the test above.
    const line: Command = {kind: 'polyline', points: new Float32Array([1, 1, 7, 1]), closed: false};
    renderOverlay(ctx, list([line]), [2, 0.1, -0.1, 2, 30, 40], 1.5, {x: 0, y: 0, width: 8, height: 6}, [], opts);
    // Only the plan rect is clipped — no inset holes.
    expect(calls.filter(([k]) => k === 'rect').map(([, ...args]) => args)).toEqual([[0, 0, 8, 6]]);
    expect(calls).toContainEqual(['clip', 'evenodd']);
    expect(calls).toContainEqual(['fillRect', 0, 0, 8, 6]);
    // The line's far end (x=7) is inside the old cut box and now draws.
    expect(drawn(calls).some(([k, ...args]) => k === 'lineTo' && args[0] === 7)).toBe(true);
  });
});
