// Corpus sweep: parse every chart in the owner's Charts.bin (and VFRCharts.bin) and report parse failures
// and undecoded record types.
//
//   KOKUZU_DATA=~/Downloads/Jeppesen node scripts/corpus/sweep.ts [--limit N] [--json out.json]

import {existsSync, openAsBlob} from 'node:fs';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {parseArgs} from 'node:util';
import {readChartBytes, readChartsIndex} from '../../src/container/charts-bin.ts';
import {parseTcl} from '../../src/tcl/parse.ts';

const {values} = parseArgs({options: {limit: {type: 'string'}, json: {type: 'string'}}});
const dataDir = process.env['KOKUZU_DATA'];
if (!dataDir) {
  console.error('Set KOKUZU_DATA to the folder that contains Common/TerminalCharts');
  process.exit(2);
}
const limit = values.limit === undefined ? Infinity : Number(values.limit);

interface Failure {
  chart: string;
  picture: number;
  offset: number | null;
  message: string;
}
interface TagStats {
  records: number;
  charts: number;
  examples: string[];
}

// Every container in the folder: the terminal charts, and the VFR charts when present.
const containers = ['Charts.bin', 'VFRCharts.bin'].filter((name) => existsSync(join(dataDir, 'Common', 'TerminalCharts', name)));
const failures: Failure[] = [];
const tags = new Map<number, TagStats>();
let charts = 0;
let pictures = 0;
const started = Date.now();

for (const container of containers) {
  const file = await openAsBlob(join(dataDir, 'Common', 'TerminalCharts', container));
  const index = await readChartsIndex(file);
  let inContainer = 0;
  for (const entry of index.values()) {
    if (charts >= limit) break;
    charts++;
    inContainer++;
    let pictureCount = 1;
    const bytes = await readChartBytes(file, entry);
    for (let picture = 1; picture <= pictureCount; picture++) {
      try {
        const list = parseTcl(bytes, picture);
        pictureCount = list.pictureCount;
        pictures++;
        for (const [tag, n] of list.unknownTags) {
          const s = tags.get(tag) ?? {records: 0, charts: 0, examples: []};
          s.records += n;
          s.charts++;
          if (s.examples.length < 3) s.examples.push(entry.name);
          tags.set(tag, s);
        }
      } catch (e) {
        const offset = e instanceof Error && 'offset' in e && typeof e.offset === 'number' ? e.offset : null;
        failures.push({chart: `${container}:${entry.name}`, picture, offset, message: e instanceof Error ? e.message : String(e)});
        break;
      }
    }
    if (charts % 10_000 === 0) console.error(`… ${charts} charts`);
  }
  console.log(`${container}: ${inContainer} charts`);
}

const hex = (n: number) => `0x${n.toString(16).padStart(2, '0')}`;
console.log(`Charts: ${charts}  pictures: ${pictures}  time: ${((Date.now() - started) / 1000).toFixed(1)} s`);
console.log(`Parse failures: ${failures.length}`);
for (const f of failures.slice(0, 20)) console.log(`  ${f.chart} picture ${f.picture} @${f.offset ?? '?'}: ${f.message}`);
console.log('\nUnknown tags:');
console.log('  tag    records     charts  examples');
for (const [tag, s] of [...tags].sort((a, b) => a[0] - b[0])) {
  console.log(`  ${hex(tag)} ${String(s.records).padStart(10)} ${String(s.charts).padStart(10)}  ${s.examples.join(', ')}`);
}

if (values.json) {
  const tagRows = [...tags].sort((a, b) => a[0] - b[0]).map(([tag, s]) => ({tag: hex(tag), ...s}));
  await writeFile(values.json, JSON.stringify({charts, pictures, failures, tags: tagRows}, null, 2));
}
process.exitCode = failures.length > 0 ? 1 : 0;
