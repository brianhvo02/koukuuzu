// The symbol file (lssdef.tcl): a TCL file whose pictures are the symbols that
// symbol line styles place along a line.

import {parseTcl, readPictureNames} from './parse.ts';
import {commandBox, type Box, type SymbolPicture} from './symbol-line.ts';

/** Every picture of a symbol file, by name. */
export function parseSymbolFile(bytes: Uint8Array): Map<string, SymbolPicture> {
  const out = new Map<string, SymbolPicture>();
  readPictureNames(bytes).forEach((name, i) => {
    const list = parseTcl(bytes, i + 1);
    const box: Box = {left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity};
    for (const c of list.commands) {
      const b = commandBox(c);
      if (!b) continue;
      box.left = Math.min(box.left, b.left);
      box.top = Math.min(box.top, b.top);
      box.right = Math.max(box.right, b.right);
      box.bottom = Math.max(box.bottom, b.bottom);
    }
    if (box.left > box.right) return;
    out.set(name, {commands: list.commands, box, unitScale: list.unitScale});
  });
  return out;
}
