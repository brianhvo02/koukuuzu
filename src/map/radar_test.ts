import {describe, expect, it} from 'vitest';
import {RADAR_CREDIT, radarBucket, radarTileUrl} from './radar.ts';

describe('US radar tiles', () => {
  it('names the Iowa Environmental Mesonet tile by zoom, column and row, with a 5-minute bucket', () => {
    expect(radarTileUrl({z: 5, row: 12, col: 7}, 123)).toBe('https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913/5/7/12.png?b=123');
  });
  it('changes bucket every 5 minutes', () => {
    expect(radarBucket(0)).toBe(0);
    expect(radarBucket(299_999)).toBe(0);
    expect(radarBucket(300_000)).toBe(1);
  });
  it('credits the source', () => {
    expect(RADAR_CREDIT).toBe('Radar: NOAA via Iowa Environmental Mesonet');
  });
});
