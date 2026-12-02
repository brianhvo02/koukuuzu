import {describe, expect, it} from 'vitest';
import {buildTcl, buildTls, i16, tclRecord as rec, type FixturePicture} from '../../../test/fixtures/build.ts';
import type {Command} from '../display-list.ts';
import {parseTcl} from '../parse.ts';
import {parseTls} from '../tls.ts';

// Palette file bytes are blue, green, red. Index 0 is black, 1 white, then these.
const palette: [number, number, number][] = [[0x10, 0x20, 0x30], [0xff, 0x00, 0x00]];
const C2 = {r: 0x30, g: 0x20, b: 0x10};
const BLUE = {r: 0, g: 0, b: 255};
const BLACK = {r: 0, g: 0, b: 0};
const WHITE = {r: 255, g: 255, b: 255};

// Picture base: line colour 0, width 1, style 0 (solid); fill colour 1, fill style 1 (hollow); mode 0x0C.
const baseShape = [0xf9, 0, ...i16(1), 0, 1, ...i16(1), 0x0c];

function commands(records: FixturePicture['records'], over: Partial<FixturePicture> = {}): Command[] {
  return parseTcl(buildTcl([{name: 'P', palette, shape: baseShape, records, ...over}])).commands;
}
const pts = (c: Command) => (c.kind === 'polyline' || c.kind === 'fill' ? [...c.points] : []);

