import {describe, expect, it} from 'vitest';
import {detailAt} from './detail.ts';

describe('detailAt', () => {
  it('from the world (charted airports alone) through continents (VORs, airways) to an airport (everything)', () => {
    expect(Object.entries(detailAt(0.05)).every(([k, v]) => k === 'obstacleAgl' || !v)).toBe(true);
    expect(detailAt(0.5)).toMatchObject({vors: true, airways: false, allAirports: false});
    expect(detailAt(2)).toMatchObject({allAirports: true, airways: true, ndbs: true, airspace: false, runways: false, waypoints: false});
    // Airspace from about 175 NM either side: further out it is thousands of overlapping outlines.
    expect(detailAt(4)).toMatchObject({airspace: true, runways: true, waypoints: false, holds: false});
    expect(detailAt(10)).toMatchObject({waypoints: true, holds: true});
    expect(Object.values(detailAt(20)).every((v) => v)).toBe(true);
  });

  it('leaves procedure labels to the painter: they change nothing the worker reads', () => {
    expect('procedureLabels' in detailAt(10)).toBe(false);
  });

  it('obstacles by height above ground as you zoom in: none across a continent, 1,000 ft and taller across a region, down to 100 ft close in', () => {
    expect([1, 2, 5, 10, 20, 40].map((z) => detailAt(z).obstacleAgl)).toEqual([Infinity, 1000, 400, 200, 200, 100]);
  });
});
