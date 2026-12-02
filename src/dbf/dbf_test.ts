import {describe, expect, it} from 'vitest';
import {buildDbf} from '../../test/fixtures/build.ts';
import {DbfError, parseDbf} from './dbf.ts';

const fields = [
  {name: 'F5_6', length: 4},
  {name: 'ARPT_NAME', length: 12},
  {name: 'DATE_EFF', type: 'D', length: 8},
];

describe('parseDbf', () => {
  it('parses fields and rows', () => {
    const table = parseDbf(buildDbf(fields, [{F5_6: 'KJFK', ARPT_NAME: 'KENNEDY', DATE_EFF: '20261106'}]));
    expect(table.fields).toEqual([
      {name: 'F5_6', type: 'C', length: 4},
      {name: 'ARPT_NAME', type: 'C', length: 12},
      {name: 'DATE_EFF', type: 'D', length: 8},
    ]);
    expect(table.rows).toEqual([{F5_6: 'KJFK', ARPT_NAME: 'KENNEDY', DATE_EFF: '20261106'}]);
  });

  it('skips deleted rows', () => {
    const table = parseDbf(
      buildDbf(fields, [
        {F5_6: 'AAAA', _deleted: true},
        {F5_6: 'BBBB'},
      ]),
    );
    expect(table.rows.map((r) => r['F5_6'])).toEqual(['BBBB']);
  });

  it('trims padding', () => {
    const table = parseDbf(buildDbf(fields, [{F5_6: 'EG', ARPT_NAME: '  LONDON  '}]));
    expect(table.rows[0]).toMatchObject({F5_6: 'EG', ARPT_NAME: 'LONDON'});
  });

  it('decodes bytes above 0x7f as latin1', () => {
    const table = parseDbf(buildDbf(fields, [{F5_6: 'LFPG', ARPT_NAME: 'ORLÉANS'}]));
    expect(table.rows[0]!['ARPT_NAME']).toBe('ORLÉANS');
  });

  it('rejects a file whose records run past the end', () => {
    const bytes = buildDbf(fields, [{F5_6: 'KJFK'}, {F5_6: 'KLGA'}]);
    expect(() => parseDbf(bytes.slice(0, bytes.length - 20))).toThrow(DbfError);
  });
});
