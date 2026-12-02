// Maps the files of a picked folder onto the Jeppesen files the app needs.
// The owner may pick the Jeppesen folder, its Common folder, or the
// TerminalCharts folder itself; all three resolve the same way.

export interface PickedFile {
  /** Path relative to the picked folder, `/`-separated, without the picked folder's own name. */
  path: string;
  file: File;
}

export interface DataFolder {
  chartsBin: File;
  chartsDbf: File;
  ctypesDbf: File;
  airportsDbf: File;
  tfl?: File;
  tls?: File;
  /** The symbol file (lssdef.tcl): pictures that symbol line styles place along lines. */
  symbols?: File;
  fonts: File[];
  /** The VFR charts, when all three of their files are beside the terminal charts. */
  vfr?: {chartsBin: File; chartsDbf: File; airportsDbf: File};
  /** Navigation-database cycles found anywhere in the folder (the worker picks one). */
  nav: NavFiles[];
  /** The chart NOTAMs beside the charts: each table with its memo file, terminal then VFR. */
  notams: {table: File; memo: File; source: 'terminal' | 'vfr'}[];
  /** Country names by code (country.dbf). */
  countryDbf?: File;
}

/** One cycle of the navigation database: its J3N.xml and the tables the app reads. */
export interface NavFiles {
  xml: File;
  airport: File;
  runway: File;
  comm?: File;
  ils?: File;
  /** Minor airfields. */
  lowUse?: File;
  /** For the map: VORs, NDBs (terminal, enroute), waypoints (terminal, enroute), airway segments (low, high). */
  vor?: File;
  ndb: File[];
  waypoints: File[];
  airways: File[];
  /** Airspace tables and their boundary files: controlled airspace, then special use. */
  airspace: {table: File; boundaries: File}[];
  /** The 1° grid of minimum off-route altitudes, for the map's MORA shading. */
  mora?: File;
  /** Flight information regions and their boundary file. */
  fir?: {table: File; boundaries: File};
  /** Holding patterns. */
  holds?: File;
  /** SIDs and STARs, leg by leg. */
  sid?: File;
  star?: File;
  /** The tables procedures name fixes from, by table number: VHFNavaid, NDBTerm, NDBEnrt, WaypointTerm, WaypointEnrt, Airport, Runway. */
  fixTables: (File | undefined)[];
  /** The obstacle tables, by lower-case name (ObstacleGE1000.J3N …; see nav/obstacle.ts). */
  obstacles: Map<string, File>;
}

const REQUIRED_FILES = ['Charts.bin', 'charts.dbf', 'ctypes.dbf', 'Airports.dbf'] as const;

export class MissingDataError extends Error {
  override name = 'MissingDataError';
  readonly missing: string[];
  constructor(missing: string[]) {
    super(`The picked folder is missing ${missing.join(', ')}`);
    this.missing = missing;
  }
}

const FONT_EXTENSIONS = /\.(jtf|ttf)$/i;

function split(path: string): {dir: string; base: string} {
  const parts = path.split('/').filter((p) => p !== '');
  const base = parts.pop() ?? '';
  return {dir: parts.join('/').toLowerCase(), base};
}

function parentOf(dir: string): string {
  const i = dir.lastIndexOf('/');
  return i === -1 ? '' : dir.slice(0, i);
}

