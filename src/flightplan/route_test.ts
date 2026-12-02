import {describe, expect, it} from 'vitest';
import {routeRows} from './route.ts';

const pts = [
  {ident: 'KAAA', via: 'ADEP', lat: 0, lon: 0},
  {ident: 'FIXA', via: 'DRCT', lat: 1, lon: 0},
  {ident: 'FIXB', via: 'Q3', lat: 1, lon: 1},
  {ident: 'KBBB', via: 'ADES', lat: 2, lon: 1},
];

describe('routeRows', () => {
  it('lists every point in order', () => {
    expect(routeRows(pts).map((r) => r.ident)).toEqual(['KAAA', 'FIXA', 'FIXB', 'KBBB']);
  });

  it('names the airway flown to a fix, calls DRCT/ADES legs direct, and leaves the departure blank', () => {
    expect(routeRows(pts).map((r) => r.via)).toEqual(['', 'direct', 'Q3', 'direct']);
  });

  it('gives each leg its distance and a running total (1° of latitude is 60 NM)', () => {
    const rows = routeRows(pts);
    expect(rows[0]!.legNm).toBe(0);
    expect(rows[0]!.totalNm).toBe(0);
    expect(rows[1]!.legNm).toBeCloseTo(60, 0);
    expect(rows[2]!.legNm).toBeCloseTo(60, 0);
    expect(rows[3]!.totalNm).toBeCloseTo(rows[1]!.legNm + rows[2]!.legNm + rows[3]!.legNm, 6);
    expect(rows[3]!.totalNm).toBeCloseTo(180, 0);
  });

  it('is empty for no points', () => {
    expect(routeRows([])).toEqual([]);
  });
});
