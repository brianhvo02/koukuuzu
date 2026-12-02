import {describe, expect, it} from 'vitest';
import {project, projectWhole, unproject} from './projection.ts';

const RAD = Math.PI / 180;
const cos = (lat: number) => Math.cos(lat * RAD);

describe('project', () => {
  const centre = {lat: 40, lon: -74};

  it('the centre is the origin; x grows east and y grows south, in equatorial chart units', () => {
    const origin = project(40, -74, centre);
    expect(origin.x).toBe(0);
    expect(origin.y).toBeCloseTo(0, 9);
    // At the centre a chart unit is a nautical mile of ground: a minute of latitude is one chart
    // unit up the screen, and a minute of longitude is cos(lat) ground miles but a whole chart unit.
    expect(project(40 + 1 / 60, -74, centre).y).toBeCloseTo(-1 / cos(40), 3);
    expect(project(40, -74 + 1 / 60, centre).x).toBeCloseTo(1, 9);
  });

  it('round-trips through unproject', () => {
    for (const [lat, lon] of [[41.5, -70.25], [-33.9, 151.2], [78, -140], [0, 0]] as const) {
      const p = project(lat, lon, centre);
      const back = unproject(p.x, p.y, centre);
      expect(back.lat).toBeCloseTo(lat, 9);
      expect(back.lon).toBeCloseTo(lon, 9);
    }
  });

  it('is conformal: a feature of equal ground extent N-S and E-W at a high latitude is not stretched', () => {
    const centre60 = {lat: 60, lon: 0};
    // A degree of latitude is 60 NM of ground; a degree of longitude is 60·cos(60) NM. Projected,
    // a box one degree tall and 1/cos(60) degrees wide covers the same ground each way, and under a
    // conformal projection comes out square.
    const tall = Math.abs(project(60.5, 0, centre60).y - project(59.5, 0, centre60).y);
    const wide = Math.abs(project(60, 0.5 / cos(60), centre60).x - project(60, -0.5 / cos(60), centre60).x);
    expect(wide / tall).toBeCloseTo(1, 2);
  });

  it('recentring is a pure translation: the difference between two centres is the same for every point', () => {
    const a = {lat: 10, lon: 20};
    const b = {lat: 45, lon: 30};
    // Points within ±180° of both centres, so the antimeridian branch cut (a deliberate jump) never falls between them.
    const diffs = ([[12, 25], [-40, 15], [60, 35]] as const).map(([lat, lon]) => {
      const pa = project(lat, lon, a);
      const pb = project(lat, lon, b);
      return {dx: pa.x - pb.x, dy: pa.y - pb.y};
    });
    for (const d of diffs) {
      expect(d.dx).toBeCloseTo(diffs[0]!.dx, 6);
      expect(d.dy).toBeCloseTo(diffs[0]!.dy, 6);
    }
  });

  it('crossing the antimeridian takes the short way round', () => {
    expect(project(0, -179.5, {lat: 0, lon: 179.5}).x).toBeCloseTo(60, 6);
    const east = unproject(20 * 60, 0, {lat: 10, lon: 170});
    expect(east.lon).toBeCloseTo(-170, 9);
  });
});

describe('projectWhole', () => {
  // San Francisco to Tokyo across the date line, the way a flight plan runs.
  const route = [
    {lat: 37.62, lon: -122.38},
    {lat: 45, lon: -160},
    {lat: 48, lon: -179},
    {lat: 48, lon: 178},
    {lat: 35.55, lon: 139.78},
  ];
  const steps = (pts: {x: number}[]) => pts.slice(1).map((p, i) => Math.abs(p.x - pts[i]!.x) / 60);

  it('keeps a line across the date line in one piece, wherever the map is centred', () => {
    for (const lon of [-122.38, 139.78, 179, -0.45, 55, -40]) {
      const pts = projectWhole(route, {lat: 40, lon});
      expect(Math.max(...steps(pts)), `centre ${lon}`).toBeLessThan(40);
    }
  });

  it('puts the line on the copy of the world nearest the centre', () => {
    const pts = projectWhole(route, {lat: 37.62, lon: -122.38});
    expect(pts[0]!.x).toBe(0);
    expect(pts.at(-1)!.x / 60).toBeCloseTo(139.78 - 360 + 122.38, 6);
    const fromTokyo = projectWhole(route, {lat: 35.55, lon: 139.78});
    expect(fromTokyo.at(-1)!.x).toBe(0);
    expect(fromTokyo[0]!.x / 60).toBeCloseTo(-122.38 + 360 - 139.78, 6);
  });

  it('runs a route wider than half the world the way it is flown, not the short way between its ends', () => {
    // Singapore to New York eastbound over the Pacific: 182° of longitude.
    const pacific = [{lat: 1.36, lon: 103.99}, {lat: 30, lon: 160}, {lat: 50, lon: -150}, {lat: 40.64, lon: -73.78}];
    const pts = projectWhole(pacific, {lat: 1.36, lon: 103.99});
    expect(Math.max(...steps(pts))).toBeLessThan(90);
    expect(pts.at(-1)!.x / 60).toBeCloseTo(-73.78 + 360 - 103.99, 6);
  });

  it('places a point away from the date line just as project does', () => {
    const centre = {lat: 40, lon: -74};
    const [p] = projectWhole([{lat: 42, lon: -71}], centre);
    expect(p).toEqual(project(42, -71, centre));
  });

  it('is empty for no points', () => {
    expect(projectWhole([], {lat: 0, lon: 0})).toEqual([]);
  });
});
