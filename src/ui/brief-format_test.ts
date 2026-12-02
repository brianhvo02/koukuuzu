import {describe, expect, it} from 'vitest';
import {formatDuration, formatFl, formatQty, formatUtc, httpsUrl, overLimit} from './brief-format.ts';

describe('overLimit', () => {
  it('is true only when a max is given and the plan is over it', () => {
    expect(overLimit({planned: 41000, max: 41000})).toBe(false);
    expect(overLimit({planned: 41001, max: 41000})).toBe(true);
    expect(overLimit({planned: 5})).toBe(false);
    expect(overLimit(undefined)).toBe(false);
  });
});

describe('formatFl', () => {
  it('writes feet as a flight level', () => {
    expect(formatFl(35000)).toBe('FL350');
    expect(formatFl(9000)).toBe('FL090');
  });
  it('shows a dash when missing', () => {
    expect(formatFl(undefined)).toBe('—');
  });
});

describe('formatQty', () => {
  it('groups thousands and names the unit', () => {
    expect(formatQty(4454, 'lb')).toBe('4,454 lb');
    expect(formatQty(812, 'kg')).toBe('812 kg');
    expect(formatQty(0, 'kg')).toBe('0 kg');
  });
  it('shows a dash when missing', () => {
    expect(formatQty(undefined, 'lb')).toBe('—');
  });
});

describe('formatDuration', () => {
  it('writes hours and minutes', () => {
    expect(formatDuration(1800)).toBe('0:30');
    expect(formatDuration(39990)).toBe('11:06');
    expect(formatDuration(0)).toBe('0:00');
  });
  it('shows a dash when missing', () => {
    expect(formatDuration(undefined)).toBe('—');
  });
});

describe('formatUtc', () => {
  it('writes the UTC time as hhmmZ', () => {
    expect(formatUtc(Date.UTC(2026, 10, 18, 7, 24, 47))).toBe('0724Z');
    expect(formatUtc(Date.UTC(2026, 10, 18, 23, 5))).toBe('2305Z');
  });
  it('shows a dash when missing', () => {
    expect(formatUtc(undefined)).toBe('—');
  });
});

describe('httpsUrl', () => {
  it('keeps an https link', () => {
    expect(httpsUrl('https://www.simbrief.com/ofp/flightplans/X.pdf')).toBe('https://www.simbrief.com/ofp/flightplans/X.pdf');
  });
  it('drops anything else', () => {
    expect(httpsUrl(undefined)).toBeUndefined();
    expect(httpsUrl('')).toBeUndefined();
    expect(httpsUrl('X.pdf')).toBeUndefined();
    expect(httpsUrl('http://www.simbrief.com/X.pdf')).toBeUndefined();
    expect(httpsUrl('javascript:alert(1)')).toBeUndefined();
    expect(httpsUrl('data:text/html,x')).toBeUndefined();
  });
});
