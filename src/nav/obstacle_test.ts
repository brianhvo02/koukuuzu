import {describe, expect, it} from 'vitest';
import {buildJ3n, j3nRecord} from '../../test/fixtures/build.ts';
import {openJ3n} from './j3n.ts';
import {decodeObstacle, obstacleFiles, obstaclesNear} from './obstacle.ts';

const D = 2 ** 23;
/** An obstacle record: index, table, -1, 0, lat, lon, MSL and AGL feet, type, lighting letter. */
const obstacle = (i: number, lat: number, lon: number, msl: number, agl: number, light = 'R') =>
  j3nRecord(40, [
    [0, 'u32', i],
    [4, 'u32', 95],
    [8, 'i32', -1],
    [16, 'i32', Math.round(lat * D)],
    [20, 'i32', Math.round(lon * D)],
    [24, 'u16', msl],
    [26, 'u16', agl],
    [28, 'u8', 6],
    [29, 'ascii', light],
  ]);

describe('obstacles', () => {
  it('a record: position, height above sea level and above ground, and whether it is lit (FAA lighting codes; N none, U unknown)', () => {
    expect(decodeObstacle(obstacle(0, 40.713, -74.0131, 1806, 1792, 'H'))).toEqual({lat: expect.closeTo(40.713, 5), lon: expect.closeTo(-74.0131, 5), msl: 1806, agl: 1792, lit: true});
    expect(decodeObstacle(obstacle(0, 1, 2, 300, 250, 'N')).lit).toBe(false);
    expect(decodeObstacle(obstacle(0, 1, 2, 300, 250, 'U')).lit).toBe(false);
  });

  it('those near a point, found by latitude (the records are sorted by it) and then by distance', async () => {
    const lats = [-10, 39, 40.5, 40.6, 40.7, 41.9, 50];
    const file = new Blob([buildJ3n({table: 95, recordSize: 40, key: 'Lat', records: lats.map((lat, i) => obstacle(i, lat, i === 3 ? -60 : -74, 1000 + i, 900))})]);
    const near = await obstaclesNear(await openJ3n(file), file, {lat: 40.6, lon: -74}, 30);
    expect(near.map((o) => o.msl)).toEqual([1002, 1004]);
    expect(await obstaclesNear(await openJ3n(file), file, {lat: 80, lon: 0}, 30)).toEqual([]);
  });

  it('the height bands to read: the files of obstacles at least so tall above ground', () => {
    const names = ['obstacle.j3n', 'obstaclege1000.j3n', 'obstacle400to1000.j3n', 'obstacle200to400.j3n', 'obstacle100to200.j3n', 'obstacle50to100.j3n'];
    expect(obstacleFiles(names, 1000)).toEqual(['obstaclege1000.j3n']);
    expect(obstacleFiles(names, 200)).toEqual(['obstaclege1000.j3n', 'obstacle400to1000.j3n', 'obstacle200to400.j3n']);
    expect(obstacleFiles(names, Infinity)).toEqual([]);
  });
});
