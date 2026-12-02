import {describe, expect, it} from 'vitest';
import {buildTcl, i16, tclRecord as rec, type FixturePicture} from '../../../test/fixtures/build.ts';
import type {Command} from '../display-list.ts';
import {parseTcl} from '../parse.ts';

const palette: [number, number, number][] = [[0x10, 0x20, 0x30]];
// Picture base: colour 2, height −27, alignment 24 (baseline, left), font 19, angle 0.
const baseText = [0xd6, 2, ...i16(-27), 24, 19, ...i16(0)];

function parse(records: FixturePicture['records']) {
  return parseTcl(buildTcl([{name: 'P', palette, text: baseText, records}]));
}
const texts = (cmds: Command[]) => cmds.filter((c) => c.kind === 'text');

describe('text records', () => {
  it('decodes position, string, font, size, colour and alignment', () => {
    expect(parse([rec.text(1032, 68, 'JEPPESEN')]).commands).toEqual([
      {
        kind: 'text', x: 1032, y: 68, text: 'JEPPESEN', font: 19, size: 27, angle: 0,
        align: 'left', baseline: 'alphabetic', bold: false, italic: false, underline: false,
        color: {r: 0x30, g: 0x20, b: 0x10},
      },
    ]);
  });

  it('reads the alignment codes for centre, right, top and bottom', () => {
    const one = (code: number) => texts(parse([rec.withText(rec.text(0, 0, 'A'), 0x10, [code])]).commands)[0];
    expect(one(30)).toMatchObject({align: 'center', baseline: 'alphabetic'});
    expect(one(26)).toMatchObject({align: 'right', baseline: 'alphabetic'});
    expect(one(0)).toMatchObject({align: 'left', baseline: 'top'});
    expect(one(8 | 6)).toMatchObject({align: 'center', baseline: 'bottom'});
  });

  it('reads bold, italic and underline from the top bits of the alignment byte', () => {
    const one = (bits: number) => texts(parse([rec.withText(rec.text(0, 0, 'A'), 0x10, [(bits << 5) | 24])]).commands)[0];
    expect(one(1)).toMatchObject({bold: true, italic: false, underline: false, align: 'left'});
    expect(one(2)).toMatchObject({bold: false, italic: true});
    expect(one(4)).toMatchObject({underline: true});
  });

  it('reads the angle in degrees and a prefix applies to that record only', () => {
    const cmds = texts(parse([rec.withText(rec.text(0, 0, 'A'), 0x06, [31, ...i16(270)]), rec.text(5, 5, 'B')]).commands);
    expect(cmds[0]).toMatchObject({angle: 270, font: 31});
    expect(cmds[1]).toMatchObject({angle: 0, font: 19});
  });

  it('decodes long text (u16 length) the same way', () => {
    const long = {type: 0x0e, body: [...i16(3, 4, 2), 72, 105]};
    expect(texts(parse([long]).commands)[0]).toMatchObject({x: 3, y: 4, text: 'Hi'});
  });

  it('keeps bytes above 0x7F as Latin-1 characters', () => {
    const r = {type: 0x0d, body: [...i16(0, 0), 2, 0xb0, 0x41]};
    expect(texts(parse([r]).commands)[0]).toMatchObject({text: '°A'});
  });

  it('wraps a record with tag bit 0x80 in hidden begin/end', () => {
    const cmds = parse([rec.hidden(rec.text(0, 0, 'OVERLAY')), rec.text(1, 1, 'SHOWN')]).commands;
    expect(cmds.map((c) => (c.kind === 'hidden' ? `hidden:${c.begin}` : c.kind === 'text' ? c.text : c.kind))).toEqual([
      'hidden:true', 'OVERLAY', 'hidden:false', 'SHOWN',
    ]);
  });

  it('text with no attributes at all is black, 10 units high, top-left aligned', () => {
    const list = parseTcl(buildTcl([{name: 'P', records: [rec.text(0, 0, 'A')]}]));
    expect(list.commands[0]).toMatchObject({size: 10, align: 'left', baseline: 'top', color: {r: 0, g: 0, b: 0}, font: 0, angle: 0});
  });

  it('leaves no unknown records for text', () => {
    expect(parse([rec.text(0, 0, 'A')]).unknownTags.size).toBe(0);
  });
});

describe('text and the picture bounds', () => {
  it('text does not grow the parser bounds; its box needs font metrics and is added by render/bounds.ts', () => {
    const list = parseTcl(buildTcl([{name: 'P', text: baseText, records: [rec.line(0, 0, 10, 10), rec.text(5000, 5000, 'FAR')]}]));
    expect(list.bounds).toEqual({x: -0.5, y: -0.5, width: 11, height: 11});
  });
});
