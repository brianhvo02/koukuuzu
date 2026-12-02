// GridMORA (table 18, 32-byte records): the minimum off-route altitude of each 1° square of
// the earth, 64,800 records. i16 latitude and longitude of the square's south-west corner in
// minutes at 16 and 18, i16 MORA in hundreds of feet at 20 (−50 where there is none, near the
// poles).

/** No figure for the square. */
export const MORA_UNKNOWN = -1;

/** Row-major from the south-west: index (floor(lat) + 90) × 360 + floor(lon) + 180. */
export function decodeMora(records: Iterable<Uint8Array>): Int16Array {
  const grid = new Int16Array(360 * 180).fill(MORA_UNKNOWN);
  for (const r of records) {
    const v = new DataView(r.buffer, r.byteOffset, r.byteLength);
    const lat = Math.floor(v.getInt16(16, true) / 60);
    const lon = Math.floor(v.getInt16(18, true) / 60);
    const value = v.getInt16(20, true);
    if (lat < -90 || lat >= 90 || lon < -180 || lon >= 180) continue;
    grid[(lat + 90) * 360 + lon + 180] = value < 0 ? MORA_UNKNOWN : value;
  }
  return grid;
}

export function moraAt(grid: Int16Array, lat: number, lon: number): number {
  const row = Math.min(179, Math.floor(lat + 90));
  const col = ((Math.floor(lon + 180) % 360) + 360) % 360;
  return grid[row * 360 + col] ?? MORA_UNKNOWN;
}
