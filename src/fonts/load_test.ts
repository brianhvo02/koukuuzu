import {afterEach, describe, expect, it, vi} from 'vitest';
import type {Command} from '../tcl/display-list.ts';
import {fallbackFaces, fontCellResolver, fontFamilyFor, fontFamilyResolver, loadFonts, readWinCellHeight} from './load.ts';

class StubFontFace {
  family: string;
  source: ArrayBuffer;
  constructor(family: string, source: ArrayBuffer) {
    this.family = family;
    this.source = source;
  }
  load(): Promise<this> {
    const magic = new Uint8Array(this.source, 0, 2);
    return magic[0] === 0x4d && magic[1] === 0x5a ? Promise.reject(new Error('bad font')) : Promise.resolve(this);
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('loadFonts', () => {
  it('failed lists files the FontFace rejected', async () => {
    const added: StubFontFace[] = [];
    vi.stubGlobal('FontFace', StubFontFace);
    vi.stubGlobal('document', {fonts: {add: (f: StubFontFace) => added.push(f)}});
    const files = [
      new File([new Uint8Array([0, 1, 0, 0])], 'JEPPSANS.JTF'),
      new File([new Uint8Array([0x4d, 0x5a, 0, 0])], 'SSERIFE.JTF'),
    ];
    const result = await loadFonts(files);
    expect(result).toMatchObject({loaded: ['JEPPSANS.JTF'], failed: ['SSERIFE.JTF']});
    expect(added.map((f) => f.family)).toEqual(['jepp-jeppsans']);
  });

  it('fontFamilyFor names the registered family', () => {
    expect(fontFamilyFor('Fonts/JeppSans.JTF')).toBe('jepp-jeppsans');
  });

  it('fontFamilyResolver maps a font id to its loaded family, with a fallback', () => {
    const family = fontFamilyResolver(new Map([[19, 'Font15'], [31, 'Font65']]), ['FONT15.JTF', 'ARIALN.JTF']);
    expect(family(19)).toBe("'jepp-font15', sans-serif");
    expect(family(31)).toBe('sans-serif'); // listed but its file didn't load
    expect(family(99)).toBe('sans-serif'); // not in the font list
  });
});

/** A minimal sfnt with just `head` (unitsPerEm) and `OS/2` (usWinAscent, usWinDescent). */
function sfnt(unitsPerEm: number, winAscent: number, winDescent: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(12 + 32 + 54 + 78);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x00010000);
  v.setUint16(4, 2);
  const table = (i: number, tag: string, offset: number, length: number) => {
    for (let k = 0; k < 4; k++) out[12 + 16 * i + k] = tag.charCodeAt(k);
    v.setUint32(12 + 16 * i + 8, offset);
    v.setUint32(12 + 16 * i + 12, length);
  };
  table(0, 'OS/2', 44 + 54, 78);
  table(1, 'head', 44, 54);
  v.setUint16(44 + 18, unitsPerEm);
  v.setUint16(44 + 54 + 74, winAscent);
  v.setUint16(44 + 54 + 76, winDescent);
  return out;
}

describe('Windows font cell height', () => {
  it('reads (usWinAscent + usWinDescent) / unitsPerEm from a font file', () => {
    expect(readWinCellHeight(sfnt(1300, 822, 245))).toBeCloseTo(1067 / 1300);
  });

  it('returns undefined for something that is not an sfnt font', () => {
    expect(readWinCellHeight(new Uint8Array([0x4d, 0x5a, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeUndefined();
    expect(readWinCellHeight(new Uint8Array(3))).toBeUndefined();
  });

  it('loadFonts reports the cell height of each loaded file, and fontCellResolver maps a font id to it', async () => {
    vi.stubGlobal('FontFace', StubFontFace);
    vi.stubGlobal('document', {fonts: {add: () => undefined}});
    const result = await loadFonts([new File([sfnt(1000, 800, 200)], 'FONT15.JTF')]);
    expect(result.cellHeights).toEqual({'FONT15.JTF': 1});
    const cell = fontCellResolver(new Map([[19, 'Font15'], [31, 'Font65']]), result.cellHeights);
    expect(cell(19)).toBe(1);
    expect(cell(31)).toBeUndefined();
  });
});

describe('fallbackFaces', () => {
  const names = new Map([[16, 'Font11'], [19, 'Font15'], [23, 'Font34']]);
  const text = (font: number): Command => ({kind: 'text', x: 0, y: 0, text: 'A', font, size: 10, angle: 0, align: 'left', baseline: 'alphabetic', bold: false, italic: false, underline: false, color: {r: 0, g: 0, b: 0}});

  it('names the faces the chart uses whose font file did not load, once each, in id order', () => {
    expect(fallbackFaces([text(23), text(16), text(19), text(23)], names, ['FONT15.JTF'])).toEqual(['Font11', 'Font34']);
  });

  it('is empty when every face the chart uses loaded, and ignores faces the chart does not use', () => {
    expect(fallbackFaces([text(19)], names, ['FONT15.JTF'])).toEqual([]);
  });

  it('a font id missing from the font list is reported by its number', () => {
    expect(fallbackFaces([text(40)], names, [])).toEqual(['font 40']);
  });
});
