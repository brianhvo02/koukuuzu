import {describe, expect, it} from 'vitest';
import {chartToLatLon, type Georef} from '../tcl/georef.ts';
import {chartOnMap} from './overlay.ts';
import {project} from './projection.ts';

// A chart tangent at 40°38'N 73°47'W whose plan view is 2,000 by 1,500 chart units, 100 units to the NM.
const georef: Georef = {
  plan: {x: 50, y: 700, width: 2000, height: 1500},
  insets: [],
  projection: {kind: 'tangent', origin: {lat: 40.64, lon: -73.78}, parallels: [40.64, 40.64]},
  // Plane units are radians of the earth's arc: 1 NM is π / (180 × 60).
  fit: {x0: -(1050 * Math.PI) / 10800 / 100, kx: Math.PI / 10800 / 100, y0: (1450 * Math.PI) / 10800 / 100, ky: -Math.PI / 10800 / 100},
};

describe('chartOnMap', () => {
  const apply = ([a, b, c, d, e, f]: readonly number[], x: number, y: number) => ({x: a! * x + c! * y + e!, y: b! * x + d! * y + f!});

  it("puts the plan view's corners within 0.03 NM of where they are on the map", () => {
    const centre = {lat: 40.6, lon: -73.9};
    const m = chartOnMap(georef, centre);
    const {x, y, width, height} = georef.plan;
    for (const [cx, cy] of [
      [x, y],
      [x + width, y],
      [x, y + height],
      [x + width, y + height],
    ] as const) {
      const p = chartToLatLon(georef, cx, cy);
      const want = project(p.lat, p.lon, centre);
      const got = apply(m, cx, cy);
      expect(Math.hypot(got.x - want.x, got.y - want.y)).toBeLessThan(0.03);
    }
  });

  it('a chart centred on the map is 100 chart units to the NM, stretched by Mercator at its latitude, north up', () => {
    const [a, b, c, d] = chartOnMap(georef, georef.projection.origin);
    // 100 chart units per ground NM, and a ground NM is 1/cos(lat) equatorial chart units on the Mercator map.
    const scale = 0.01 / Math.cos((40.64 * Math.PI) / 180);
    expect(a).toBeCloseTo(scale, 4);
    expect(d).toBeCloseTo(scale, 4);
    expect(Math.abs(b!)).toBeLessThan(1e-5);
    expect(Math.abs(c!)).toBeLessThan(1e-5);
  });
});
