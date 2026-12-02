import {describe, expect, it} from 'vitest';
import {fixCardLines} from './fix-card.tsx';

describe('fixCardLines', () => {
  it('names each role in full, and a fix with none by its ident alone', () => {
    expect(fixCardLines({ident: 'AAAAA', role: 'IAF'})).toEqual(['AAAAA, initial approach fix']);
    expect(fixCardLines({ident: 'BBBBB', role: 'IF'})).toEqual(['BBBBB, intermediate fix']);
    expect(fixCardLines({ident: 'CCCCC', role: 'FAF'})).toEqual(['CCCCC, final approach fix']);
    expect(fixCardLines({ident: 'RW28', role: 'MAP'})).toEqual(['RW28, missed approach point']);
    expect(fixCardLines({ident: 'DDDDD', role: null})).toEqual(['DDDDD']);
  });

  it('writes each kind of altitude constraint with thousands separators', () => {
    const line = (alt: Parameters<typeof fixCardLines>[0]['alt']) => fixCardLines({ident: 'X', role: null, alt})[1];
    expect(line({kind: 'at-or-above', ft: 3000})).toBe('At or above 3,000 ft');
    expect(line({kind: 'at-or-below', ft: 3000})).toBe('At or below 3,000 ft');
    expect(line({kind: 'at', ft: 3000})).toBe('At 3,000 ft');
    expect(line({kind: 'between', ft: 3000, lowerFt: 2000})).toBe('Between 2,000 and 3,000 ft');
    expect(line({kind: 'between', ft: 3000})).toBe('At or below 3,000 ft');
  });

  it('adds the glide path at the FAF only, the speed when given, and the distance to the runway', () => {
    const faf = {ident: 'FAFXX', role: 'FAF' as const, alt: {kind: 'at' as const, ft: 2000}, speedKt: 180, toThresholdNm: 5.04};
    expect(fixCardLines(faf, 3)).toEqual(['FAFXX, final approach fix', 'At 2,000 ft · glide path 3.00° · 180 kt', '5.0 NM to the runway']);
    expect(fixCardLines({...faf, role: 'IF'}, 3)[1]).toBe('At 2,000 ft · 180 kt');
    expect(fixCardLines({ident: 'S', role: null, speedKt: 210})).toEqual(['S', '210 kt']);
  });
});
