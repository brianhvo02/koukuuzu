import {describe, expect, it} from 'vitest';
import type {View} from '../render/view.ts';
import type {ProcedureView} from '../worker/api.ts';
import {paintMap, type MapColors} from './paint.ts';
import {legendEntries} from './legend.ts';
import {procedureScene, type MapScene} from './scene.ts';
import {effectiveShow} from './layers.ts';
import {detailAt} from './detail.ts';

const colors: MapColors = {paper: 'paper', ink: 'ink', pencil: 'pencil', selected: 'selected', vor: 'vor', ndb: 'ndb', classB: 'classB', classC: 'classC', specialUse: 'specialUse', sector: 'sector', obstacle: 'obstacle', hold: 'hold', msa: 'msa', procedure: 'procedure', flightLine: 'flightLine', sea: 'sea', land: 'land', border: 'border', mora: 'mora', font: 'sans-serif'};

const emptyScene: MapScene = {airports: [], runways: [], feathers: [], centrelines: [], vors: [], ndbs: [], waypoints: [], airways: [], airspaces: [], holds: [], msa: [], obstacles: []};

/** A context that records what is stroked and written, with the style and alpha in force; every other call is accepted. */
function recorder() {
  const strokes: {style: string; alpha: number; dash: readonly number[]}[] = [];
  /** Two-point horizontal strokes: the altitude bars, with the figure last written when each was drawn. */
  const bars: {figure: string; y: number}[] = [];
  const path: {x: number; y: number}[] = [];
  const arcs: {x: number; y: number; r: number; alpha: number; dash: readonly number[]}[] = [];
  let lastText = '';
  let textY = 0;
  const texts: string[] = [];
  const state = {strokeStyle: '', fillStyle: '', globalAlpha: 1, lineDash: [] as readonly number[]};
  const ctx: unknown = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return (target as Record<string, unknown>)[key];
      if (key === 'canvas') return {width: 800, height: 600};
      if (key === 'setLineDash') return (d: readonly number[]) => void (state.lineDash = d);
      if (key === 'moveTo') return (x: number, y: number) => void (path.length = 0, path.push({x, y}));
      if (key === 'lineTo') return (x: number, y: number) => void path.push({x, y});
      if (key === 'stroke') return () => void (lastText && path.length === 2 && path[0]!.y === path[1]!.y && bars.push({figure: lastText, y: path[0]!.y - textY}), strokes.push({style: state.strokeStyle, alpha: state.globalAlpha, dash: state.lineDash}));
      if (key === 'fillText') return (t: string, _x: number, y: number) => void (texts.push(t), (lastText = t), (textY = y));
      if (key === 'arc') return (x: number, y: number, r: number) => void arcs.push({x, y, r, alpha: state.globalAlpha, dash: state.lineDash});
      if (key === 'measureText') return (t: string) => ({width: t.length * 6});
      return () => {};
    },
    set(target, key: string, value) {
      (target as Record<string, unknown>)[key] = value;
      return true;
    },
  });
  return {ctx: ctx as CanvasRenderingContext2D, strokes, texts, bars, arcs};
}

const fix = (ident: string, lat: number, extra: Partial<ProcedureView['routes'][number]['points'][number]> = {}) => ({ident, lat, lon: -73, role: null, flyOver: false, ...extra});
const approach: ProcedureView = {
  kind: 'APPROACH',
  name: 'I28',
  source: 'cifp',
  final: {verticalAngleDeg: 3},
  routes: [
    {transition: 'ALL', runwayTransition: 'ALL', part: 'final', points: [fix('FAFXX', 40.1, {role: 'FAF', alt: {kind: 'at', ft: 2600}}), fix('MIDXX', 40.05, {alt: {kind: 'between', ft: 3000, lowerFt: 2000}, speedKt: 170}), fix('RWXX', 40, {alt: {kind: 'at-or-above', ft: 500}})], pieces: [{dashed: false, missed: false, points: [{lat: 40.1, lon: -73}, {lat: 40, lon: -73}]}], holds: []},
    {transition: 'ALL', runwayTransition: 'ALL', part: 'missed', points: [fix('MAXX', 39.9)], pieces: [{dashed: false, missed: true, points: [{lat: 40, lon: -73}, {lat: 39.9, lon: -73}]}], holds: []},
  ],
};

