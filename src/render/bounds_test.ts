import {describe, expect, it} from 'vitest';
import type {Command, DisplayList} from '../tcl/display-list.ts';
import {measureBounds} from './bounds.ts';

/** A context whose text is 10 units wide per character, with a cell 14 high (ascent 11, descent 3). */
const ctx = {
  font: '',
  measureText: (s: string) => ({width: s.length * 10, fontBoundingBoxAscent: 11, fontBoundingBoxDescent: 3}),
} as unknown as CanvasRenderingContext2D;

const text = (over: Partial<Extract<Command, {kind: 'text'}>>): Command => ({
  kind: 'text', x: 100, y: 100, text: 'ABCD', font: 0, size: 10, angle: 0,
  align: 'left', baseline: 'alphabetic', bold: false, italic: false, underline: false, color: {r: 0, g: 0, b: 0},
  ...over,
});
const list = (commands: Command[]): DisplayList => ({
  bounds: {x: 90, y: 95, width: 20, height: 10}, pictureCount: 1, picture: 1, commands, groupNames: [], unknownTags: new Map(), unitScale: 1, symbols: [],
});
const family = () => 'sans-serif';

describe('measureBounds', () => {
  it('returns the geometry bounds when there is no text', () => {
    expect(measureBounds(ctx, list([]), family)).toEqual({x: 90, y: 95, width: 20, height: 10});
  });

  it('baseline text: its measured width, a box one taller than the font cell, the anchor 4/5 of the way down', () => {
    // cell 14 → box height 15; above the anchor = trunc(15 × 4 / 5) = 12
    expect(measureBounds(ctx, list([text({})]), family)).toEqual({x: 90, y: 88, width: 50, height: 17});
  });

  it('centred and right-aligned text extend to the left of the anchor', () => {
    expect(measureBounds(ctx, list([text({align: 'center'})]), family)).toMatchObject({x: 80, width: 40});
    expect(measureBounds(ctx, list([text({align: 'right'})]), family)).toMatchObject({x: 60, width: 50});
  });

  it('top-aligned text hangs below the anchor; bottom-aligned text sits on it', () => {
    expect(measureBounds(ctx, list([text({baseline: 'top'})]), family)).toMatchObject({y: 95, height: 20});
    expect(measureBounds(ctx, list([text({baseline: 'bottom'})]), family)).toMatchObject({y: 85, height: 20});
  });

  it('rotated text turns its box about the anchor (90° runs up the page)', () => {
    expect(measureBounds(ctx, list([text({angle: 90})]), family)).toEqual({x: 88, y: 60, width: 22, height: 45});
  });

  it('uses the Windows cell height for a font when one is given, instead of the browser\'s', () => {
    // cell 0.8 × size 10 = 8 → box height 9; above = trunc(9 × 4 / 5) = 7
    expect(measureBounds(ctx, list([text({})]), family, () => 0.8)).toEqual({x: 90, y: 93, width: 50, height: 12});
  });

  it('ignores hidden text', () => {
    const cmds: Command[] = [{kind: 'hidden', begin: true}, text({x: 5000}), {kind: 'hidden', begin: false}];
    expect(measureBounds(ctx, list(cmds), family)).toEqual({x: 90, y: 95, width: 20, height: 10});
  });

  it('a picture with only text is bounded by the text', () => {
    const empty = {...list([text({baseline: 'top'})]), bounds: {x: 0, y: 0, width: 0, height: 0}};
    expect(measureBounds(ctx, empty, family)).toEqual({x: 100, y: 100, width: 40, height: 15});
  });
});