describe('shape records', () => {
  it('a line becomes a style command and an open two-point polyline', () => {
    const cmds = commands([rec.withShape(rec.line(1, 2, 30, 40), 0xc0, [2, ...i16(3)])]);
    expect(cmds).toEqual([
      {kind: 'style', stroke: C2, fill: null, lineWidth: 3, lineStyle: 0, dash: null, dashOffset: 0, dashRound: false, dashCap: 'butt', fillRule: 'evenodd'},
      {kind: 'polyline', points: new Float32Array([1, 2, 30, 40]), closed: false},
    ]);
  });

  it('a rectangle is a four-point polygon from its two corners, filled then outlined like a polygon', () => {
    const cmds = commands([rec.withShape(rec.rectangle(10, 20, 110, 70), 0x18, [2, ...i16(0)])]);
    const points = [10, 20, 110, 20, 110, 70, 10, 70];
    expect(cmds.filter((c) => c.kind === 'fill').map(pts)).toEqual([points]);
    expect(cmds.filter((c) => c.kind === 'polyline').map(pts)).toEqual([points]);
    expect(cmds.some((c) => c.kind === 'unknown')).toBe(false);
  });

  it('a record prefix does not leak to the next sibling: each record starts from the group base', () => {
    const cmds = commands([rec.withShape(rec.line(0, 0, 1, 1), 0x80, [2]), rec.line(5, 5, 6, 6)]);
    const strokes = cmds.filter((c) => c.kind === 'style').map((c) => (c.kind === 'style' ? c.stroke : undefined));
    expect(strokes).toEqual([C2, BLACK]);
  });

  it('the mask set by a prefix still frames a later prefix-less record', () => {
    // Second record has no prefix, so it carries no attribute bytes even though mask A is 0xC0.
    const cmds = commands([rec.withShape(rec.line(0, 0, 1, 1), 0xc0, [2, ...i16(3)]), rec.line(5, 5, 6, 6)]);
    expect(cmds.filter((c) => c.kind === 'polyline').map(pts)).toEqual([[0, 0, 1, 1], [5, 5, 6, 6]]);
  });

  it('emits a style command only when the style changes', () => {
    const cmds = commands([rec.line(0, 0, 1, 1), rec.line(2, 2, 3, 3)]);
    expect(cmds.map((c) => c.kind)).toEqual(['style', 'polyline', 'polyline']);
  });

  it('a polyline keeps every point and stays open', () => {
    const cmds = commands([rec.polyline([0, 0, 5, 5, 9, 1])]);
    expect(cmds.at(-1)).toEqual({kind: 'polyline', points: new Float32Array([0, 0, 5, 5, 9, 1]), closed: false});
  });

  it('a polygon with a solid fill is filled, then outlined', () => {
    const cmds = commands([rec.withShape(rec.polygon([0, 0, 4, 0, 4, 4]), 0x18, [3, ...i16(0)])]);
    expect(cmds).toEqual([
      {kind: 'style', stroke: BLACK, fill: BLUE, lineWidth: 1, lineStyle: 0, dash: null, dashOffset: 0, dashRound: false, dashCap: 'butt', fillRule: 'evenodd'},
      {kind: 'fill', points: new Float32Array([0, 0, 4, 0, 4, 4])},
      {kind: 'polyline', points: new Float32Array([0, 0, 4, 0, 4, 4]), closed: true},
    ]);
  });

  it('a hollow polygon (fill style not 0) is outlined only', () => {
    const cmds = commands([rec.polygon([0, 0, 4, 0, 4, 4])]);
    expect(cmds.map((c) => c.kind)).toEqual(['style', 'polyline']);
    expect(cmds[0]).toMatchObject({fill: null});
  });

  it('line style 5 means no outline', () => {
    const cmds = commands([rec.withShape(rec.polygon([0, 0, 4, 0, 4, 4]), 0x38, [5, 1, ...i16(0)])]);
    expect(cmds.map((c) => c.kind)).toEqual(['style', 'fill']);
    expect(cmds[0]).toMatchObject({stroke: null, fill: WHITE});
  });

  it('mode bit 0x20 selects the winding fill rule', () => {
    const cmds = commands([rec.withShape(rec.polygon([0, 0, 4, 0, 4, 4]), 0x01, [0x2c])]);
    expect(cmds[0]).toMatchObject({fillRule: 'nonzero'});
  });

  it('a circle is an ellipse in the box from (x, y) with the given size', () => {
    const cmds = commands([rec.circle(10, 20, 6)]);
    expect(cmds.at(-1)).toEqual({kind: 'ellipse', x: 10, y: 20, width: 6, height: 6});
  });

  it('an ellipse keeps its box', () => {
    expect(commands([rec.ellipse(1, 2, 11, 8)]).at(-1)).toEqual({kind: 'ellipse', x: 1, y: 2, width: 10, height: 6});
  });

  it('an arc keeps its box and its start and end points', () => {
    const cmds = commands([rec.arc([0, 0, 10, 10], 10, 5, 5, 0)]);
    expect(cmds.at(-1)).toEqual({kind: 'arc', x: 0, y: 0, width: 10, height: 10, startX: 10, startY: 5, endX: 5, endY: 0});
  });

  it('an arc grows the bounds by its start and end points only, not by its box', () => {
    // Circle of radius 5000: its box is far bigger than any page.
    const list = parseTcl(buildTcl([{name: 'P', shape: baseShape, records: [rec.line(0, 0, 300, 100), rec.arc([0, -5000, 10000, 5000], 4, -200, 4, 200)]}]));
    expect(list.bounds).toEqual({x: -0.5, y: -200.5, width: 301, height: 401});
  });

  it('palette mode 2 drops black and white, so file entries start at index 0', () => {
    const cmds = commands([rec.withShape(rec.line(0, 0, 1, 1), 0x80, [1])], {paletteMode: 2});
    expect(cmds[0]).toMatchObject({stroke: BLUE});
  });

  it('a line style other than 0 or 5 is kept in the style command', () => {
    const cmds = commands([rec.withShape(rec.line(0, 0, 1, 1), 0x20, [0x80 | 55])]);
    expect(cmds[0]).toMatchObject({lineStyle: 55, stroke: BLACK});
  });
});

describe('bounds', () => {
  it('stroked shapes grow the bounds by half the pen width', () => {
    const list = parseTcl(buildTcl([{name: 'P', shape: baseShape, records: [rec.withShape(rec.line(10, 10, 20, 10), 0x40, i16(4))]}]));
    expect(list.bounds).toEqual({x: 8, y: 8, width: 14, height: 4});
  });

  it('a shape with no pen (line style 5) adds no padding', () => {
    const list = parseTcl(buildTcl([{name: 'P', shape: baseShape, records: [rec.withShape(rec.polygon([10, 10, 20, 10, 20, 20]), 0x78, [...i16(4), 5, 0, ...i16(0)])]}]));
    expect(list.bounds).toEqual({x: 10, y: 10, width: 10, height: 10});
  });

  it('the stored rectangle is used only when nothing was drawn', () => {
    expect(parseTcl(buildTcl([{name: 'P', rect: [1, 2, 11, 22], records: []}])).bounds).toEqual({x: 1, y: 2, width: 10, height: 20});
    const drawn = parseTcl(buildTcl([{name: 'P', rect: [-500, -500, 500, 500], shape: baseShape, records: [rec.line(0, 0, 10, 10)]}]));
    expect(drawn.bounds).toEqual({x: -0.5, y: -0.5, width: 11, height: 11});
  });
});

