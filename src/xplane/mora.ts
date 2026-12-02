// X-Plane's earth_mora.dat as Kōkūzu's 1° MORA grid.

import type {MoraGrid} from 'kyouyuu/xplane/mora';
import {MORA_UNKNOWN} from '../nav/mora.ts';

/** Kōkūzu's Int16Array grid (row-major from the south-west, index (lat+90)*360 + lon+180, hundreds of feet, MORA_UNKNOWN where none) from kyouyuu's MoraGrid. */
export function xplaneMoraGrid(grid: MoraGrid): Int16Array {
  const out = new Int16Array(360 * 180).fill(MORA_UNKNOWN);
  for (let lat = -90; lat < 90; lat++) {
    for (let lon = -180; lon < 180; lon++) {
      const ft = grid.get(lat, lon);
      if (ft !== null) out[(lat + 90) * 360 + lon + 180] = Math.round(ft / 100);
    }
  }
  return out;
}
