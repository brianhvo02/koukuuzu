// Writes public/basemap.json, the land, lakes and country borders under the map at 1:50m, and
// public/basemap-detail.json, land and lakes at 1:10m for close zooms, from Natural Earth's
// public-domain GeoJSON (github.com/nvkelso/natural-earth-vector, geojson/):
//
//   node scripts/basemap.ts <folder with ne_50m_land, ne_50m_lakes,
//                            ne_50m_admin_0_boundary_lines_land, ne_10m_land, ne_10m_lakes .geojson>

import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {encodeRings, ringsOf, type EncodedBasemap} from '../src/map/basemap.ts';

const dir = process.argv[2];
if (!dir) throw new Error('Give the folder with the Natural Earth GeoJSON files');
const read = (name: string) => ringsOf(JSON.parse(readFileSync(join(dir, `${name}.geojson`), 'utf8')).features);
const points = (r: number[][]) => r.reduce((n, ring) => n + ring.length / 2, 0);
const write = (file: string, basemap: EncodedBasemap) => {
  const out = join(import.meta.dirname, '..', 'public', file);
  const json = JSON.stringify(basemap);
  writeFileSync(out, json);
  console.log(`${out}: ${(json.length / 1000).toFixed(0)} KB; land ${basemap.land.length} rings, ${points(basemap.land)} points; lakes ${basemap.lakes.length}, ${points(basemap.lakes)}; borders ${basemap.borders.length}, ${points(basemap.borders)}`);
};
write('basemap.json', {land: encodeRings(read('ne_50m_land')), lakes: encodeRings(read('ne_50m_lakes')), borders: encodeRings(read('ne_50m_admin_0_boundary_lines_land'))});
write('basemap-detail.json', {land: encodeRings(read('ne_10m_land')), lakes: encodeRings(read('ne_10m_lakes')), borders: []});
