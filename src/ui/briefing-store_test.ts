import {readFileSync} from 'node:fs';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {Briefing} from '../flightplan/briefing.ts';
import {fromSimbrief} from '../flightplan/simbrief.ts';
import {loadStoredBriefing, storeBriefing} from './briefing-store.ts';

const ofp = JSON.parse(readFileSync(new URL('../../e2e/fixtures/simbrief.json', import.meta.url), 'utf8')) as unknown;
const parsed = fromSimbrief(ofp);
if ('error' in parsed) throw new Error(parsed.error);
const base: Briefing = parsed;

const LIMIT = 50_000;

/** A localStorage whose setItem throws QuotaExceededError when the value is over LIMIT characters. */
function stubStorage(): Map<string, string> {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (v.length > LIMIT) throw new DOMException('full', 'QuotaExceededError');
      data.set(k, v);
    },
    removeItem: (k: string) => void data.delete(k),
  });
  return data;
}

describe('briefing store', () => {
  let data: Map<string, string>;
  beforeEach(() => {
    data = stubStorage();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('stores a small briefing whole and loads it back equal', () => {
    const b = {...base, document: {html: '<p>OFP</p>', pdfUrl: 'https://example.test/ofp.pdf'}};
    expect(storeBriefing(b)).toBe('full');
    expect(loadStoredBriefing()).toEqual(b);
  });

  it('drops the document html when the whole briefing is too big, and keeps the PDF link', () => {
    const b = {...base, document: {html: 'x'.repeat(LIMIT + 1), pdfUrl: 'https://example.test/ofp.pdf'}};
    expect(storeBriefing(b)).toBe('without-document');
    const back = loadStoredBriefing();
    expect(back?.document?.html).toBeUndefined();
    expect(back?.document?.pdfUrl).toBe('https://example.test/ofp.pdf');
  });

  it("returns 'none' when even the trimmed briefing does not fit", () => {
    const b = {...base, aircraft: {icao: 'X'.repeat(LIMIT + 1)}, document: {html: '<p>x</p>'}};
    expect(storeBriefing(b)).toBe('none');
    expect(loadStoredBriefing()).toBeNull();
  });

  it('removes the key for null', () => {
    storeBriefing(base);
    expect(data.has('koukuuzu.briefing')).toBe(true);
    expect(storeBriefing(null)).toBe('none');
    expect(data.has('koukuuzu.briefing')).toBe(false);
  });

  it('loads a bad stored value as null', () => {
    data.set('koukuuzu.briefing', '{bad');
    expect(loadStoredBriefing()).toBeNull();
    data.set('koukuuzu.briefing', '{"version":2}');
    expect(loadStoredBriefing()).toBeNull();
  });
});
