import {describe, expect, it} from 'vitest';
import {parseFms} from './fms.ts';
import {encodePlanParam, planFromUrl} from './url.ts';

const fms = [
  'I', '1100 Version', 'CYCLE 2611', 'ADEP KSFO', 'ADES KLAX', 'NUMENR 3',
  '1 KSFO ADEP 13.000000 37.618999 -122.375000',
  '2 ABC DRCT 0.000000 36.000000 -120.000000',
  '1 KLAX ADES 128.000000 33.942501 -118.408096',
  '',
].join('\n');

describe('planFromUrl', () => {
  it('round-trips an encoded .fms to the parsed plan', () => {
    const plan = planFromUrl('?plan=' + encodePlanParam(fms));
    expect(plan).toEqual(parseFms(fms));
    expect(plan && 'error' in plan).toBe(false);
  });
  it('returns null when there is no plan param', () => {
    expect(planFromUrl('')).toBeNull();
    expect(planFromUrl('?foo=bar')).toBeNull();
  });
  it('accepts a full URL', () => {
    expect(planFromUrl('https://x.test/?a=1&plan=' + encodePlanParam(fms))).toEqual(parseFms(fms));
  });
  it('encodes URL-safe with no padding', () => {
    const enc = encodePlanParam(fms + '???>>>');
    expect(enc).not.toMatch(/[+/=]/);
  });
  it('decodes with padding present or stripped', () => {
    const stripped = encodePlanParam(fms);
    const padded = stripped + '='.repeat((4 - (stripped.length % 4)) % 4);
    expect(planFromUrl('?plan=' + padded)).toEqual(parseFms(fms));
    expect(planFromUrl('?plan=' + stripped)).toEqual(parseFms(fms));
  });
  it('returns an error for garbage base64', () => {
    const r = planFromUrl('?plan=!!!not*base64!!!');
    expect(r).toHaveProperty('error');
  });
  it('returns an error for valid base64 that is not an .fms', () => {
    const r = planFromUrl('?plan=' + encodePlanParam('hello world'));
    expect(r).toHaveProperty('error');
  });
  it('returns an error for an empty plan param', () => {
    expect(planFromUrl('?plan=')).toHaveProperty('error');
  });
  it('handles non-ASCII UTF-8 without throwing', () => {
    expect(planFromUrl('?plan=' + encodePlanParam('日本語 ✈'))).toHaveProperty('error');
  });
});
