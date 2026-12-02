// Airport and chart catalog built from the Jeppesen DBF tables.
import {normaliseChartName} from '../container/charts-bin.ts';

export interface Airport {
  icao: string;
  name: string;
  city: string;
  region: string;
  /** From the navigation database, when the folder has one. */
  iata?: string;
  /** False for an airport that is only in the navigation database. */
  hasCharts?: boolean;
}

/** Exact ICAO first, then exact IATA, then ICAO prefix, then name or city containing the query. */
export function rankAirports(airports: readonly Airport[], query: string, limit = DEFAULT_LIMIT): Airport[] {
  const q = query.trim().toUpperCase();
  if (q === '') return [];
  const exact: Airport[] = [];
  const iata: Airport[] = [];
  const prefix: Airport[] = [];
  const contains: Airport[] = [];
  for (const airport of airports) {
    if (airport.icao === q) exact.push(airport);
    else if (airport.iata === q) iata.push(airport);
    else if (airport.icao.startsWith(q)) prefix.push(airport);
    else if (airport.name.toUpperCase().includes(q) || airport.city.toUpperCase().includes(q)) contains.push(airport);
  }
  const byIcao = (a: Airport, b: Airport) => (a.icao < b.icao ? -1 : a.icao > b.icao ? 1 : 0);
  return [...exact, ...iata, ...prefix.sort(byIcao), ...contains.sort(byIcao)].slice(0, limit);
}

export interface ChartRecord {
  icao: string;
  /** Upper-case chart file name without extension; matches Charts.bin index keys. */
  fileName: string;
  chartType: string;
  indexNo: string;
  procId: string;
  dateEff: string;
  trimSize: string;
  georef: boolean;
  /** False when the chart is listed in charts.dbf but missing from Charts.bin. */
  available: boolean;
  /** Which container holds it: Charts.bin (terminal) or VFRCharts.bin. */
  source: ChartSource;
}

export type ChartSource = 'terminal' | 'vfr';

/** The VFR catalog: vfrapts.dbf, vfrchrts.dbf and the names in VFRCharts.bin. */
export interface VfrTables {
  airports: Row[];
  charts: Row[];
  available: ReadonlySet<string>;
}

export interface ChartGroup {
  category: string;
  charts: ChartRecord[];
}

type Row = Record<string, string>;

const OTHER = 'Other';
/** VFR charts get one group of their own, after the terminal charts' groups. */
const VFR = 'VFR';
const DEFAULT_LIMIT = 50;

function field(row: Row, name: string): string {
  return (row[name] ?? '').trim();
}

function stripExtension(name: string): string {
  return normaliseChartName(name).replace(/\.[A-Z0-9]{1,4}$/, '');
}

/** Compares index numbers like "10-9A" and "10-10" segment by segment, numbers numerically. */
function compareIndexNo(a: string, b: string): number {
  const pa = a.split(/(\d+)/);
  const pb = b.split(/(\d+)/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? '';
    const y = pb[i] ?? '';
    if (x === y) continue;
    const nx = /^\d+$/.test(x) ? Number(x) : NaN;
    const ny = /^\d+$/.test(y) ? Number(y) : NaN;
    if (!Number.isNaN(nx) && !Number.isNaN(ny)) return nx - ny;
    return x < y ? -1 : 1;
  }
  return 0;
}

export class Catalog {
  private readonly airports: Airport[];
  private readonly chartsByIcao: Map<string, ChartRecord[]>;
  private readonly types: Map<string, {category: string; type: string}>;

  private constructor(
    airports: Airport[],
    chartsByIcao: Map<string, ChartRecord[]>,
    types: Map<string, {category: string; type: string}>,
  ) {
    this.airports = airports;
    this.chartsByIcao = chartsByIcao;
    this.types = types;
  }

  static build(airports: Row[], charts: Row[], ctypes: Row[], available: ReadonlySet<string>, vfr?: VfrTables): Catalog {
    const types = new Map<string, {category: string; type: string}>();
    for (const row of ctypes) {
      types.set(field(row, 'CHART_TYPE'), {category: field(row, 'CATEGORY'), type: field(row, 'TYPE')});
    }

    const byIcao = new Map<string, ChartRecord[]>();
    const rows: [Row, ChartSource][] = [...charts.map((r): [Row, ChartSource] => [r, 'terminal']), ...(vfr?.charts ?? []).map((r): [Row, ChartSource] => [r, 'vfr'])];
    for (const [row, source] of rows) {
      const icao = field(row, 'F5_6').toUpperCase();
      const fileName = stripExtension(field(row, 'FILENAM_BA'));
      const record: ChartRecord = {
        icao,
        fileName,
        chartType: field(row, 'CHART_TYPE'),
        indexNo: field(row, 'INDEX_NO'),
        procId: field(row, 'PROC_ID'),
        dateEff: field(row, 'DATE_EFF'),
        trimSize: field(row, 'TRIM_SIZE'),
        georef: field(row, 'GEOREF').toUpperCase() === 'Y',
        available: (source === 'vfr' ? vfr!.available : available).has(fileName),
        source,
      };
      const list = byIcao.get(icao);
      if (list) list.push(record);
      else byIcao.set(icao, [record]);
    }

    const airportList = airports.map((row) => ({
      icao: field(row, 'F5_6').toUpperCase(),
      name: field(row, 'ARPT_NAME'),
      city: field(row, 'CITY'),
      region: field(row, 'ST_PR'),
    }));
    // VFR-only airfields join the search; an airport in both lists keeps its terminal entry.
    const known = new Set(airportList.map((a) => a.icao));
    for (const row of vfr?.airports ?? []) {
      const icao = field(row, 'F5_6').toUpperCase();
      if (known.has(icao)) continue;
      known.add(icao);
      airportList.push({icao, name: field(row, 'ARPT_NAM_N'), city: field(row, 'CITY_NAM_N'), region: field(row, 'ST_PR')});
    }
    return new Catalog(airportList, byIcao, types);
  }

  searchAirports(query: string, limit = DEFAULT_LIMIT): Airport[] {
    return rankAirports(this.airports, query, limit);
  }

  /** Every airport in the catalog, for merging with other sources. */
  allAirports(): readonly Airport[] {
    return this.airports;
  }

  chartsFor(icao: string): ChartGroup[] {
    const charts = this.chartsByIcao.get(icao.trim().toUpperCase()) ?? [];
    const groups = new Map<string, ChartRecord[]>();
    for (const chart of charts) {
      const category = chart.source === 'vfr' ? VFR : this.types.get(chart.chartType)?.category || OTHER;
      const list = groups.get(category);
      if (list) list.push(chart);
      else groups.set(category, [chart]);
    }
    const rank = (c: string) => (c === VFR ? 2 : c === OTHER ? 1 : 0);
    const ordered = [...groups.entries()].sort(([a, ca], [b, cb]) => {
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
      return compareIndexNo(firstIndex(ca), firstIndex(cb)) || (a < b ? -1 : 1);
    });
    return ordered.map(([category, list]) => ({
      category,
      charts: [...list].sort((x, y) => compareIndexNo(x.indexNo, y.indexNo) || (x.procId < y.procId ? -1 : 1)),
    }));
  }

  chartType(code: string): {category: string; type: string} | undefined {
    return this.types.get(code);
  }
}

function firstIndex(charts: ChartRecord[]): string {
  return charts.reduce((min, c) => (compareIndexNo(c.indexNo, min) < 0 ? c.indexNo : min), charts[0]?.indexNo ?? '');
}
