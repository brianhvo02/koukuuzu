import {describe, expect, it} from 'vitest';
import {pushTrail, TRAIL_MIN_MS, TRAIL_MIN_NM, TRAIL_MS, type TrailPoint} from './trail.ts';

const T0 = 1_000_000;
const A: TrailPoint = {lat: 37, lon: -122, at: T0};
// 1 NM of latitude is 1/60 degree.
const northNm = (nm: number) => ({lat: 37 + nm / 60, lon: -122});

describe('pushTrail', () => {
  it('always appends when nothing has been kept yet', () => {
    expect(pushTrail([], {lat: 1, lon: 2}, T0, undefined)).toEqual([{lat: 1, lon: 2, at: T0}]);
  });

  it('does not append a point within both the distance and time thresholds', () => {
    const out = pushTrail([A], northNm(TRAIL_MIN_NM / 2), T0 + TRAIL_MIN_MS / 2, A);
    expect(out).toEqual([A]);
  });

  it('appends a point past the distance threshold', () => {
    const out = pushTrail([A], northNm(TRAIL_MIN_NM * 2), T0 + 10, A);
    expect(out).toHaveLength(2);
    expect(out[1].at).toBe(T0 + 10);
  });

  it('appends a point past the time threshold even if it has not moved', () => {
    const out = pushTrail([A], {lat: A.lat, lon: A.lon}, T0 + TRAIL_MIN_MS, A);
    expect(out).toHaveLength(2);
  });

  it('trims points older than TRAIL_MS and keeps order oldest to newest', () => {
    const old: TrailPoint = {lat: 36, lon: -122, at: T0};
    const mid: TrailPoint = {lat: 36.5, lon: -122, at: T0 + TRAIL_MS / 2};
    const now = T0 + TRAIL_MS + 1;
    const out = pushTrail([old, mid], {lat: 37, lon: -122}, now, mid);
    expect(out.map((p) => p.at)).toEqual([T0 + TRAIL_MS / 2, now]);
  });
});
