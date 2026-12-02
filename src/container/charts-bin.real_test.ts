import {describe, expect, it} from 'vitest';
import {hasLocalData, localFile} from '../../test/local-data.ts';
import {readChartBytes, readChartsIndex} from './charts-bin.ts';

describe.skipIf(!hasLocalData)('Charts.bin (local data)', () => {
  it('indexes the whole container and the first chart starts with XO', async () => {
    const file = await localFile('Charts.bin');
    const index = await readChartsIndex(file);
    expect(index.size).toBeGreaterThan(70_000);
    const first = index.values().next().value!;
    const bytes = await readChartBytes(file, first);
    expect(bytes.length).toBe(first.size);
    expect(String.fromCharCode(bytes[0]!, bytes[1]!)).toBe('XO');
  });
});
