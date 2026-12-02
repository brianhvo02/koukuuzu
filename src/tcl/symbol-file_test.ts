import {describe, expect, it} from 'vitest';
import {buildTcl, buildTls, tclRecord} from '../../test/fixtures/build.ts';
import type {Command} from './display-list.ts';
import {parseTcl} from './parse.ts';
import {parseSymbolFile} from './symbol-file.ts';
import {parseTls} from './tls.ts';

const RED: [number, number, number] = [0, 0, 255]; // file order: blue, green, red
const arrow = tclRecord.polygon([0, 0, 10, 0, 5, 8]);
const symbolFile = (records = [arrow], unitScale?: number) => parseSymbolFile(buildTcl([{name: 'DOT', records: [tclRecord.circle(2, 3, 4)]}, {name: 'ARROW', unitScale, records}]));
const styles = (symbol: {period: number; picture?: string; place?: number; flags?: number; lineWidth?: number; align?: number}, lead = 0) =>
  parseTls(buildTls([{id: 70, name: 'rvectk', type: 3, units: 2, lead, symbol: {picture: 'ARROW', ...symbol}}]));
/** A red line in style 70 on a chart whose unit scale is 2. */
const chart = (points: number[], unitScale = 2) =>
  buildTcl([{name: 'P1', unitScale, palette: [RED], records: [tclRecord.withShape(points.length === 4 ? tclRecord.line(points[0]!, points[1]!, points[2]!, points[3]!) : tclRecord.polyline(points), 0xa0, [2, 70])]}]);
const kinds = (commands: Command[]) => commands.map((c) => c.kind);

describe('parseSymbolFile', () => {
  it('reads every picture by name, with the box around its coordinates and its unit scale', () => {
    const symbols = symbolFile([arrow], 3);
    expect([...symbols.keys()]).toEqual(['DOT', 'ARROW']);
    expect(symbols.get('ARROW')).toMatchObject({box: {left: 0, top: 0, right: 10, bottom: 8}, unitScale: 3});
    expect(kinds(symbols.get('ARROW')!.commands)).toEqual(['style', 'fill', 'polyline']);
    expect(symbols.get('DOT')).toMatchObject({box: {left: 2, top: 3, right: 6, bottom: 7}, unitScale: 1});
  });
});