describe('default attributes', () => {
  // Starting attributes, for attributes no block ever sets.
  it('a polygon with no attributes at all is filled solid black with the winding rule and outlined black', () => {
    const list = parseTcl(buildTcl([{name: 'P', records: [rec.polygon([0, 0, 4, 0, 4, 4])]}]));
    expect(list.commands[0]).toMatchObject({kind: 'style', stroke: BLACK, fill: BLACK, lineWidth: 1, lineStyle: 0, fillRule: 'nonzero'});
    expect(list.commands.map((c) => c.kind)).toEqual(['style', 'fill', 'polyline']);
  });
});

describe('groups', () => {
  it('emits begin and end around the children and names the group', () => {
    const list = parseTcl(buildTcl([{name: 'P', shape: baseShape, records: [rec.group('RWY', 2), rec.line(0, 0, 1, 1), rec.line(2, 2, 3, 3), rec.line(4, 4, 5, 5)]}]));
    expect(list.groupNames).toEqual(['RWY']);
    expect(list.commands.map((c) => (c.kind === 'group' ? `${c.begin ? 'begin' : 'end'}:${c.id}` : c.kind))).toEqual([
      'begin:0', 'style', 'polyline', 'polyline', 'end:0', 'polyline',
    ]);
  });

  it('closes a nested group and its parent together when both end on the same record', () => {
    const list = parseTcl(
      buildTcl([{name: 'P', shape: baseShape, records: [rec.group('OUTER', 2), rec.line(0, 0, 1, 1), rec.group('INNER', 1), rec.line(2, 2, 3, 3), rec.line(4, 4, 5, 5)]}]),
    );
    expect(list.groupNames).toEqual(['OUTER', 'INNER']);
    expect(list.commands.filter((c) => c.kind !== 'style').map((c) => (c.kind === 'group' ? `${c.begin ? 'begin' : 'end'}:${c.id}` : c.kind))).toEqual([
      'begin:0', 'polyline', 'begin:1', 'polyline', 'end:1', 'end:0', 'polyline',
    ]);
  });

  it('a group gives its children a new base, and the old base returns after it', () => {
    const group = {type: 0x0f, prefix: [0x90, 0x80, 3, ...'GRP'].map((v) => (typeof v === 'string' ? v.charCodeAt(0) : v)).concat([2]), body: i16(1)};
    // g = 0x90: shape mask follows (0x80 = line colour), then the name; the block holds colour 2.
    const list = parseTcl(buildTcl([{name: 'P', palette, shape: baseShape, records: [group, rec.line(0, 0, 1, 1), rec.line(2, 2, 3, 3)]}]));
    const strokes = list.commands.filter((c) => c.kind === 'style').map((c) => (c.kind === 'style' ? c.stroke : undefined));
    expect(strokes).toEqual([C2, BLACK]);
  });
});