export function resolveDataFolder(files: PickedFile[]): DataFolder {
  // Index files by directory, then by lower-case name.
  const byDir = new Map<string, Map<string, File>>();
  for (const {path, file} of files) {
    const {dir, base} = split(path);
    let names = byDir.get(dir);
    if (!names) byDir.set(dir, (names = new Map()));
    names.set(base.toLowerCase(), file);
  }

  // The chart directory is the one holding the most required files;
  // ties go to a directory named TerminalCharts.
  let chartDir: string | undefined;
  let best = 0;
  for (const [dir, names] of byDir) {
    const score = REQUIRED_FILES.filter((n) => names.has(n.toLowerCase())).length;
    const preferred = dir.endsWith('terminalcharts');
    if (score > best || (score === best && score > 0 && preferred)) {
      chartDir = dir;
      best = score;
    }
  }

  const names = chartDir === undefined ? new Map<string, File>() : byDir.get(chartDir)!;
  const missing = REQUIRED_FILES.filter((n) => !names.has(n.toLowerCase()));
  if (missing.length > 0) throw new MissingDataError([...missing]);

  // Fonts live in a Fonts folder next to TerminalCharts. When TerminalCharts
  // itself was picked (chartDir is ''), that sibling isn't visible.
  let fontsDir: string | undefined;
  if (chartDir !== '') {
    const parent = parentOf(chartDir!);
    fontsDir = parent === '' ? 'fonts' : `${parent}/fonts`;
  }
  const fontFiles = fontsDir === undefined ? [] : [...(byDir.get(fontsDir)?.values() ?? [])];
  const fonts = fontFiles.filter((f) => FONT_EXTENSIONS.test(f.name));
  fonts.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const get = (n: string) => names.get(n.toLowerCase());
  return {
    chartsBin: get('Charts.bin')!,
    chartsDbf: get('charts.dbf')!,
    ctypesDbf: get('ctypes.dbf')!,
    airportsDbf: get('Airports.dbf')!,
    tfl: get('jeppesen.tfl'),
    tls: get('jeppesen.tls'),
    symbols: get('lssdef.tcl'),
    notams: (
      [
        ['notams', 'terminal'],
        ['vfrntms', 'vfr'],
      ] as const
    ).flatMap(([n, source]) => {
      const [table, memo] = [get(`${n}.dbf`), get(`${n}.dbt`)];
      return table && memo ? [{table, memo, source}] : [];
    }),
    countryDbf: get('country.dbf'),
    fonts,
    vfr: vfrFiles(get('VFRCharts.bin'), get('vfrchrts.dbf'), get('vfrapts.dbf')),
    nav: [...byDir.values()].flatMap((n) => {
      const xml = n.get('j3n.xml');
      const airport = n.get('airport.j3n');
      const runway = n.get('runway.j3n');
      return xml && airport && runway ? [{xml, airport, runway, comm: n.get('airportcomm.j3n'), ils: n.get('ils.j3n'), lowUse: n.get('lowuseapt.j3n'), vor: n.get('vhfnavaid.j3n'), ndb: present(n, 'ndbterm.j3n', 'ndbenrt.j3n'), waypoints: present(n, 'waypointterm.j3n', 'waypointenrt.j3n'), airways: present(n, 'airwayseglo.j3n', 'airwayseghi.j3n'), airspace: withBoundaries(n, 'ctrlarsp', 'suarsp'), mora: n.get('gridmora.j3n'), fir: withBoundaries(n, 'fironly')[0], holds: n.get('holdpat.j3n'), sid: n.get('sidpathterm.j3n'), star: n.get('starpathterm.j3n'), fixTables: ['vhfnavaid', 'ndbterm', 'ndbenrt', 'waypointterm', 'waypointenrt', 'airport', 'runway'].map((t) => n.get(`${t}.j3n`)), obstacles: new Map([...n].filter(([name]) => name.startsWith('obstacle')))}] : [];
    }),
  };
}

/** The named files that are in the folder, in the order named. */
function present(files: Map<string, File>, ...names: string[]): File[] {
  return names.flatMap((name) => files.get(name) ?? []);
}

/** The named tables that are in the folder together with their boundary (.J3G) files. */
function withBoundaries(files: Map<string, File>, ...names: string[]): NavFiles['airspace'] {
  return names.flatMap((name) => {
    const table = files.get(`${name}.j3n`);
    const boundaries = files.get(`${name}.j3g`);
    return table && boundaries ? [{table, boundaries}] : [];
  });
}

function vfrFiles(chartsBin?: File, chartsDbf?: File, airportsDbf?: File): DataFolder['vfr'] {
  return chartsBin && chartsDbf && airportsDbf ? {chartsBin, chartsDbf, airportsDbf} : undefined;
}
