import type {Command} from '../tcl/display-list.ts';

// Registers the fonts in the Jeppesen folder with the browser. `.JTF` files are plain
// TrueType except a few Windows bitmap fonts, which FontFace rejects; those are reported.

export function fontFamilyFor(path: string): string {
  const base = path.split('/').pop() ?? path;
  return 'jepp-' + base.replace(/\.[^.]*$/, '').toLowerCase();
}

/** Used when the folder has no font list or no fonts. */
export const defaultFontFamily = (_font: number): string => 'sans-serif';

/**
 * Maps a text record's font id to a CSS font family. `names` is the font list file
 * (id → face name such as "Font15"); `loadedFiles` are the font files that registered
 * ("FONT15.JTF" holds face "Font15"). Anything else falls back to sans-serif.
 */
export function fontFamilyResolver(names: ReadonlyMap<number, string>, loadedFiles: readonly string[]): (font: number) => string {
  const loaded = new Set(loadedFiles.map(fontFamilyFor));
  return (font) => {
    const name = names.get(font);
    const family = name === undefined ? undefined : fontFamilyFor(name);
    return family !== undefined && loaded.has(family) ? `'${family}', sans-serif` : 'sans-serif';
  };
}

/**
 * The faces a chart's text uses whose font file didn't load, so that text falls back to
 * sans-serif: face names from the font list, or "font N" for an id the list doesn't have.
 */
export function fallbackFaces(commands: readonly Command[], names: ReadonlyMap<number, string>, loadedFiles: readonly string[]): string[] {
  const loaded = new Set(loadedFiles.map(fontFamilyFor));
  const ids = [...new Set(commands.flatMap((c) => (c.kind === 'text' ? [c.font] : [])))].sort((a, b) => a - b);
  return ids.flatMap((id) => {
    const name = names.get(id);
    if (name === undefined) return [`font ${id}`];
    return loaded.has(fontFamilyFor(name)) ? [] : [name];
  });
}

/**
 * The font's cell height as Windows sees it, in ems: (usWinAscent + usWinDescent) / unitsPerEm.
 * GDI sizes a text's box from this; browsers report the hhea metrics instead, which differ
 * for the Jeppesen faces (0.82 against 1.01 em for Font15).
 */
export function readWinCellHeight(bytes: Uint8Array): number | undefined {
  if (bytes.length < 12) return undefined;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = v.getUint32(0);
  if (version !== 0x00010000 && version !== 0x74727565 && version !== 0x4f54544f) return undefined;
  const tables = v.getUint16(4);
  let head = -1;
  let os2 = -1;
  for (let i = 0; i < tables; i++) {
    const at = 12 + 16 * i;
    if (at + 16 > bytes.length) return undefined;
    const tag = String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);
    if (tag === 'head') head = v.getUint32(at + 8);
    if (tag === 'OS/2') os2 = v.getUint32(at + 8);
  }
  if (head < 0 || os2 < 0 || head + 20 > bytes.length || os2 + 78 > bytes.length) return undefined;
  const unitsPerEm = v.getUint16(head + 18);
  if (unitsPerEm === 0) return undefined;
  return (v.getUint16(os2 + 74) + v.getUint16(os2 + 76)) / unitsPerEm;
}

/** Maps a text record's font id to its Windows cell height in ems, where the font file gave one. */
export function fontCellResolver(names: ReadonlyMap<number, string>, cellHeights: Readonly<Record<string, number>>): (font: number) => number | undefined {
  const byFamily = new Map(Object.entries(cellHeights).map(([file, cell]) => [fontFamilyFor(file), cell]));
  return (font) => {
    const name = names.get(font);
    return name === undefined ? undefined : byFamily.get(fontFamilyFor(name));
  };
}

interface LoadedFonts {
  loaded: string[];
  failed: string[];
  /** Windows cell height in ems, by file name, for the files that loaded. */
  cellHeights: Record<string, number>;
}

export async function loadFonts(files: File[]): Promise<LoadedFonts> {
  const loaded: string[] = [];
  const failed: string[] = [];
  const cellHeights: Record<string, number> = {};
  await Promise.all(
    files.map(async (file) => {
      try {
        const bytes = await file.arrayBuffer();
        const face = new FontFace(fontFamilyFor(file.name), bytes);
        await face.load();
        document.fonts.add(face);
        loaded.push(file.name);
        const cell = readWinCellHeight(new Uint8Array(bytes));
        if (cell !== undefined) cellHeights[file.name] = cell;
      } catch {
        failed.push(file.name);
      }
    }),
  );
  const byName = (a: string, b: string) => a.localeCompare(b);
  return {loaded: loaded.sort(byName), failed: failed.sort(byName), cellHeights};
}