describe('styled lines', () => {
  const lineStyles = parseTls(
    buildTls([
      {id: 55, name: '172', type: 1, units: 1, segments: [[2000, 0, 150]]},
      {id: 19, name: '130', type: 1, units: 1, lead: 150, segments: [[300, 150, 300]]},
      {id: 1, name: 'windash', type: 1, units: 0, segments: [[24, 8, 1]]},
      {id: 68, name: 'radbyt', type: 3, units: 2},
      {id: 20, name: '165', type: 2, units: 1, lead: 70, dot: [100, 50]},
    ]),
  );
  // Unit scale 2: with units mode 1 a file value v is v / 20 chart units.
  const style = (lineStyle: number, width = 3) => {
    const record = rec.withShape(rec.line(0, 0, 100, 0), 0x60, [...i16(width), lineStyle]);
    const list = parseTcl(buildTcl([{name: 'P', unitScale: 2, shape: baseShape, records: [record]}]), 1, {lineStyles});
    return list.commands.find((c) => c.kind === 'style');
  };

  it('a pattern with no gap is a solid line of the style\'s own thickness, plus the one-unit outline', () => {
    expect(style(55)).toMatchObject({lineWidth: 8.5, dash: null, lineStyle: 55});
  });

  it('a dash pattern gives on/off lengths in chart units (each dash a unit bigger for its outline), the lead added to the last gap and as the start offset', () => {
    expect(style(19)).toMatchObject({lineWidth: 16, dash: [16, 14], dashOffset: -7});
  });

  it('a dotted style is a row of round dots: zero-length dashes one period apart, as wide as the dot', () => {
    // unit scale 2 → 0.05 per file unit: diameter 5 (+2 for the outline), period 7.5, first dot 3.5 along
    expect(style(20)).toMatchObject({lineWidth: 7, dash: [0, 7.5], dashOffset: -3.5, dashCap: 'round'});
  });

  it('a dash style has square-ended dashes', () => {
    expect(style(19)).toMatchObject({dashCap: 'butt'});
  });

  it('units mode 0 measures the pattern in pen widths', () => {
    expect(style(1, 3)).toMatchObject({lineWidth: 4, dash: [73, 23], dashOffset: 0.5});
  });

  it('a style that is not a dash pattern, or not in the table, stays a solid line of the pen width', () => {
    expect(style(68)).toMatchObject({lineWidth: 3, dash: null, lineStyle: 68});
    expect(style(77)).toMatchObject({lineWidth: 3, dash: null, lineStyle: 77});
  });

  it('plain solid lines carry no dash', () => {
    expect(style(0)).toMatchObject({lineWidth: 3, dash: null});
  });

  describe('pattern fills (fill style 15)', () => {
    const f32 = (v: number) => [...new Uint8Array(new Float32Array([v]).buffer)];
    const slash = parseTls(buildTls([{id: 15, name: 'slash', type: 1, units: 1, segments: [[2000, 0, 80]]}]));
    // Fill colour 2, fill style 15 with a pattern block: type 0 (hatch), angle 55°, spacing 4.
    const hatched = (record: ReturnType<typeof rec.polygon>, pattern = [0x98, ...i16(0), ...f32(55), ...i16(4)]) =>
      rec.withShape(record, 0x18, [2, ...i16(15), ...pattern]);
    const parse = (records: FixturePicture['records'], lineStyles = slash) =>
      parseTcl(buildTcl([{name: 'P', unitScale: 2, palette, shape: baseShape, records}]), 1, {lineStyles}).commands;

    it('a hatched polygon is its outline plus hatch lines clipped to it', () => {
      const cmds = parse([hatched(rec.polygon([0, 0, 100, 0, 100, 50]))]);
      expect(cmds.map((c) => c.kind)).toEqual(['style', 'pattern', 'polyline']);
      const pattern = cmds[1] as Extract<Command, {kind: 'pattern'}>;
      // The "slash" line style gives the thickness: 80 / (10 × unit scale 2) = 4, drawn a unit
      // thicker for its outline; lines repeat every spacing + thickness.
      expect('lines' in pattern && pattern.lines).toEqual({angle: 55, period: 8, width: 5});
      expect(pattern.colour).toEqual(C2);
      expect(pattern.area).toEqual({kind: 'fill', points: new Float32Array([0, 0, 100, 0, 100, 50])});
      expect(pattern.fillRule).toBe('evenodd');
    });

    it('pattern fields a record leaves out keep the values of its level', () => {
      // The picture sets the angle; the record only changes the spacing.
      const shape = [0xf9, 0, ...i16(1), 0, 2, ...i16(15), 0x90, ...i16(0), ...f32(-35), 0x0c];
      const record = rec.withShape(rec.polygon([0, 0, 9, 0, 9, 9]), 0x08, [...i16(15), 0x08, ...i16(12)]);
      const cmds = parseTcl(buildTcl([{name: 'P', unitScale: 2, palette, shape, records: [record]}]), 1, {lineStyles: slash}).commands;
      expect(cmds.find((c) => c.kind === 'pattern')).toMatchObject({lines: {angle: -35, period: 16, width: 5}});
    });

    it('a spacing under one unit counts as one', () => {
      const cmds = parse([hatched(rec.polygon([0, 0, 9, 0, 9, 9]), [0x88, ...i16(0), ...i16(0)])]);
      expect(cmds.find((c) => c.kind === 'pattern')).toMatchObject({lines: {angle: 0, period: 5}});
    });

    it('hatches a circle and a path region', () => {
      expect(parse([hatched(rec.circle(0, 0, 40))]).find((c) => c.kind === 'pattern')).toMatchObject({area: {kind: 'ellipse', x: 0, y: 0, width: 40, height: 40}});
      const path = {type: 0x14, body: [...i16(1), 0x03, ...i16(3), ...i16(0, 0, 9, 0, 9, 9)]};
      expect(parse([hatched(path)]).find((c) => c.kind === 'pattern')).toMatchObject({area: {kind: 'region'}});
    });

    it('pattern type 3 is a grid of corner marks whose sizes come from the unit scale', () => {
      // Type 3, spacing 4 (rows), spacing2 6 (columns); no line style is needed.
      const cmds = parse([hatched(rec.polygon([0, 0, 100, 0, 100, 50]), [0x8c, ...i16(3), ...i16(4), ...i16(6)])], new Map());
      expect(cmds.map((c) => c.kind)).toEqual(['style', 'pattern', 'polyline']);
      const pattern = cmds[1] as Extract<Command, {kind: 'pattern'}>;
      // Unit scale 2: columns 35/2 + 6 apart, rows 35/2 + 4, arms 28/2 long, pen 7/2 wide.
      expect(pattern).toMatchObject({marks: {across: 23.5, down: 21.5, arm: 14, width: 3.5}, colour: C2, area: {kind: 'fill'}});
      expect('lines' in pattern).toBe(false);
    });

    it('pattern type 1 is black and white stripes in four hatch passes, from the lgbldgb and lgbldgw styles', () => {
      const stripes = parseTls(
        buildTls([
          {id: 15, name: 'slash', type: 1, units: 1, segments: [[2000, 0, 80]]},
          {id: 60, name: 'lgbldgb', type: 1, units: 1, segments: [[2000, 0, 125]]},
          {id: 61, name: 'lgbldgw', type: 1, units: 1, segments: [[2000, 0, 50]]},
        ]),
      );
      const fill = (angle: number) =>
        parse([hatched(rec.polygon([0, 0, 100, 0, 100, 50]), [0x90, ...i16(1), ...f32(angle)])], stripes).filter((c) => c.kind === 'pattern');
      // Unit scale 2: black b = 125 / 20 = 6.25, white w = 50 / 20 = 2.5, lines every 2b + 2w = 17.5,
      // each a unit thicker for its outline. Black at b and 2b, then white at 2b + w/2 and 2b + w.
      const BLACKC = {r: 0, g: 0, b: 0};
      const WHITEC = {r: 255, g: 255, b: 255};
      expect(fill(-40)).toMatchObject([
        {lines: {angle: -40, period: 17.5, width: 7.25, offset: 6.25}, colour: BLACKC},
        {lines: {angle: -40, period: 17.5, width: 7.25, offset: 12.5}, colour: BLACKC},
        {lines: {angle: -40, period: 17.5, width: 3.5, offset: 13.75}, colour: WHITEC},
        {lines: {angle: -40, period: 17.5, width: 3.5, offset: 15}, colour: WHITEC},
      ]);
      // A positive angle sets the white passes one black width further on.
      expect(fill(40).map((c) => c.kind === 'pattern' && 'lines' in c && c.lines.offset)).toEqual([6.25, 12.5, 20, 21.25]);
    });

    it('other pattern types, or a folder without the slash style, stay hollow', () => {
      const dots = parse([hatched(rec.polygon([0, 0, 9, 0, 9, 9]), [0x80, ...i16(2)])]);
      expect(dots.map((c) => c.kind)).toEqual(['style', 'polyline']);
      const bare = parse([hatched(rec.polygon([0, 0, 9, 0, 9, 9]))], new Map());
      expect(bare.map((c) => c.kind)).toEqual(['style', 'polyline']);
    });
  });
});
