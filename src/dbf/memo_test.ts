import {describe, expect, it} from 'vitest';
import {buildDbt} from '../../test/fixtures/build.ts';
import {openMemo} from './memo.ts';

describe('dBASE memo file (.dbt)', () => {
  it('reads a text by its first block, Windows-1252, including one that runs over several blocks', () => {
    const long = `Phase 1: ${'TWY B CLSD. '.repeat(60)}end`;
    const {bytes, blocks} = buildDbt(['(10-3F) Crossing SIERRA at or above FL160', long, 'Zürich 5 NM, 090°']);
    const memo = openMemo(bytes);
    expect(memo.read(blocks[0]!)).toBe('(10-3F) Crossing SIERRA at or above FL160');
    expect(memo.read(blocks[1]!)).toBe(long);
    expect(memo.read(blocks[2]!)).toBe('Zürich 5 NM, 090°');
  });

  it('gives an empty text for a block that holds none', () => {
    const {bytes} = buildDbt(['one']);
    expect(openMemo(bytes).read(0)).toBe('');
    expect(openMemo(bytes).read(99)).toBe('');
  });
});
