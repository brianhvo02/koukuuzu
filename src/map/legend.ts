// The map's key: each symbol as a tiny scene, drawn by the same painter as the map, so the key
// can't drift from what the map shows.

import type {AirspaceKind} from '../nav/airspace.ts';
import type {VorType} from '../nav/navaid.ts';
import type {MapScene, ProcedureScene} from './scene.ts';

export interface LegendEntry {
  group: 'Airports and navaids' | 'Airspace' | 'Hazards and procedures';
  label: string;
  scene: MapScene;
  procedure?: ProcedureScene;
}

/** Each entry's canvas, CSS px, and the zoom it's drawn at (px per NM), the symbol at the middle. */
export const KEY_SIZE = {width: 64, height: 28, scale: 10} as const;

/** Half the canvas's width and height, in NM, less a margin. */
const HALF_W = KEY_SIZE.width / 2 / KEY_SIZE.scale - 0.4;
const HALF_H = KEY_SIZE.height / 2 / KEY_SIZE.scale - 0.4;

const empty = (): MapScene => ({airports: [], runways: [], feathers: [], centrelines: [], vors: [], ndbs: [], waypoints: [], airways: [], airspaces: [], holds: [], msa: [], obstacles: []});
const ring = () => [-HALF_W, -HALF_H, HALF_W, -HALF_H, HALF_W, HALF_H, -HALF_W, HALF_H];

const scene = (s: Partial<MapScene>): MapScene => ({...empty(), ...s});
const vor = (type: VorType) => scene({vors: [{ident: '', x: 0, y: 0, label: '', type}]});
const airspace = (kind: AirspaceKind) => scene({airspaces: [{name: '', kind, rings: [ring()]}]});

const XPLANE_ONLY = new Set(['Control zone (CTR)', 'Class A', 'Feet; may be a flight level here', 'ATC centre sector', 'Minimum sector altitude (MSA)', 'Approach in your flight plan', 'Missed approach', 'Final approach fix', 'At or above 3,000', 'At or below 3,000', 'At 3,000']);

/** A short approach for the key; a fix at the left leaves room for its figure on the right. */
const approach = (fix: Partial<ProcedureScene['fixes'][number]> = {}, line: Partial<ProcedureScene['lines'][number]> = {}, role: ProcedureScene['role'] = 'picked'): ProcedureScene => ({
  role,
  source: 'cifp',
  lines: [{dashed: false, points: [-HALF_W, 0.5, -1.2, 0.5], ...line}],
  holds: [],
  fixes: Object.keys(fix).length ? [{ident: '', x: -1.2, y: 0.5, ...fix}] : [],
});
const altitude = (kind: 'at' | 'at-or-above' | 'at-or-below') => approach({alt: {kind, ft: 3000}});

/** The key's entries; `xplane` is whether an X-Plane folder is open: what only its data draws is left out without it. */
export function legendEntries(xplane = true): LegendEntry[] {
  return all().filter((e) => xplane || !XPLANE_ONLY.has(e.label));
}

