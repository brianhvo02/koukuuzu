import {describe, expect, it} from 'vitest';
import {hasLocalData, localFile} from '../../test/local-data.ts';
import {readChartsIndex} from '../container/charts-bin.ts';
import {parseDbf} from '../dbf/dbf.ts';
import {Catalog} from './catalog.ts';

const rows = async (name: string) => parseDbf(new Uint8Array(await (await localFile(name)).arrayBuffer())).rows;

describe.skipIf(!hasLocalData)('Catalog (local data)', () => {
  it('lists KJFK charts, nearly all of them present in Charts.bin', async () => {
    const index = await readChartsIndex(await localFile('Charts.bin'));
    const catalog = Catalog.build(await rows('Airports.dbf'), await rows('charts.dbf'), await rows('ctypes.dbf'), new Set(index.keys()));
    expect(catalog.searchAirports('KJFK')[0]!.icao).toBe('KJFK');
    const groups = catalog.chartsFor('KJFK');
    expect(groups.length).toBeGreaterThan(0);
    const all = groups.flatMap((g) => g.charts);
    for (const c of all) for (const v of [c.icao, c.fileName, c.chartType, c.indexNo, c.procId]) expect(typeof v).toBe('string');
    expect(all.filter((c) => c.available).length / all.length).toBeGreaterThan(0.9);
  });
});
