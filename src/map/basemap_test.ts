import {describe, expect, it} from 'vitest';
import {decodeBasemap, encodeRings, ringsOf} from './basemap.ts';

describe('basemap', () => {
  it('rings round to a thousandth of a degree and come back as lon, lat pairs', () => {
    const rings = [
      [
        [-73.95, 40.57],
        [-73.75, 40.5844],
        [-180, -89.9996],
      ],
    ];
    const decoded = decodeBasemap({land: encodeRings(rings), lakes: [], borders: []});
    expect([...decoded.land[0]!]).toEqual([-73.95, 40.57, -73.75, 40.584, -180, -90]);
    expect(decoded.lakes).toEqual([]);
  });

  it('stores each ring as its first point and then the steps between points', () => {
    expect(encodeRings([[[1, 2], [1.5, 2], [1.5, 1.999]]])).toEqual([[1000, 2000, 500, 0, 0, -1]]);
  });

  it('takes the rings of GeoJSON polygons, multipolygons and lines, dropping points that round onto the one before', () => {
    const features = [
      {geometry: {type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 0.0001], [1, 1], [0, 0]]]}},
      {geometry: {type: 'MultiPolygon', coordinates: [[[[5, 5], [6, 5], [6, 6]]], [[[7, 7], [8, 7], [8, 8]]]]}},
      {geometry: {type: 'LineString', coordinates: [[0, 0], [2, 2]]}},
      {geometry: {type: 'MultiLineString', coordinates: [[[3, 3], [4, 4]]]}},
    ];
    const rings = ringsOf(features);
    expect(rings.map((r) => r.length)).toEqual([4, 3, 3, 2, 2]);
  });
});