describe('paintMap with procedures', () => {
  const centre = {lat: 40, lon: -73};
  const view = {scale: 20, offsetX: 400, offsetY: 300, dpr: 1, fitScale: 20} as View;
  const paint = (level: 'none' | 'names' | 'full', source: 'cifp' | 'jeppesen' = 'cifp') => {
    const r = recorder();
    paintMap(r.ctx, emptyScene, view, colors, effectiveShow(detailAt(30), {}, 30), undefined, undefined, [procedureScene({...approach, source}, centre, {role: 'plan'}), procedureScene(approach, centre, {role: 'picked'})], undefined, level);
    return r;
  };

  it('strokes the plan approach in the flight line colour and the picked one in the procedure colour, the missed approach dashed and lighter', () => {
    const {strokes} = paint('full');
    expect(strokes.some((s) => s.style === 'flightLine' && s.alpha === 1 && s.dash.length === 0)).toBe(true);
    expect(strokes.some((s) => s.style === 'procedure' && s.alpha === 1)).toBe(true);
    expect(strokes.some((s) => s.style === 'procedure' && s.alpha === 0.6 && s.dash.join() === '7,5')).toBe(true);
    expect(strokes.some((s) => s.style === 'flightLine' && s.alpha === 0.6 && s.dash.join() === '7,5')).toBe(true);
  });

  it('writes nothing at world zoom, names at cockpit zoom, and name, role, altitudes, speed and glide path zoomed in', () => {
    expect(paint('none').texts).toEqual([]);
    const names = paint('names').texts;
    expect(names).toContain('FAFXX');
    expect(names).not.toContain('2,600');
    const full = paint('full').texts;
    expect(full).toEqual(expect.arrayContaining(['FAFXX FAF', '2,600', 'MIDXX', '3,000', '2,000', '170 kt', '3.00°']));
  });

  it('draws the missed approach\'s hold dashed and lighter, a hold on a transition not chosen faint, and the others solid', () => {
    const hold = (lat: number, missed?: true) => ({lat, lon: -73, inboundTrue: 0, turn: 'R' as const, legNm: 4, ...(missed && {missed})});
    const withHolds: ProcedureView = {
      ...approach,
      routes: [
        {transition: 'AAA', runwayTransition: '', part: 'transition', points: [fix('AAA', 40.6)], pieces: [], holds: [hold(40.6)]},
        {transition: 'BBB', runwayTransition: '', part: 'transition', points: [fix('BBB', 40.3)], pieces: [], holds: [hold(40.3)]},
        ...approach.routes.map((r) => (r.part === 'missed' ? {...r, holds: [hold(39.7, true)]} : r)),
      ],
    };
    const r = recorder();
    paintMap(r.ctx, emptyScene, view, colors, effectiveShow(detailAt(30), {}, 30), undefined, undefined, [procedureScene(withHolds, centre, {transition: 'AAA'})]);
    // Each racetrack is two turns; the holds go by y (north is up), so each pair of turns is matched to its hold by where it is.
    const byY = [...r.arcs].sort((a, b) => a.y - b.y);
    const styles = [0, 2, 4].map((i) => [...new Set(byY.slice(i, i + 2).map((a) => `${a.alpha} ${a.dash.join()}`))]);
    expect(r.arcs).toHaveLength(6);
    // AAA (furthest north), BBB, then the missed approach's.
    expect(styles).toEqual([['1 '], ['0.5 '], ['0.6 7,5']]);
  });

  it('rings the highlighted fix, and only that one', () => {
    const ring = (highlighted?: string) => {
      const r = recorder();
      paintMap(r.ctx, emptyScene, view, colors, effectiveShow(detailAt(30), {}, 30), undefined, undefined, [{...procedureScene(approach, centre, {role: 'picked'}), highlighted}]);
      return r.arcs;
    };
    expect(ring()).toEqual([]);
    expect(ring('NOSUCH')).toEqual([]);
    // MIDXX is 3 NM north of the centre, so above the screen's middle (y 300).
    const [arc] = ring('MIDXX');
    expect(ring('MIDXX')).toHaveLength(1);
    expect(arc!.y).toBeLessThan(300);
  });

  it('labels by the zoom it paints at, not by the layers last loaded', () => {
    // Layers loaded zoomed in (30 px a mile), painted zoomed out to 2: nothing written; zoomed in to 20: full labels.
    const at = (scale: number) => {
      const r = recorder();
      paintMap(r.ctx, emptyScene, {...view, scale, fitScale: scale} as View, colors, effectiveShow(detailAt(30), {}, 30), undefined, undefined, [procedureScene(approach, centre)]);
      return r.texts;
    };
    expect(at(2)).toEqual([]);
    expect(at(10)).toContain('FAFXX');
    expect(at(10)).not.toContain('2,600');
    expect(at(20)).toContain('2,600');
  });

  it('keeps a Jeppesen procedure to its fix names at every zoom', () => {
    const texts = paint('none', 'jeppesen').texts;
    expect(texts).toContain('FAFXX');
    expect(texts).not.toContain('2,600');
  });

  it('draws the key entries of an X-Plane folder without throwing', () => {
    for (const e of legendEntries(true)) {
      const r = recorder();
      expect(() => paintMap(r.ctx, e.scene, {scale: 10, offsetX: 32, offsetY: 14, dpr: 1, fitScale: 10} as View, colors, effectiveShow(detailAt(10), {}, 10), undefined, undefined, e.procedure ? [e.procedure] : [], undefined, 'full')).not.toThrow();
    }
  });

  it('draws the chart bars: under for at or above, over for at or below, both for at, and between with the upper over and the lower under', () => {
    const bars = (alt: NonNullable<ProcedureView['routes'][number]['points'][number]['alt']>) => {
      const r = recorder();
      const view = {scale: 20, offsetX: 400, offsetY: 300, dpr: 1, fitScale: 20} as View;
      const one: ProcedureView = {kind: 'APPROACH', name: 'X', source: 'cifp', routes: [{transition: 'ALL', runwayTransition: 'ALL', part: 'final', points: [fix('ONEXX', 40, {alt})], pieces: [], holds: []}]};
      paintMap(r.ctx, emptyScene, view, colors, effectiveShow(detailAt(30), {}, 30), undefined, undefined, [procedureScene(one, centre)], undefined, 'full');
      return r.bars.map((b) => `${b.figure} ${b.y > 0 ? 'under' : 'over'}`);
    };
    expect(bars({kind: 'at-or-above', ft: 3000})).toEqual(['3,000 under']);
    expect(bars({kind: 'at-or-below', ft: 3000})).toEqual(['3,000 over']);
    expect(bars({kind: 'at', ft: 3000})).toEqual(['3,000 over', '3,000 under']);
    expect(bars({kind: 'between', ft: 3000, lowerFt: 2000})).toEqual(['3,000 over', '2,000 under']);
  });

  it('draws the key\'s three altitude entries differently', () => {
    const drawn = ['At or above 3,000', 'At or below 3,000', 'At 3,000'].map((label) => {
      const e = legendEntries(true).find((x) => x.label === label)!;
      const r = recorder();
      paintMap(r.ctx, e.scene, {scale: 10, offsetX: 32, offsetY: 14, dpr: 1, fitScale: 10} as View, colors, effectiveShow(detailAt(10), {}, 10), undefined, undefined, [e.procedure!], undefined, 'full');
      return r.bars.map((b) => (b.y > 0 ? 'under' : 'over')).join();
    });
    expect(drawn).toEqual(['under', 'over', 'over,under']);
  });
});
