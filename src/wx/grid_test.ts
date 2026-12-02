import {describe, expect, it} from 'vitest';
import {GFS_LEVELS_HPA} from 'kyouyuu/atmosphere';
import {barbStepDeg, flightLevelChoices, windAt, windGridPoints, windLattice} from './grid.ts';

describe('windGridPoints', () => {
  it('stride 1 returns every 1-degree point in a small bbox', () => {
    const pts = windGridPoints({north: 36, south: 35, west: 139, east: 140}, 1);
    expect(pts).toHaveLength(4);
    expect(pts).toContainEqual({row: 54, col: 139, lat: 36, lon: 139});
    expect(pts).toContainEqual({row: 55, col: 140, lat: 35, lon: 140});
  });
  it('stride 3 thins to every 3rd row and col', () => {
    const pts = windGridPoints({north: 40, south: 30, west: 130, east: 140}, 3);
    expect(pts.length).toBeGreaterThan(0);
    for (const p of pts) {
      expect(p.row % 3).toBe(0);
      expect(p.col % 3).toBe(0);
    }
    expect(pts.length).toBeLessThan(windGridPoints({north: 40, south: 30, west: 130, east: 140}, 1).length);
  });
  it('skips poles and |lat| > 85', () => {
    const pts = windGridPoints({north: 90, south: -90, west: 0, east: 2}, 1);
    expect(pts.every((p) => p.row > 0 && p.row < 180 && Math.abs(p.lat) <= 85)).toBe(true);
    expect(Math.max(...pts.map((p) => p.lat))).toBe(85);
    expect(Math.min(...pts.map((p) => p.lat))).toBe(-85);
  });
  it('wraps across the antimeridian with correct lon signs', () => {
    const pts = windGridPoints({north: 10, south: 10, west: 178, east: -178}, 1);
    expect(pts.map((p) => p.col)).toEqual([178, 179, 180, 181, 182]);
    expect(pts.map((p) => p.lon)).toEqual([178, 179, 180, -179, -178]);
  });
  it('has no duplicate points for a world-wide bbox', () => {
    const pts = windGridPoints({north: 80, south: -80, west: -180, east: 180}, 1);
    expect(new Set(pts.map((q) => `${q.row},${q.col}`)).size).toBe(pts.length);
  });
  it('maps negative longitudes to cols 181..359', () => {
    const pts = windGridPoints({north: 0, south: 0, west: -2, east: 0}, 1);
    expect(pts.map((p) => [p.col, p.lon])).toEqual([[358, -2], [359, -1], [0, 0]]);
  });
});

describe('flightLevelChoices', () => {
  const c = flightLevelChoices();
  it('has 8 entries with FL340 -> 250 hPa', () => {
    expect(c).toHaveLength(8);
    expect(c.find((x) => x.fl === 340)?.hpa).toBe(250);
  });
  it('maps every level into GFS_LEVELS_HPA with formatted labels', () => {
    for (const x of c) {
      expect(GFS_LEVELS_HPA).toContain(x.hpa);
      expect(x.label).toBe(`FL${x.fl} → ${x.hpa} hPa`);
    }
  });
});

describe('barbStepDeg', () => {
  it('is whole degrees while a degree is smaller on screen than the spacing', () => {
    expect(barbStepDeg(10, 70)).toBe(7);
    expect(barbStepDeg(70, 70)).toBe(1);
  });
  it('halves below a degree, so barbs stay about the spacing apart when zoomed in', () => {
    expect(barbStepDeg(140, 70)).toBe(0.5);
    expect(barbStepDeg(600, 70)).toBe(0.125);
  });
  it('stops at 1/256 of a degree', () => {
    expect(barbStepDeg(1e7, 70)).toBe(1 / 256);
  });
});

describe('windLattice', () => {
  it('lays points on whole multiples of the step, so they stay put as the map pans', () => {
    const pts = windLattice({north: 37.6, south: 37.3, west: -122.5, east: -122.2}, 0.25);
    expect(pts.map((p) => p.lat).sort()).toEqual([37.5, 37.5]);
    expect(pts.map((p) => p.lon).sort((a, b) => a - b)).toEqual([-122.5, -122.25]);
  });
  it('crosses the antimeridian with longitudes in −180..180', () => {
    const pts = windLattice({north: 10, south: 10, west: 179.5, east: 180.5}, 0.5);
    expect(pts.map((p) => p.lon)).toEqual([179.5, -180, -179.5]);
  });
  it('skips |lat| > 85', () => {
    expect(windLattice({north: 86, south: 85.5, west: 0, east: 1}, 0.5)).toEqual([]);
  });
});

describe('windAt', () => {
  // A 360 × 181 field whose u is the column number and v is the row number, so a bilinear blend is easy to check.
  const nx = 360, ny = 181;
  const u = new Float32Array(nx * ny), v = new Float32Array(nx * ny);
  for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) [u[r * nx + c], v[r * nx + c]] = [c, r];
  const field = {nx, ny, u, v};
  it('returns the grid value on a grid point', () => {
    expect(windAt(field, 37, -122)).toEqual({u: 238, v: 53});
  });
  it('blends the four grid points around a point between them', () => {
    const w = windAt(field, 37.25, 10.5)!;
    expect(w.u).toBeCloseTo(10.5);
    expect(w.v).toBeCloseTo(52.75);
  });
  it('wraps from 359°E to 0°E', () => {
    const w = windAt(field, 0, -0.5)!;
    expect(w.u).toBeCloseTo(359 * 0.5 + 0 * 0.5);
  });
  it('is undefined where the field has no value', () => {
    const holes = {nx, ny, u: new Float32Array(nx * ny).fill(NaN), v};
    expect(windAt(holes, 10, 10)).toBeUndefined();
  });
});

describe('barbStepDeg near a degree', () => {
  it('keeps whole grid points until halving them comes nearer the spacing', () => {
    expect(barbStepDeg(90, 70)).toBe(1);
    expect(barbStepDeg(110, 70)).toBe(0.5);
  });
});
