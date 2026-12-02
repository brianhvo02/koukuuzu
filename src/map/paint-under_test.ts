import {describe, expect, it} from 'vitest';
import type {View} from '../render/view.ts';
import {paintMap, type MapColors} from './paint.ts';
import type {MapScene} from './scene.ts';
import {effectiveShow} from './layers.ts';
import {detailAt} from './detail.ts';

const colors: MapColors = {paper: 'paper', ink: 'ink', pencil: 'pencil', selected: 'selected', vor: 'vor', ndb: 'ndb', classB: 'classB', classC: 'classC', specialUse: 'specialUse', sector: 'sector', obstacle: 'obstacle', hold: 'hold', msa: 'msa', procedure: 'procedure', flightLine: 'flightLine', sea: 'sea', land: 'land', border: 'border', mora: 'mora', font: 'sans-serif'};

/** A context that logs each stroke and fill with its style, and the saves and restores; every other call is accepted. */
function recorder() {
  const log: string[] = [];
  const state = {strokeStyle: '', fillStyle: '', globalAlpha: 1, lineWidth: 1, font: ''};
  const ctx: unknown = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return (target as Record<string, unknown>)[key];
      if (key === 'canvas') return {width: 800, height: 600};
      if (key === 'stroke') return () => void log.push(`stroke ${state.strokeStyle}`);
      if (key === 'fill') return () => void log.push(`fill ${state.fillStyle}`);
      if (key === 'save' || key === 'restore') return () => void log.push(key);
      if (key === 'measureText') return (t: string) => ({width: t.length * 6});
      return () => {};
    },
    set(target, key: string, value) {
      (target as Record<string, unknown>)[key] = value;
      return true;
    },
  });
  return {ctx: ctx as CanvasRenderingContext2D, log};
}

const scene: MapScene = {
  airports: [{ident: 'KTST', name: 'Test Field', charted: true, x: 0, y: 0}],
  runways: [], feathers: [], centrelines: [], vors: [], ndbs: [], waypoints: [], holds: [], msa: [], obstacles: [],
  airways: [{ident: 'J1', x1: -5, y1: 0, x2: 5, y2: 0}],
  airspaces: [{name: 'TEST B', kind: 'B', rings: [[-3, -3, 3, -3, 3, 3, -3, 3]]}],
};

describe('paintMap underSymbols', () => {
  const view = {scale: 20, offsetX: 400, offsetY: 300, dpr: 1, fitScale: 20} as View;
  const show = effectiveShow(detailAt(20), {}, 20);

  it('runs the hook after the airspace and before the airways and the airport symbols, between a save and a restore', () => {
    const r = recorder();
    paintMap(r.ctx, scene, view, colors, show, undefined, undefined, [], undefined, undefined, () => r.log.push('hook'));
    const at = (entry: string) => r.log.indexOf(entry);
    expect(at('hook')).toBeGreaterThan(at('stroke classB'));
    expect(at('hook')).toBeLessThan(at('stroke pencil'));
    expect(at('hook')).toBeLessThan(at('stroke ink'));
    expect(r.log[at('hook') - 1]).toBe('save');
    expect(r.log[at('hook') + 1]).toBe('restore');
  });

  it('paints exactly as before without the hook', () => {
    const without = recorder();
    paintMap(without.ctx, scene, view, colors, show);
    const withHook = recorder();
    paintMap(withHook.ctx, scene, view, colors, show, undefined, undefined, [], undefined, undefined, () => withHook.log.push('hook'));
    const i = withHook.log.indexOf('hook');
    expect(withHook.log.filter((_, k) => k < i - 1 || k > i + 1)).toEqual(without.log);
  });
});
