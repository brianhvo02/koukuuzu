import {describe, expect, it} from 'vitest';
import {boundsReach} from './bounds.ts';

describe('boundsReach', () => {
  const centre = {lat: 40, lon: -73};
  it('is true when the box is within the radius of the centre, false when it is beyond', () => {
    expect(boundsReach({north: 41, south: 40.5, east: -72.5, west: -73.5}, centre, 60)).toBe(true);
    // 1.5° north is 90 NM: out of reach at 60 NM, in reach at 100.
    expect(boundsReach({north: 42, south: 41.5, east: -72, west: -74}, centre, 60)).toBe(false);
    expect(boundsReach({north: 42, south: 41.5, east: -72, west: -74}, centre, 100)).toBe(true);
    // East and west: 2° of longitude at 40°N is about 92 NM.
    expect(boundsReach({north: 41, south: 39, east: -70, west: -71}, centre, 60)).toBe(false);
    expect(boundsReach({north: 41, south: 39, east: -75, west: -76}, centre, 60)).toBe(false);
  });

  it('copes with boxes that cross 180° and centres on either side of it', () => {
    const pacific = {north: 10, south: -10, east: -170, west: 170};
    expect(boundsReach(pacific, {lat: 0, lon: 179.5}, 20)).toBe(true);
    expect(boundsReach(pacific, {lat: 0, lon: -179.5}, 20)).toBe(true);
    expect(boundsReach(pacific, {lat: 0, lon: 0}, 60)).toBe(false);
  });
});
