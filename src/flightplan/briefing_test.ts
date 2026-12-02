import {describe, expect, it} from 'vitest';
import {isBriefing, withoutDocumentHtml, type Briefing} from './briefing.ts';

const MIN: Briefing = {
  version: 1,
  source: {kind: 'simbrief'},
  plan: {
    origin: 'KTST', dest: 'KNOC', airports: ['KTST', 'KNOC'],
    points: [
      {ident: 'KTST', lat: 10, lon: 20, kind: 'airport'},
      {ident: 'KNOC', lat: 11, lon: 21, kind: 'airport'},
    ],
  } as unknown as Briefing['plan'],
  units: 'lb',
  origin: {icao: 'KTST', lat: 10, lon: 20},
  dest: {icao: 'KNOC', lat: 11, lon: 21},
  alternates: [],
  cruise: {steps: []},
  fuel: {},
  weights: {},
  times: {},
  navlog: [],
};

describe('isBriefing', () => {
  it('accepts a minimal briefing', () => {
    expect(isBriefing(MIN)).toBe(true);
  });
  it('rejects malformed values', () => {
    expect(isBriefing(null)).toBe(false);
    expect(isBriefing({})).toBe(false);
    expect(isBriefing({...MIN, version: 2})).toBe(false);
    expect(isBriefing({...MIN, plan: {origin: 'KTST'}})).toBe(false);
    expect(isBriefing({...MIN, navlog: [{ident: 'X', kind: 'fix', lat: NaN, lon: 1}]})).toBe(false);
    expect(isBriefing({...MIN, units: 'stone'})).toBe(false);
    expect(isBriefing({...MIN, cruise: {}})).toBe(false);
    expect(isBriefing({...MIN, fuel: null})).toBe(false);
    expect(isBriefing({...MIN, alternates: [{icao: 'KALT', lat: NaN, lon: 0}]})).toBe(false);
  });
  it('rejects a briefing without a known source', () => {
    expect(isBriefing({...MIN, source: undefined})).toBe(false);
    expect(isBriefing({...MIN, source: {kind: 'x'}})).toBe(false);
    expect(isBriefing({...MIN, source: {kind: 'kouro'}})).toBe(true);
  });
  it('rejects bad steps, extras and winds aloft', () => {
    expect(isBriefing({...MIN, cruise: {steps: [{at: 'KTST', fl: 350}]}})).toBe(true);
    expect(isBriefing({...MIN, cruise: {steps: [{at: 'KTST'}]}})).toBe(false);
    expect(isBriefing({...MIN, cruise: {steps: [{at: 3, fl: 350}]}})).toBe(false);
    expect(isBriefing({...MIN, cruise: {steps: [null]}})).toBe(false);
    expect(isBriefing({...MIN, fuel: {extras: [{label: 'Tankering', fuel: 100}]}})).toBe(true);
    expect(isBriefing({...MIN, fuel: {extras: {label: 'Tankering', fuel: 100}}})).toBe(false);
    const fix = {ident: 'X', kind: 'fix', lat: 1, lon: 1};
    expect(isBriefing({...MIN, navlog: [{...fix, windsAloft: [{altitudeFt: 30000}]}]})).toBe(true);
    expect(isBriefing({...MIN, navlog: [{...fix, windsAloft: 'calm'}]})).toBe(false);
  });
});

describe('withoutDocumentHtml', () => {
  it('drops the html and keeps the rest, leaving the input unchanged', () => {
    const b: Briefing = {...MIN, document: {html: '<pre>x</pre>', pdfUrl: 'https://x/y.pdf'}};
    const out = withoutDocumentHtml(b);
    expect(out.document).toEqual({pdfUrl: 'https://x/y.pdf'});
    expect(b.document).toEqual({html: '<pre>x</pre>', pdfUrl: 'https://x/y.pdf'});
  });
});
