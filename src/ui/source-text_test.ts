import {describe, expect, it} from 'vitest';
import {briefingSource, sourceText} from './source-text.ts';

describe('sourceText', () => {
  it('gives the day, month and UTC time', () => {
    expect(sourceText({label: 'SimBrief', at: Date.UTC(2026, 10, 18, 7, 24, 47)})).toBe('SimBrief · 18 Nov 0724Z');
    expect(sourceText({label: 'SimBrief', at: Date.UTC(2026, 0, 5, 0, 3)})).toBe('SimBrief · 5 Jan 0003Z');
  });
  it('is just the label without a time', () => {
    expect(sourceText({label: 'SimBrief'})).toBe('SimBrief');
  });
});

describe('briefingSource', () => {
  it('names each source by its own label', () => {
    expect(briefingSource({kind: 'simbrief', generatedAt: 5})).toEqual({label: 'SimBrief', at: 5});
    expect(briefingSource({kind: 'kouro'})).toEqual({label: 'Kouro', at: undefined});
  });
});
