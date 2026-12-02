// X-Plane nav.dat navaids and fix.dat fixes, held in memory as map records.

import type {Fix} from 'kyouyuu/xplane/fix';
import type {Navaid} from 'kyouyuu/xplane/nav';
import type {LatLon} from '../map/projection.ts';
import type {NavNdb, NavVor, NavWaypoint, VorType} from '../nav/navaid.ts';

/** A row 3 and its row 12 are the same station when they sit this close (degrees). */
const SAME_SPOT = 0.001;

/** The type the name's ending gives, as the file writes it. */
function vorType(name: string): VorType {
  const n = name.trim().toUpperCase();
  if (n.endsWith('VORTAC')) return 'VORTAC';
  if (n.endsWith('VOR/DME') || n.endsWith('VOR-DME')) return 'VOR/DME';
  if (n.endsWith('TACAN')) return 'TACAN';
  if (n.endsWith('DME')) return 'DME';
  return 'VOR';
}

const vorOf = (n: Navaid, type: VorType): NavVor => ({ident: n.ident, name: n.name, lat: n.lat, lon: n.lon, mhz: n.frequency / 100, type});

/** Rows 3 (VOR), 12 (DME paired with a VOR) and 13 (DME) → NavVor; 2 → NavNdb; ILS rows (4–9, 14–16) are left for part 3. */
export function xplaneNavaids(list: readonly Navaid[]): {vors: NavVor[]; ndbs: NavNdb[]} {
  const vors: NavVor[] = [];
  const ndbs: NavNdb[] = [];
  const rows3 = list.filter((n) => n.code === 3);
  for (const n of list) {
    if (n.code === 2) ndbs.push({ident: n.ident, name: n.name, lat: n.lat, lon: n.lon, khz: n.frequency});
    else if (n.code === 3) vors.push(vorOf(n, vorType(n.name)));
    else if (n.code === 12 || n.code === 13) {
      if (n.airport !== null && /ILS/i.test(n.name)) continue;
      const paired = n.code === 12 && rows3.some((v) => v.ident === n.ident && v.region === n.region && Math.abs(v.lat - n.lat) < SAME_SPOT && Math.abs(v.lon - n.lon) < SAME_SPOT);
      if (!paired) vors.push(vorOf(n, vorType(n.name)));
    }
  }
  return {vors, ndbs};
}

/** Every fix → NavWaypoint (ident, lat, lon). */
export function xplaneWaypoints(list: readonly Fix[]): NavWaypoint[] {
  return list.map((f) => ({ident: f.ident, lat: f.lat, lon: f.lon}));
}

/** Positions by `${ident}:${region}`, fixes first, then navaids (NDB, VOR, then DMEs, which a procedure may name as its arc centre) — names repeat across regions only. */
export function pointIndex(fixes: readonly Fix[], navaids: readonly Navaid[]): Map<string, LatLon> {
  const index = new Map<string, LatLon>();
  const add = (ident: string, region: string, lat: number, lon: number) => {
    const key = `${ident}:${region}`;
    if (!index.has(key)) index.set(key, {lat, lon});
  };
  for (const f of fixes) add(f.ident, f.region, f.lat, f.lon);
  for (const code of [2, 3, 12, 13]) for (const n of navaids) if (n.code === code) add(n.ident, n.region, n.lat, n.lon);
  return index;
}
