// Online flying on the map: VATSIM aircraft as small arrows, controlled airports as letter tags, online centre
// sectors outlined. Everything is drawn in CSS px; the caller sets the device-pixel transform.

import type {OnlineAircraft, StationKind} from '../online/model.ts';
import {levelText} from '../online/traffic.ts';
import type {PlacedStation, Polygon} from '../online/vatspy.ts';
import {unwrapRing} from '../wx/hazards.ts';
import {WORLD_LAT} from './imagery.ts';
import {project, type LatLon} from './projection.ts';

/** Where a position is drawn (CSS px), on the copy of the world nearest the map's centre. */
export interface Placer {(lat: number, lon: number): {x: number; y: number}}

const RAD = Math.PI / 180;

/**
 * The zoom (CSS px per NM) from which airport ATC tags are drawn: where the map starts drawing every airport (detailAt's
 * allAirports): about 680 NM across the 1,024 px map of a 1,280 px window, 250 NM across a phone. Farther out (a coast, a continent) the map shows
 * only the aircraft arrows and the centre sectors with their labels, which a few hundred tags would bury.
 */
export const ATC_TAG_MIN_PX_PER_NM = 1.5;

export function aircraftLabel(a: OnlineAircraft, transitionFt?: number): string {
  return `${a.callsign} ${levelText(a.altitudeFt, transitionFt)}`;
}

/** The airport tag letters, as pilots know them: C (clearance delivery), G, T, A. */
const TAG_LETTERS: [StationKind, string][] = [['del', 'C'], ['gnd', 'G'], ['twr', 'T'], ['app', 'A']];

/** Each controlled airport's tag: `C G T A`, then `· ` and the ATIS letter (the letter alone with only an ATIS). */
export function stationTags(stations: readonly PlacedStation[]): Map<string, string> {
  const byAirport = new Map<string, {kinds: Set<StationKind>; atis?: string}>();
  for (const s of stations) {
    if (!s.airport || s.kind === 'ctr' || s.kind === 'fss') continue;
    let e = byAirport.get(s.airport);
    if (!e) byAirport.set(s.airport, (e = {kinds: new Set()}));
    e.kinds.add(s.kind);
    if (s.kind === 'atis' && s.atisLetter && !e.atis) e.atis = s.atisLetter;
  }
  const out = new Map<string, string>();
  for (const [icao, e] of byAirport) {
    const letters = TAG_LETTERS.filter(([k]) => e.kinds.has(k)).map(([, l]) => l).join(' ');
    const tag = letters && e.atis ? `${letters} · ${e.atis}` : letters || e.atis;
    if (tag) out.set(icao, tag);
  }
  return out;
}

export function sectorLabel(s: PlacedStation): string {
  return `${s.callsign} ${s.frequency}`;
}

/**
 * A ring placed whole (unwrapped across 180°), on the world copy nearest `centre`; `toXY` takes the map's frame (NM from the
 * centre). Latitudes are held to the map's world (±WORLD_LAT), so a ring reaching a pole stays finite.
 */
export function placeRingNear(ring: readonly LatLon[], centre: LatLon, toXY: (x: number, y: number) => {x: number; y: number}, turnFrom: readonly LatLon[] = ring): {x: number; y: number}[] {
  const whole = unwrapRing(ring);
  if (!whole.length) return [];
  // The world copy is chosen by `turnFrom` (a polygon's outer ring), so its holes land on the same copy.
  const own = unwrapRing(turnFrom);
  const lons = (own.length ? own : whole).map((p) => p.lon);
  const mid = (Math.min(...lons) + Math.max(...lons)) / 2;
  const turn = 360 * Math.round((centre.lon - mid) / 360);
  return whole.map((p) => toXY((p.lon + turn - centre.lon) * 60, project(Math.max(-WORLD_LAT, Math.min(WORLD_LAT, p.lat)), centre.lon, centre).y));
}

/** How near a tap must come to an online aircraft's arrow, CSS px: a finger (touch or pen) gets more room than a mouse. */
export function aircraftHitPx(pointerType: string): number {
  return pointerType === 'mouse' ? 12 : 18;
}

/** Half the arrow's length, CSS px. */
const ARROW = 6.5;

