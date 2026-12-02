// Maps the files of a picked X-Plane folder onto the navigation files the app reads.
// The owner may pick Custom Data itself or the X-Plane 12 folder holding it. Exactly one
// base is chosen (the first holding earth_nav.dat); no file is ever taken from another.

import type {DirHandle} from './pick.ts';
import type {RemoteAptDat} from '../xplane/aptdat-source.ts';
import type {PickedFile} from './resolve.ts';

export interface XplaneFolder {
  /** Where earth_nav.dat was found, relative to the picked folder: '', 'Custom Data/' or 'Resources/default data/'. */
  base: string;
  navDat: File;
  fixDat?: File;
  awyDat?: File;
  holdDat?: File;
  msaDat?: File;
  moraDat?: File;
  aptmetaDat?: File;
  /** airspaces/airspace.txt */
  airspaceTxt?: File;
  /** 1200 atc data/Earth nav data/atc.dat */
  atcDat?: File;
  /** global scenery/global airports/earth nav data/apt.dat, found from the picked root; only an X-Plane 12 layout (Custom Data or default data as base) has it. */
  aptDat?: File;
  /** Server mode: apt.dat read over HTTP (see xplane/aptdat-source.ts), in place of `aptDat`. */
  remoteAptDat?: RemoteAptDat;
  /** What the status bar says in place of 'apt.dat' when it is missing, if the file can't be had for a reason worth naming. */
  aptDatMissing?: string;
  cycleJson?: File;
  cycleInfo?: File;
  /** CIFP files by upper-case ICAO, when the picked list has them (the folder walk skips CIFP). */
  cifp: Map<string, File>;
  /** The chosen base folder's directory handle, when the browser gave one: CIFP is read from it per airport. */
  baseDir?: DirHandle;
}

export class MissingXplaneDataError extends Error {
  override name = 'MissingXplaneDataError';
  constructor() {
    super('The picked folder has no earth_nav.dat (pick X-Plane\'s Custom Data folder, or the X-Plane folder itself)');
  }
}

/** The places earth_nav.dat may live, in order, as [lower-case prefix, display form]. */
const BASES: readonly (readonly [string, string])[] = [
  ['', ''],
  ['custom data/', 'Custom Data/'],
  ['resources/default data/', 'Resources/default data/'],
];

/** Part-1 files the status bar reports when missing, in display order: [name shown, XplaneFolder key]. */
const PART_ONE = [
  ['earth_fix.dat', 'fixDat'],
  ['earth_awy.dat', 'awyDat'],
  ['earth_hold.dat', 'holdDat'],
  ['earth_msa.dat', 'msaDat'],
  ['earth_mora.dat', 'moraDat'],
  ['earth_aptmeta.dat', 'aptmetaDat'],
  ['airspace.txt', 'airspaceTxt'],
  ['atc.dat', 'atcDat'],
] as const satisfies readonly (readonly [string, keyof XplaneFolder])[];

/** The handle of `base` ('', 'Custom Data/', 'Resources/default data/') under the picked root; undefined when it can't be found. */
async function findBaseDir(root: DirHandle, base: string): Promise<DirHandle | undefined> {
  let dir = root;
  for (const segment of base.split('/').filter((p) => p !== '')) {
    let next: DirHandle | undefined;
    try {
      next = await dir.getDirectoryHandle?.(segment);
    } catch {
      // Case differs, perhaps: look through the entries.
    }
    if (!next) {
      try {
        for await (const entry of dir.values()) {
          if (entry.kind === 'directory' && entry.name.toLowerCase() === segment.toLowerCase()) next = entry;
        }
      } catch {
        return undefined;
      }
    }
    if (!next) return undefined;
    dir = next;
  }
  return dir;
}

/** As resolveXplaneFolder, and the chosen base's directory handle found from the picked root. */
export async function resolveXplaneFolderWithRoot(files: PickedFile[], root?: DirHandle): Promise<XplaneFolder> {
  const folder = resolveXplaneFolder(files);
  if (root) folder.baseDir = await findBaseDir(root, folder.base);
  return folder;
}

export function resolveXplaneFolder(files: PickedFile[]): XplaneFolder {
  const byPath = new Map<string, File>();
  for (const {path, file} of files) {
    byPath.set(path.split('/').filter((p) => p !== '').join('/').toLowerCase(), file);
  }

  for (const [prefix, base] of BASES) {
    const navDat = byPath.get(`${prefix}earth_nav.dat`);
    if (!navDat) continue;
    const get = (name: string) => byPath.get(`${prefix}${name}`);
    const cifpPrefix = `${prefix}cifp/`;
    const cifp = new Map<string, File>();
    for (const [path, file] of byPath) {
      const name = path.startsWith(cifpPrefix) ? path.slice(cifpPrefix.length) : '';
      if (name.endsWith('.dat') && !name.includes('/')) cifp.set(name.slice(0, -4).toUpperCase(), file);
    }
    return {
      base,
      navDat,
      fixDat: get('earth_fix.dat'),
      awyDat: get('earth_awy.dat'),
      holdDat: get('earth_hold.dat'),
      msaDat: get('earth_msa.dat'),
      moraDat: get('earth_mora.dat'),
      aptmetaDat: get('earth_aptmeta.dat'),
      airspaceTxt: get('airspaces/airspace.txt'),
      atcDat: get('1200 atc data/earth nav data/atc.dat'),
      // Only the X-Plane 12 folder holds the global airports beside Custom Data.
      aptDat: base === 'Custom Data/' || base === 'Resources/default data/' ? byPath.get('global scenery/global airports/earth nav data/apt.dat') : undefined,
      cycleJson: get('cycle.json'),
      cycleInfo: get('cycle_info.txt'),
      cifp,
    };
  }
  throw new MissingXplaneDataError();
}

/** "2611" from cycle.json's "cycle", else the first 4-digit AIRAC in cycle_info.txt, else undefined. */
export async function readXplaneCycle(folder: XplaneFolder): Promise<string | undefined> {
  if (folder.cycleJson) {
    try {
      const cycle = (JSON.parse(await folder.cycleJson.text()) as {cycle?: unknown} | null)?.cycle;
      if (typeof cycle === 'string' || typeof cycle === 'number') {
        const text = String(cycle).trim();
        if (text !== '') return text;
      }
    } catch {
      // Unreadable cycle.json: try cycle_info.txt.
    }
  }
  if (folder.cycleInfo) {
    for (const line of (await folder.cycleInfo.text()).split(/\r?\n/)) {
      const match = /airac\D*?(\d{4})(?!\d)/i.exec(line);
      if (match) return match[1];
    }
  }
  return undefined;
}

/** Names of the part-1 files that are missing, for the status bar: e.g. ['airspace.txt', 'atc.dat']. */
export function missingXplaneFiles(folder: XplaneFolder): string[] {
  const missing: string[] = PART_ONE.filter(([, key]) => folder[key] === undefined).map(([name]) => name);
  if (!folder.aptDat && !folder.remoteAptDat) missing.push(folder.aptDatMissing ?? 'apt.dat');
  return missing;
}