function all(): LegendEntry[] {
  return [
    {group: 'Airports and navaids', label: 'Airport with charts in the folder', scene: scene({airports: [{ident: '', name: '', x: 0, y: 0, charted: true}]})},
    {group: 'Airports and navaids', label: 'Airport without charts', scene: scene({airports: [{ident: '', name: '', x: 0, y: 0, charted: false}]})},
    ...(['VOR', 'VOR/DME', 'VORTAC', 'TACAN', 'DME'] as const).map((type): LegendEntry => ({group: 'Airports and navaids', label: type, scene: vor(type)})),
    {group: 'Airports and navaids', label: 'NDB', scene: scene({ndbs: [{ident: '', x: 0, y: 0, label: ''}]})},
    {group: 'Airports and navaids', label: 'Waypoint', scene: scene({waypoints: [{ident: '', x: 0, y: 0}]})},
    {group: 'Airports and navaids', label: 'Airway', scene: scene({airways: [{ident: '', x1: -HALF_W, y1: 0, x2: HALF_W, y2: 0}]})},
    {group: 'Airspace', label: 'Class B', scene: airspace('B')},
    {group: 'Airspace', label: 'Class C', scene: airspace('C')},
    {group: 'Airspace', label: 'Class D', scene: airspace('D')},
    {group: 'Airspace', label: 'Control zone (CTR)', scene: airspace('ctr')},
    {group: 'Airspace', label: 'Class A', scene: airspace('A')},
    {group: 'Airspace', label: 'Feet; may be a flight level here', scene: scene({airspaces: [{name: '', kind: 'restricted', rings: [ring()], limits: '9,500?', inside: [0, 0]}]})},
    {group: 'Airspace', label: 'Restricted, prohibited, warning, danger', scene: airspace('restricted')},
    {group: 'Airspace', label: 'MOA, alert, ADIZ', scene: airspace('moa')},
    {group: 'Airspace', label: 'Special flight rules area', scene: airspace('sfr')},
    {group: 'Airspace', label: 'Flight information region', scene: airspace('fir')},
    {group: 'Airspace', label: 'ATC centre sector', scene: airspace('sector')},
    {group: 'Hazards and procedures', label: 'Obstacle, top in ft above sea level', scene: scene({obstacles: [{x: -1.5, y: 0.6, msl: 1200, agl: 400, lit: false}]})},
    {group: 'Hazards and procedures', label: 'Obstacle, lit', scene: scene({obstacles: [{x: -1.5, y: 0.6, msl: 1200, agl: 400, lit: true}]})},
    {group: 'Hazards and procedures', label: 'Obstacle 1,000 ft or taller', scene: scene({obstacles: [{x: -1.5, y: 0.6, msl: 1800, agl: 1200, lit: true}]})},
    {group: 'Hazards and procedures', label: 'ILS, along its final approach course', scene: scene({feathers: [{label: '', points: [HALF_W, 0, -HALF_W, 0.35, -HALF_W + 0.5, 0, -HALF_W, -0.35]}]})},
    {group: 'Hazards and procedures', label: 'Extended runway centreline', scene: scene({centrelines: [[HALF_W, 0, -HALF_W, 0]]})},
    {group: 'Hazards and procedures', label: 'Holding pattern', scene: scene({holds: [{x: 1.2, y: -0.7, inboundTrue: 90, turn: 'R', legNm: 2.4}]})},
    {group: 'Hazards and procedures', label: 'Minimum sector altitude (MSA)', scene: scene({msa: [{x: 0, y: 0, magneticNorth: 0, sectors: [{fromTrue: 0, toTrue: 180, altitudeFt: 4500, radiusNm: 1.2}, {fromTrue: 180, toTrue: 360, altitudeFt: 6000, radiusNm: 1.2}]}]})},
    {
      group: 'Hazards and procedures',
      label: 'Chosen SID or STAR',
      scene: empty(),
      procedure: {role: 'picked', source: 'jeppesen', lines: [{dashed: false, points: [-HALF_W, 0.5, 0.6, -0.3]}], holds: [], fixes: [{ident: '', x: 0.6, y: -0.3}]},
    },
    {group: 'Hazards and procedures', label: 'Vectors', scene: empty(), procedure: {role: 'picked', source: 'jeppesen', lines: [{dashed: true, points: [-HALF_W, 0, HALF_W, 0]}], holds: [], fixes: []}},
    {group: 'Hazards and procedures', label: 'Approach in your flight plan', scene: empty(), procedure: approach({}, {points: [-HALF_W, 0, HALF_W, 0]}, 'plan')},
    {group: 'Hazards and procedures', label: 'Missed approach', scene: empty(), procedure: approach({}, {missed: true, points: [-HALF_W, 0, HALF_W, 0]})},
    {group: 'Hazards and procedures', label: 'Final approach fix', scene: empty(), procedure: approach({role: 'FAF', x: 0, y: 0}, {points: [-HALF_W, 0, 0, 0]})},
    {group: 'Hazards and procedures', label: 'At or above 3,000', scene: empty(), procedure: altitude('at-or-above')},
    {group: 'Hazards and procedures', label: 'At or below 3,000', scene: empty(), procedure: altitude('at-or-below')},
    {group: 'Hazards and procedures', label: 'At 3,000', scene: empty(), procedure: altitude('at')},
  ];
}
