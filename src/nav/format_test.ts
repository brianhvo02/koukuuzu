import {describe, expect, it} from 'vitest';
import {formatPosition, formatVariation} from './format.ts';

describe('formatPosition', () => {
  it('degrees and decimal minutes, hemisphere after', () => {
    expect(formatPosition(40.63992774, -73.77869165)).toBe('40°38.4′ N 73°46.7′ W');
    expect(formatPosition(-12.0213889, 0.5205555)).toBe('12°01.3′ S 0°31.2′ E');
  });

  it('carries 59.95 minutes into the next degree', () => {
    expect(formatPosition(10.99999, 20)).toBe('11°00.0′ N 20°00.0′ E');
  });
});

describe('formatVariation', () => {
  it('east positive, west negative, none is 0°', () => {
    expect(formatVariation(-13)).toBe('13° W');
    expect(formatVariation(1.5)).toBe('1.5° E');
    expect(formatVariation(0)).toBe('0°');
  });
});