describe('symbol-styled lines', () => {
  it('become symbols along the line, in the line colour, instead of a stroke', () => {
    const list = parseTcl(chart([0, 0, 100, 0]), 1, {lineStyles: styles({period: 80}), symbols: symbolFile()});
    expect(kinds(list.commands)).toEqual(['style', 'stamps']);
    const stamps = list.commands[1] as Extract<Command, {kind: 'stamps'}>;
    expect(stamps.colour).toEqual({r: 255, g: 0, b: 0});
    // Unit scale 2 halves the picture and the 80-unit period.
    expect([...stamps.transforms]).toEqual([0.5, 0, 0, 0.5, 0, 0, 0.5, 0, 0, 0.5, 40, 0, 0.5, 0, 0, 0.5, 80, 0]);
    expect(kinds(list.symbols[stamps.symbol]!)).toEqual(['style', 'fill', 'polyline']);
    expect(list.unitScale).toBe(2);
  });

  it('follow every segment of a polyline', () => {
    const list = parseTcl(chart([0, 0, 40, 0, 40, 40]), 1, {lineStyles: styles({period: 80}), symbols: symbolFile()});
    const stamps = list.commands.find((c) => c.kind === 'stamps') as Extract<Command, {kind: 'stamps'}>;
    // 0 on the first segment; 40 along is its end; 80 along is the end of the second, turned down the page.
    expect([...stamps.transforms].map((v) => Math.round(v * 1000) / 1000)).toEqual([0.5, 0, -0, 0.5, 0, 0, 0.5, 0, -0, 0.5, 40, 0, 0, 0.5, -0.5, 0, 40, 40].map((v) => v + 0));
  });

  it('a style with a line under its symbol also strokes the line at the style’s width', () => {
    const list = parseTcl(chart([0, 0, 100, 0]), 1, {lineStyles: styles({period: 80, place: 2, flags: 0x01, lineWidth: 7, align: 0x11}), symbols: symbolFile()});
    expect(kinds(list.commands)).toEqual(['style', 'stamps', 'style', 'polyline']);
    expect(list.commands[2]).toMatchObject({lineWidth: 3.5, dash: null});
    const stamps = list.commands[1] as Extract<Command, {kind: 'stamps'}>;
    // One symbol at the end, its box centre (5, 4) on the end point.
    expect([...stamps.transforms]).toEqual([0.5, 0, 0, 0.5, 97.5, -2]);
  });

  it('the pen is set again for the next record after a line drawn under symbols', () => {
    // Two lines with the same attributes: without a fresh style the second record would
    // inherit the 3.5-unit pen of the line under the first one's symbols.
    const line = (y: number) => tclRecord.withShape(tclRecord.line(0, y, 100, y), 0xa0, [2, 70]);
    const bytes = buildTcl([{name: 'P1', unitScale: 2, palette: [RED], records: [line(0), line(10)]}]);
    const list = parseTcl(bytes, 1, {lineStyles: styles({period: 80, flags: 0x01, lineWidth: 7}), symbols: symbolFile()});
    expect(kinds(list.commands)).toEqual(['style', 'stamps', 'style', 'polyline', 'style', 'stamps', 'style', 'polyline']);
    expect(list.commands[4]).toMatchObject({lineStyle: 70, lineWidth: 1});
  });

  it('stay plain lines when the folder has no symbol file or the picture is missing', () => {
    expect(kinds(parseTcl(chart([0, 0, 100, 0]), 1, {lineStyles: styles({period: 80})}).commands)).toEqual(['style', 'polyline']);
    const other = parseTcl(chart([0, 0, 100, 0]), 1, {lineStyles: styles({period: 80, picture: 'NOPE'}), symbols: symbolFile()});
    expect(kinds(other.commands)).toEqual(['style', 'polyline']);
    expect(other.symbols).toEqual([]);
  });

  it('a culling style leaves out the parts of the last symbol that lie past the end of the line', () => {
    const near = tclRecord.polygon([0, 0, 10, 0, 10, 10, 0, 10]);
    const far = tclRecord.polygon([30, 0, 40, 0, 40, 10, 30, 10]);
    const list = parseTcl(chart([0, 0, 60, 0], 1), 1, {lineStyles: styles({period: 50, flags: 0x08}), symbols: symbolFile([near, far])});
    const stamps = list.commands.filter((c) => c.kind === 'stamps');
    expect(stamps).toHaveLength(2);
    // At 0 both parts are before the end; at 50 the far part would start at 80.
    expect(kinds(list.symbols[stamps[0]!.symbol]!)).toEqual(['style', 'fill', 'polyline', 'fill', 'polyline']);
    expect(kinds(list.symbols[stamps[1]!.symbol]!)).toEqual(['style', 'fill', 'polyline']);
    expect([...stamps[1]!.transforms]).toEqual([1, 0, 0, 1, 50, 0]);
  });

  const styled = (record: ReturnType<typeof tclRecord.line>) => buildTcl([{name: 'P1', palette: [RED], records: [tclRecord.withShape(record, 0xa0, [2, 70])]}]);

  it('follow a circular arc', () => {
    const arc = tclRecord.arc([0, 0, 200, 200], 200, 100, 100, 0);
    const list = parseTcl(styled(arc), 1, {lineStyles: styles({period: 100}), symbols: symbolFile()});
    expect(kinds(list.commands)).toEqual(['style', 'stamps']);
    const stamps = list.commands[1] as Extract<Command, {kind: 'stamps'}>;
    // 0 and 100 along a 157-unit quarter circle; the first sits at the start point, heading up the page.
    expect(stamps.transforms).toHaveLength(12);
    [0, -1, 1, 0, 200, 100].forEach((v, i) => expect(stamps.transforms[i]).toBeCloseTo(v, 5));
  });

  it('go round a circle, which keeps its fill but loses its outline', () => {
    const list = parseTcl(styled(tclRecord.circle(0, 0, 200)), 1, {lineStyles: styles({period: 200}), symbols: symbolFile()});
    expect(kinds(list.commands)).toEqual(['style', 'style', 'ellipse', 'stamps']);
    expect(list.commands[1]).toEqual({kind: 'style', stroke: null});
    const stamps = list.commands[3] as Extract<Command, {kind: 'stamps'}>;
    // The walk starts at the top of the circle and goes anticlockwise, so it sets off to the left.
    expect(stamps.transforms).toHaveLength(4 * 6);
    [-1, 0, -0, -1, 100, 0].forEach((v, i) => expect(stamps.transforms[i]).toBeCloseTo(v, 5));
  });

  it('a circle in a style with a line under its symbols also gets the whole ring stroked', () => {
    const list = parseTcl(styled(tclRecord.circle(0, 0, 200)), 1, {lineStyles: styles({period: 200, flags: 0x01, lineWidth: 7}), symbols: symbolFile()});
    expect(kinds(list.commands)).toEqual(['style', 'style', 'ellipse', 'stamps', 'style', 'arc']);
    expect(list.commands[5]).toEqual({kind: 'arc', x: 0, y: 0, width: 200, height: 200, startX: 100, startY: 0, endX: 100, endY: 0});
  });

  it('an arc of a squashed ellipse is flattened and its symbols follow the polyline', () => {
    // From just below the right-hand point anticlockwise to the top: the start ray crosses the
    // polygon at (200, 64), about 131 units from the end, so symbols at 0 and 100.
    const list = parseTcl(styled(tclRecord.arc([0, 0, 200, 120], 200, 64, 100, 0)), 1, {lineStyles: styles({period: 100}), symbols: symbolFile()});
    expect(kinds(list.commands)).toEqual(['style', 'stamps']);
    const stamps = list.commands[1] as Extract<Command, {kind: 'stamps'}>;
    expect(stamps.transforms).toHaveLength(12);
    // The first sits at the start, heading up the page along the polygon.
    expect([stamps.transforms[4], stamps.transforms[5]]).toEqual([200, 64]);
    expect(stamps.transforms[1]).toBeLessThan(-0.9);
  });

  it('a squashed ellipse is walked round from the polygon\'s first point', () => {
    const list = parseTcl(styled(tclRecord.ellipse(0, 0, 200, 120)), 1, {lineStyles: styles({period: 100}), symbols: symbolFile()});
    expect(kinds(list.commands)).toEqual(['style', 'style', 'ellipse', 'stamps']);
    const stamps = list.commands[3] as Extract<Command, {kind: 'stamps'}>;
    // The polygon's first point is a step short of a full turn: (199, 51).
    expect([stamps.transforms[4], stamps.transforms[5]]).toEqual([199, 51]);
  });
});
