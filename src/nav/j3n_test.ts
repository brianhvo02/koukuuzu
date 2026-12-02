import {describe, expect, it} from 'vitest';
import {buildJ3n, j3nRecord} from '../../test/fixtures/build.ts';
import {openJ3n} from './j3n.ts';

const blob = (bytes: Uint8Array<ArrayBuffer>) => new Blob([bytes]);

describe('openJ3n', () => {
  it('reads the header, the index key, the string table and the fixed-size records', async () => {
    const records = [j3nRecord(16, [[0, 'u32', 0], [8, 'ascii', 'AAA']]), j3nRecord(16, [[0, 'u32', 1], [8, 'ascii', 'BBB']])];
    const table = await openJ3n(blob(buildJ3n({table: 5, recordSize: 16, key: 'Lat', strings: ['ONE', 'TWO'], records})));
    expect(table).toMatchObject({table: 5, recordSize: 16, count: 2, key: 'Lat', strings: ['ONE', 'TWO']});
    const all = await table.records();
    expect(all).toHaveLength(2);
    expect(String.fromCharCode(...all[1]!.subarray(8, 11))).toBe('BBB');
  });

  it('the strings are the last string-size bytes before the records, whatever the u32 before them holds', async () => {
    // As in AirportComm: the word before the strings is 0, not their count.
    const bytes = buildJ3n({table: 11, recordSize: 8, key: 'Airport Key', strings: ['KENNEDY', 'NEW YORK'], records: [j3nRecord(8, [])]});
    const keyEnd = 20 + 2 + 'Airport Key'.length + 1;
    new DataView(bytes.buffer).setUint32(keyEnd + 8, 0, true);
    expect((await openJ3n(blob(bytes))).strings).toEqual(['KENNEDY', 'NEW YORK']);
  });

  it('a table without strings has an empty string list', async () => {
    const table = await openJ3n(blob(buildJ3n({table: 6, recordSize: 8, key: 'Airport Key', records: [j3nRecord(8, [])]})));
    expect(table.strings).toEqual([]);
    expect(table.count).toBe(1);
  });

  it('rejects a file whose records do not end where the file does', async () => {
    const bytes = buildJ3n({table: 5, recordSize: 16, key: 'Lat', records: [j3nRecord(16, [])]});
    await expect(openJ3n(blob(bytes.slice(0, bytes.length - 3)))).rejects.toThrow(/not a navigation table/i);
  });
});
