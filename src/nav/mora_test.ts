import {describe, expect, it} from 'vitest';
import {j3nRecord} from '../../test/fixtures/build.ts';
import {decodeMora, MORA_UNKNOWN, moraAt} from './mora.ts';

/** A GridMORA record (table 18, 32 bytes): the square's south-west corner in minutes, its MORA in hundreds of feet. */
const square = (lat: number, lon: number, hundreds: number) => j3nRecord(32, [[16, 'i16', lat * 60], [18, 'i16', lon * 60], [20, 'i16', hundreds]]);

describe('GridMORA', () => {
  it('a 1° grid of the whole earth, in hundreds of feet, by the south-west corner of each square', () => {
    // Everest's square, open ocean, a polar square without a figure.
    const grid = decodeMora([square(27, 86, 311), square(30, -40, 10), square(89, 179, -50)]);
    expect(grid.length).toBe(360 * 180);
    expect(moraAt(grid, 27.98, 86.92)).toBe(311);
    expect(moraAt(grid, 30.5, -39.5)).toBe(10);
    expect(moraAt(grid, 89.5, 179.5)).toBe(MORA_UNKNOWN);
    // Squares the table leaves out have no figure either; the 90° edge belongs to the last row.
    expect(moraAt(grid, 0, 0)).toBe(MORA_UNKNOWN);
    expect(moraAt(grid, 90, 180)).toBe(MORA_UNKNOWN);
  });
});
