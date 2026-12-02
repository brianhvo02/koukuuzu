import {describe, expect, it} from 'vitest';
import {latestOnly} from './latest.ts';

describe('latestOnly', () => {
  it('a request stays current until a newer one begins', () => {
    const begin = latestOnly();
    const first = begin();
    expect(first()).toBe(true);
    const second = begin();
    expect(first()).toBe(false);
    expect(second()).toBe(true);
  });

  it('separate gates do not affect each other', () => {
    const charts = latestOnly();
    const airports = latestOnly();
    const chart = charts();
    airports();
    expect(chart()).toBe(true);
  });
});