/** Half the arrow's length at a zoom (CSS px per NM): smaller farther out than the tags' zoom, where a continent's traffic crowds. */
export function arrowHalfAt(pxPerNm: number): number {
  return pxPerNm < ATC_TAG_MIN_PX_PER_NM ? 5 : ARROW;
}

/** Text written over a paper casing, so it reads on any background. */
function haloText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, paper?: string): void {
  if (paper) {
    ctx.strokeStyle = paper;
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.strokeText(text, x, y);
  }
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

/**
 * Each aircraft as a slim arrow on its heading (less the map's bearing under track-up), `arrow` px from tip to middle (6.5 by
 * default), with its callsign and level beside it when `labels`; a label that would overlap one already written is left out. With `view` (CSS px), an aircraft placed
 * farther than `margin` outside it is neither drawn nor measured. Returns where each was drawn, for taps.
 */
export function paintAircraft(ctx: CanvasRenderingContext2D, list: readonly OnlineAircraft[], place: Placer, o: {color: string; font: string; labels: boolean; bearingDeg: number; transitionFt?: number; paper?: string; view?: {width: number; height: number; margin: number}; arrow?: number}): {aircraft: OnlineAircraft; x: number; y: number}[] {
  const half = o.arrow ?? ARROW;
  const hits: {aircraft: OnlineAircraft; x: number; y: number}[] = [];
  const written: {x: number; y: number; w: number; h: number}[] = [];
  ctx.save();
  ctx.font = `600 10.5px ${o.font}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (const a of list) {
    const {x, y} = place(a.lat, a.lon);
    const v = o.view;
    if (v && (x < -v.margin || x > v.width + v.margin || y < -v.margin || y > v.height + v.margin)) continue;
    hits.push({aircraft: a, x, y});
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((a.headingDeg - o.bearingDeg) * RAD);
    ctx.beginPath();
    ctx.moveTo(0, -half);
    ctx.lineTo(half * 0.55, half);
    ctx.lineTo(0, half * 0.6);
    ctx.lineTo(-half * 0.55, half);
    ctx.closePath();
    if (o.paper) {
      ctx.strokeStyle = o.paper;
      ctx.lineWidth = 2.5;
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
    ctx.fillStyle = o.color;
    ctx.fill();
    ctx.restore();
    if (!o.labels) continue;
    const text = aircraftLabel(a, o.transitionFt);
    const box = {x: x + half + 3, y: y - 7, w: ctx.measureText(text).width, h: 14};
    if (written.some((b) => box.x < b.x + b.w && b.x < box.x + box.w && box.y < b.y + b.h && b.y < box.y + box.h)) continue;
    written.push(box);
    haloText(ctx, text, box.x, y, o.color, o.paper);
  }
  ctx.restore();
  return hits;
}

/** How far outside the view a sector's outline may lie before it is skipped, CSS px (the stroke and its tint reach in). */
const SECTOR_MARGIN = 40;

/** Whether a placed ring's bounding box lies wholly outside a `width` × `height` view, with `margin` to spare. */
function offScreen(pts: readonly {x: number; y: number}[], width: number, height: number, margin: number): boolean {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return maxX < -margin || minX > width + margin || maxY < -margin || minY > height + margin;
}

/** Where a sector's label goes, the top of its text box (CSS px): room kept above for the 11 px text. */
const LABEL_ROOM = 16;

/**
 * Where a ring's label is written (its text centred, bottom at `y`) so it shows in a `width` × `height` view: the topmost
 * vertex inside the view, else (the view inside or across the ring) the ring's top clamped into the view; undefined when the
 * ring is wholly off screen. `half` is half the text's width, kept clear of the sides.
 */
export function sectorLabelAt(pts: readonly {x: number; y: number}[], width: number, height: number, half: number): {x: number; y: number} | undefined {
  if (pts.length < 3) return undefined;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  if (Math.max(...xs) < 0 || Math.min(...xs) > width || Math.max(...ys) < 0 || Math.min(...ys) > height) return undefined;
  const mx = Math.min(half + 4, width / 2);
  const inside = pts.filter((p) => p.x >= mx && p.x <= width - mx && p.y >= LABEL_ROOM && p.y <= height);
  if (inside.length) {
    const top = inside.reduce((a, b) => (b.y < a.y ? b : a));
    return {x: top.x, y: top.y - 3};
  }
  const top = pts.reduce((a, b) => (b.y < a.y ? b : a));
  return {x: Math.max(mx, Math.min(width - mx, top.x)), y: Math.max(LABEL_ROOM, Math.min(height - 4, top.y - 3))};
}

export interface Box {x: number; y: number; w: number; h: number}

/** A sector label waiting to be written (after the tags, so it can give way to them). */
export interface SectorLabelPending {text: string; x: number; y: number; w: number}

/**
 * Each online centre's sectors outlined and lightly filled, each distinct polygon once (stations sharing a boundary share its
 * polygon array). A polygon's holes are left empty (filled even-odd). Returns the labels still to write with
 * `paintSectorLabels`: one per polygon, on the widest of a station's polygons on screen (by its outer ring) at a point of it
 * inside the view (`width` × `height`, CSS px); stations sharing that polygon share one label, the first by callsign with
 * ` +N` for the N others.
 */
export function paintSectors(ctx: CanvasRenderingContext2D, stations: readonly PlacedStation[], placeRing: (ring: readonly LatLon[], outer: readonly LatLon[]) => {x: number; y: number}[], o: {color: string; font: string; width: number; height: number}): SectorLabelPending[] {
  ctx.save();
  ctx.font = `700 11px ${o.font}`;
  const drawn = new Map<Polygon, {x: number; y: number}[][]>();
  const outerOf = (poly: Polygon): {x: number; y: number}[] => drawn.get(poly)![0]!;
  const ptsOf = (poly: Polygon): {x: number; y: number}[] => {
    const known = drawn.get(poly);
    if (known) return known[0]!;
    const rings = poly.map((r) => placeRing(r, poly[0]!));
    drawn.set(poly, rings);
    const outer = rings[0]!;
    if (outer.length < 3 || offScreen(outer, o.width, o.height, SECTOR_MARGIN)) return outer;
    ctx.beginPath();
    for (const pts of rings) {
      if (pts.length < 3) continue;
      pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
    }
    ctx.globalAlpha = 0.06;
    ctx.fillStyle = o.color;
    ctx.fill('evenodd');
    ctx.globalAlpha = 1;
    ctx.strokeStyle = o.color;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    return outer;
  };
  const sorted = [...stations].filter((s) => s.sectors?.length).sort((a, b) => (a.callsign < b.callsign ? -1 : a.callsign > b.callsign ? 1 : 0));
  /** Each station's widest polygon on screen whose label (`labelW` wide) fits. */
  const choose = (s: PlacedStation, labelW: number): Polygon | undefined => {
    let best: Polygon | undefined;
    let largestSpan = -1;
    for (const sector of s.sectors!) {
      for (const poly of sector.polygons) {
        const pts = ptsOf(poly);
        if (pts.length < 3 || !sectorLabelAt(pts, o.width, o.height, labelW / 2)) continue;
        const xs = pts.map((p) => p.x);
        const span = Math.max(...xs) - Math.min(...xs);
        if (span > largestSpan) [best, largestSpan] = [poly, span];
      }
    }
    return best;
  };
  const groups = new Map<Polygon, PlacedStation[]>();
  for (const s of sorted) {
    const best = choose(s, ctx.measureText(sectorLabel(s)).width);
    if (!best) continue;
    const g = groups.get(best);
    if (g) g.push(s);
    else groups.set(best, [s]);
  }
  const textOf = (list: readonly PlacedStation[]): string => sectorLabel(list[0]!) + (list.length > 1 ? ` +${list.length - 1}` : '');
  const labels: SectorLabelPending[] = [];
  for (const [poly, list] of groups) {
    const text = textOf(list);
    const w = ctx.measureText(text).width;
    const at = sectorLabelAt(outerOf(poly), o.width, o.height, w / 2);
    if (at) labels.push({text, x: at.x, y: at.y, w});
  }
  ctx.restore();
  return labels;
}

/** Writes the sector labels `paintSectors` returned, leaving out one that overlaps a box in `avoid` (the tags) or a label already written. Returns the labels written. */
export function paintSectorLabels(ctx: CanvasRenderingContext2D, labels: readonly SectorLabelPending[], avoid: readonly Box[], o: {color: string; font: string; paper?: string}): SectorLabelPending[] {
  const written: SectorLabelPending[] = [];
  ctx.save();
  ctx.font = `700 11px ${o.font}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  const boxes = [...avoid];
  for (const l of labels) {
    const box = {x: l.x - l.w / 2, y: l.y - 13, w: l.w, h: 13};
    if (boxes.some((b) => box.x < b.x + b.w && b.x < box.x + box.w && box.y < b.y + b.h && b.y < box.y + box.h)) continue;
    boxes.push(box);
    written.push(l);
    haloText(ctx, l.text, l.x, l.y, o.color, o.paper);
  }
  ctx.restore();
  return written;
}

/** A rounded rectangle as a path, for browsers without `roundRect`. */
function roundedPill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Each airport's tag in a small pill above and right of its symbol. `at` says where the airport is drawn; `named` when the map
 * draws no symbol there (zoomed out), so the tag carries the ICAO. An airport `at` can't place is left out, and so is one placed farther than `view.margin` outside the view (CSS px), and so is a pill
 * that would overlap one already placed (the drawn airports' go first). Nothing below ATC_TAG_MIN_PX_PER_NM. Returns the
 * pills drawn, each with its airport.
 */
export function paintTags(ctx: CanvasRenderingContext2D, tags: Map<string, string>, at: (icao: string) => {x: number; y: number; named?: boolean} | undefined, o: {color: string; font: string; paper?: string; pxPerNm: number; view?: {width: number; height: number; margin: number}}): (Box & {icao: string})[] {
  if (o.pxPerNm < ATC_TAG_MIN_PX_PER_NM) return [];
  ctx.save();
  ctx.font = `700 10px ${o.font}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  // Airports the map draws first, then the named ones; a pill that would overlap one already placed is left out.
  const placed = [...tags].flatMap(([icao, tag]) => {
    const p = at(icao);
    const v = o.view;
    if (p && v && (p.x < -v.margin || p.x > v.width + v.margin || p.y < -v.margin || p.y > v.height + v.margin)) return [];
    return p ? [{icao, tag, ...p}] : [];
  });
  placed.sort((a, b) => Number(Boolean(a.named)) - Number(Boolean(b.named)));
  const boxes: (Box & {icao: string})[] = [];
  for (const p of placed) {
    const text = p.named ? `${p.icao} ${p.tag}` : p.tag;
    const w = ctx.measureText(text).width + 8;
    const h = 13;
    const x = p.x + 7;
    const y = p.y - 7 - h;
    if (boxes.some((b) => x < b.x + b.w && b.x < x + w && y < b.y + b.h && b.y < y + h)) continue;
    boxes.push({x, y, w, h, icao: p.icao});
    ctx.beginPath();
    // roundRect needs Safari 16 (iPadOS 16); the same pill is drawn with arcTo before it.
    if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, 3);
    else roundedPill(ctx, x, y, w, h, 3);
    if (o.paper) {
      ctx.strokeStyle = o.paper;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.fillStyle = o.color;
    ctx.fill();
    ctx.fillStyle = o.paper ?? '#fff';
    ctx.fillText(text, x + 4, y + h / 2 + 0.5);
  }
  ctx.restore();
  return boxes;
}

/**
 * Where the traffic card hangs this frame: at its aircraft's drawn point (CSS px), to the right of it on the map's left
 * half and to the left on the right half, moved in on a narrow map so a card `cardW` wide stays whole. Undefined when that
 * callsign isn't drawn on screen this frame (off screen, gone, or on the ground and hidden by zoom): the card closes.
 */
export function anchorTraffic(hits: readonly {aircraft: OnlineAircraft; x: number; y: number}[], callsign: string, width: number, height: number, cardW: number): {x: number; y: number; flip: boolean} | undefined {
  const hit = hits.find((h) => h.aircraft.callsign === callsign && h.x >= 0 && h.x <= width && h.y >= 0 && h.y <= height);
  if (!hit) return undefined;
  const flip = hit.x > width / 2;
  const x = flip ? Math.min(Math.max(hit.x, cardW), width) : Math.max(Math.min(hit.x, width - cardW), 0);
  return {x, y: hit.y, flip};
}
