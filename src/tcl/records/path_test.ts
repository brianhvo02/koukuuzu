import {describe, expect, it} from 'vitest';
import {buildTcl, i16, type FixtureRecord} from '../../../test/fixtures/build.ts';
import {parseTcl} from '../parse.ts';

// Picture base: solid black fill (fill colour 0, fill style 0), no outline needed for paths.
const baseShape = [0x18, 0, ...i16(0)];
const polygon = (op: number, pts: number[]) => [op, ...i16(pts.length / 2), ...i16(...pts)];
const ellipse = (op: number, box: number[]) => [0x80 | op, ...i16(...box)];
const path = (...subs: number[][]): FixtureRecord => ({type: 0x14, body: [...i16(subs.length), ...subs.flat()]});

const parse = (records: FixtureRecord[], shape = baseShape) => parseTcl(buildTcl([{name: 'P', shape, records}]));

describe('path records', () => {
  it('decodes sub-paths with their combine operation and shape', () => {
    const list = parse([path(polygon(5, [0, 0, 10, 0, 10, 10]), polygon(3, [2, 2, 4, 2, 4, 4]), ellipse(3, [6, 6, 8, 8]))]);
    expect(list.commands.at(-1)).toEqual({
      kind: 'region',
      parts: [
        {op: 'copy', shape: 'polygon', points: new Float32Array([0, 0, 10, 0, 10, 10])},
        {op: 'xor', shape: 'polygon', points: new Float32Array([2, 2, 4, 2, 4, 4])},
        {op: 'xor', shape: 'ellipse', points: new Float32Array([6, 6, 8, 8])},
      ],
    });
    expect(list.unknownTags.size).toBe(0);
  });

  it('orders an ellipse box so the first corner is top-left', () => {
    const list = parse([path(ellipse(5, [8, 9, 2, 3]))]);
    expect(list.commands.at(-1)).toMatchObject({parts: [{shape: 'ellipse', points: new Float32Array([2, 3, 8, 9])}]});
  });

  it('emits the fill style before the region', () => {
    const cmds = parse([path(polygon(5, [0, 0, 1, 0, 1, 1]))]).commands;
    expect(cmds.map((c) => c.kind)).toEqual(['style', 'region']);
    expect(cmds[0]).toMatchObject({fill: {r: 0, g: 0, b: 0}});
  });

  it('a path with a hollow brush draws nothing', () => {
    const cmds = parse([path(polygon(5, [0, 0, 1, 0, 1, 1]))], [0x08, ...i16(1)]).commands;
    expect(cmds.filter((c) => c.kind === 'region')).toEqual([]);
  });

  it('names every GDI combine operation', () => {
    const list = parse([path(...[1, 2, 3, 4, 5].map((op) => polygon(op, [0, 0, 1, 0, 1, 1])))]);
    const region = list.commands.at(-1);
    expect(region?.kind === 'region' && region.parts.map((p) => p.op)).toEqual(['and', 'or', 'xor', 'diff', 'copy']);
  });
});
