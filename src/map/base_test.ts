import {describe, expect, it} from 'vitest';
import {clipPolygon, clipPolyline, labelledSquares, moraColour, moraFigure, projectRings, projectRingsNear} from './base.ts';
import {project, unproject} from './projection.ts';

describe('unproject', () => {
  it('undoes project, with longitudes kept within ±180°', () => {
    const centre = {lat: 40.64, lon: -73.78};
    const p = project(41.5, -70.25, centre);
    const back = unproject(p.x, p.y, centre);
    expect(back.lat).toBeCloseTo(41.5, 9);
    expect(back.lon).toBeCloseTo(-70.25, 9);
    // 20° east of a centre at 170°E is 170°W (x is 60 chart units per degree of longitude).
    const east = unproject(20 * 60, 0, {lat: 10, lon: 170});
    expect(east.lon).toBeCloseTo(-170, 9);
  });
});

describe('projectRings', () => {
  it('projects each ring around the centre three times, a world apart, so the map can pan across 180°', () => {
    const centre = {lat: 0, lon: 0};
    const rings = projectRings([new Float64Array([10, 0, 11, 1])], centre);
    expect(rings).toHaveLength(3);
    const xs = rings.map((r) => r[0]!);
    expect(xs).toEqual([600 - 21600, 600, 600 + 21600]);
    // y is the Mercator northing: a degree just off the equator is a touch over 60 chart units.
    expect([...rings[1]!]).toEqual([600, -0, 660, expect.closeTo(-60.003, 2)]);
  });
});

describe('moraColour', () => {
  it('nothing for unknown squares, the paper colour for the lowest figures, darker with height', () => {
    expect(moraColour(-1)[3]).toBe(0);
    const low = moraColour(10);
    const alps = moraColour(176);
    const everest = moraColour(311);
    expect(low[3]).toBe(255);
    expect(alps[0]).toBeLessThan(low[0]);
    expect(everest[0]).toBeLessThanOrEqual(alps[0]);
  });
});

describe('moraFigure', () => {
  it('thousands large and hundreds small, as Jeppesen prints them', () => {
    expect(moraFigure(45)).toEqual({large: '4', small: '5'});
    expect(moraFigure(311)).toEqual({large: '31', small: '1'});
    expect(moraFigure(10)).toEqual({large: '1', small: '0'});
    expect(moraFigure(8)).toEqual({large: '', small: '8'});
  });
});

describe('labelledSquares', () => {
  const view = {scale: 2, offsetX: 500, offsetY: 400, dpr: 1, fitScale: 2};

  it("the 1° squares whose middles are on screen, once they're wide enough to hold a figure", () => {
    // 2 px per NM at 40°N: a square is 92 px wide; the screen spans about 10.9° by 6.7°.
    const squares = labelledSquares({lat: 40, lon: -74}, view, 1000, 800);
    expect(squares.length).toBeGreaterThan(40);
    expect(squares).toContainEqual({lat: 40, lon: -74});
    for (const {lat, lon} of squares) {
      const {x, y} = project(lat + 0.5, lon + 0.5, {lat: 40, lon: -74});
      expect(x * 2 + 500).toBeGreaterThanOrEqual(0);
      expect(y * 2 + 400).toBeLessThanOrEqual(800);
    }
    expect(labelledSquares({lat: 40, lon: -74}, {...view, scale: 0.5}, 1000, 800)).toEqual([]);
  });
});

describe('clipping to the area around the screen', () => {
  const rect = {x: 0, y: 0, width: 10, height: 10};

  it('a polygon keeps the part inside, along the edges where it was cut', () => {
    // A square from (-5, -5) to (5, 5): its quarter inside.
    const clipped = clipPolygon(new Float32Array([-5, -5, 5, -5, 5, 5, -5, 5]), rect);
    const xs = [...clipped].filter((_, i) => i % 2 === 0);
    const ys = [...clipped].filter((_, i) => i % 2 === 1);
    expect(Math.min(...xs)).toBe(0);
    expect(Math.max(...xs)).toBe(5);
    expect(Math.min(...ys)).toBe(0);
    expect(Math.max(...ys)).toBe(5);
    // Wholly outside: nothing; wholly inside: unchanged.
    expect(clipPolygon(new Float32Array([20, 20, 30, 20, 30, 30]), rect).length).toBe(0);
    expect([...clipPolygon(new Float32Array([1, 1, 2, 1, 2, 2]), rect)]).toEqual([1, 1, 2, 1, 2, 2]);
  });

  it('a line keeps its runs inside, each with the points either side so it still reaches the edge', () => {
    const runs = clipPolyline(new Float32Array([-20, 5, -10, 5, 2, 5, 4, 5, 40, 5, 50, 5, 6, 6, 7, 7]), rect);
    expect(runs.map((r) => [...r])).toEqual([
      [-10, 5, 2, 5, 4, 5, 40, 5],
      [50, 5, 6, 6, 7, 7],
    ]);
  });
});

describe('projectRingsNear', () => {
  it('projects only the rings within the radius, from whichever copy of the world is near', () => {
    const centre = {lat: 0, lon: 179};
    // One ring just east of 180° (at −179.5°), one far away.
    const near = new Float64Array([-179.5, 0, -179.4, 0.1]);
    const far = new Float64Array([10, 10, 11, 11]);
    const rings = projectRingsNear([near, far], centre, 120);
    expect(rings).toHaveLength(1);
    // −179.5° is 1.5° east of 179°: 90 NM.
    expect(rings[0]![0]).toBeCloseTo(90, 3);
  });
});
