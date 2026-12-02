import {describe, expect, it} from 'vitest';
import {buildDbt} from '../../test/fixtures/build.ts';
import {openMemo} from '../dbf/memo.ts';
import {buildNotams, chartRefs, currentNotams, notamValidity} from './notams.ts';

describe('chartRefs', () => {
  it('the index numbers a NOTAM names in brackets', () => {
    expect(chartRefs('(10-3F) Crossing SIERRA and ALPHA at or above FL160')).toEqual(['10-3F']);
    expect(chartRefs('(12-1/12-2) RNAV (GNSS) RWY 12/30 suspended')).toEqual(['12-1', '12-2']);
    expect(chartRefs('AIRPORT (20-9), PARKING STANDS (20-9B), PARKING STANDS COORDS (20-9C), implemented')).toEqual(['20-9', '20-9B', '20-9C']);
    expect(chartRefs('(11-1) ILS Rwy 13L, see also (11-1)')).toEqual(['11-1']);
  });

  it("leaves out brackets that aren't index numbers", () => {
    expect(chartRefs('Phases (09-13 MAR 26) and RWY (07C/25C) CLSD; RNAV (GNSS) suspended')).toEqual([]);
  });
});

describe('buildNotams', () => {
  const {bytes, blocks} = buildDbt(['(10-9) TWY B CLSD', 'FIS freqs chgd', 'Old work, now done']);
  const row = (fields: Record<string, string>) => ({J5_3: 'USA', F5_14: 'K2', F5_6: 'KTST', TEXT: '', CNT_TYPE: 'Terminal', TEMPO: 'F', END_DATE: '', END_FIXED: 'F', UFN: 'F', WIE: 'F', EFF_DATE: '', EFF_FIXED: 'F', INDEX_NO: '', ...fields});
  const rows = [
    row({TEXT: String(blocks[0]), TEMPO: 'T', UFN: 'T', EFF_DATE: '20260628', EFF_FIXED: 'T'}),
    row({TEXT: String(blocks[1]), CNT_TYPE: 'Gen Tmnl', F5_6: '', WIE: 'T'}),
    row({TEXT: String(blocks[2]), END_DATE: '20261030', END_FIXED: 'T'}),
  ];
  const index = buildNotams(rows, openMemo(bytes), 'terminal');

  it("by airport and, for the country-wide ones (Gen Tmnl), by country; with the charts they name and when they're in force", () => {
    expect(index.byAirport.get('KTST')).toEqual([
      {text: '(10-9) TWY B CLSD', charts: ['10-9'], from: '2026-06-28', untilFurtherNotice: true, immediate: false, temporary: true, source: 'terminal'},
      {text: 'Old work, now done', charts: [], until: '2026-10-30', untilFurtherNotice: false, immediate: false, temporary: false, source: 'terminal'},
    ]);
    expect(index.byCountry.get('USA')).toEqual([{text: 'FIS freqs chgd', charts: [], untilFurtherNotice: false, immediate: true, temporary: false, source: 'terminal'}]);
  });

  it('currentNotams leaves out those that ended before today', () => {
    expect(currentNotams(index.byAirport.get('KTST') ?? [], '2026-11-15').map((n) => n.text)).toEqual(['(10-9) TWY B CLSD']);
    expect(currentNotams(index.byAirport.get('KTST') ?? [], '2026-10-30')).toHaveLength(2);
  });

  it('adds a second table (the VFR one) to the same index', () => {
    const vfr = buildDbt(['Gliding at weekends']);
    buildNotams([row({TEXT: String(vfr.blocks[0])})], openMemo(vfr.bytes), 'vfr', index);
    expect(index.byAirport.get('KTST')?.map((n) => n.source)).toEqual(['terminal', 'terminal', 'vfr']);
  });
});

describe('notamValidity', () => {
  const base = {text: '', charts: [], untilFurtherNotice: false, immediate: false, temporary: false, source: 'terminal' as const};
  it('says when a NOTAM is in force, in a sentence', () => {
    expect(notamValidity({...base, from: '2026-06-28', untilFurtherNotice: true, temporary: true})).toBe('From 28 Jun 2026, until further notice. Temporary.');
    expect(notamValidity({...base, immediate: true, until: '2026-12-30'})).toBe('With immediate effect, until 30 Dec 2026.');
    expect(notamValidity({...base, until: '2027-01-07'})).toBe('Until 7 Jan 2027.');
    expect(notamValidity(base)).toBe('');
  });
});
