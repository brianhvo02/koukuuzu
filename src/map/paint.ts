// Draws a map scene onto a canvas. Everything is placed in screen pixels (nautical miles ×
// scale + offset) so symbols and type stay the same size at every zoom. Symbols go down
// first, then the labels, most important first, each only where it doesn't cover another.

import {holdRacetrack} from '../nav/hold.ts';
import {arcAngle, toScreen, type View} from '../render/view.ts';
import {boxOf, clipPolygon, inside, type Box} from './base.ts';
import type {EffectiveShow} from './layers.ts';
import {paintGround, type Ground} from './paint-ground.ts';
import {pxPerNm} from './projection.ts';
import {layersAt, placeLabels, type Label, type FlightLineScene, type MapScene, type ProcedureScene} from './scene.ts';

export type {Ground} from './paint-ground.ts';

export interface MapColors {
  paper: string;
  ink: string;
  pencil: string;
  /** The selected airport. */
  selected: string;
  vor: string;
  ndb: string;
  /** Airspace: classes B and D, class C, special use. */
  classB: string;
  classC: string;
  specialUse: string;
  /** ATC centre sectors. */
  sector: string;
  /** Obstacles and their heights. */
  obstacle: string;
  /** Holding patterns. */
  hold: string;
  /** Minimum sector altitude circles. */
  msa: string;
  /** The chosen SID or STAR. */
  procedure: string;
  /** The loaded flight plan's line. */
  flightLine: string;
  /** The ground: water, land, country borders, MORA figures. */
  sea: string;
  land: string;
  border: string;
  mora: string;
  font: string;
}

/** Bounding boxes of airspace rings, worked out once per ring. */
const ringBoxes = new WeakMap<readonly number[], Box>();

/** One line of a chart label: an altitude figure may carry a bar, under for at or above, over for at or below, both for at. */
interface TextLine {
  text: string;
  font: string;
  bar?: 'under' | 'over' | 'both';
}

interface Text extends Label {
  font: string;
  color: string;
  /** A chart label of several lines, drawn instead of `text`. */
  lines?: TextLine[];
}

const LINE = 15;

/** The figures of an altitude constraint, each with its bars: between is the upper figure over and the lower under. */
function altitudeLines(alt: NonNullable<ProcedureScene['fixes'][number]['alt']>, font: string): TextLine[] {
  const ft = (n: number) => n.toLocaleString('en-US');
  if (alt.kind === 'between') return [{text: ft(alt.ft), font, bar: 'over'}, ...(alt.lowerFt !== undefined ? [{text: ft(alt.lowerFt), font, bar: 'under' as const}] : [])];
  return [{text: ft(alt.ft), font, ...(alt.kind === 'at-or-above' ? {bar: 'under' as const} : alt.kind === 'at-or-below' ? {bar: 'over' as const} : {bar: 'both' as const})}];
}

/** Airspace outlines that aren't solid: class D and alert areas and MOAs dashed, special flight rules areas dash-dot, the ADIZ dotted. */
const DASHES: Partial<Record<MapScene['airspaces'][number]['kind'], number[]>> = {D: [7, 4], alert: [5, 4], moa: [5, 4], sfr: [10, 3, 2, 3], adiz: [1.5, 4], fir: [12, 3, 2, 3], ctr: [7, 4], sector: [12, 3, 2, 3]};

const NAME = 11;
const SMALL = 10;

/**
 * Paints the map. CIFP procedures are labelled by the zoom painted at (procedureLabelsAt); `procedureLabels`
 * overrides that for the key, which draws at one small fixed zoom but shows the full chart labels. `underSymbols`, when
 * given, paints a layer of the caller's over the ground and the airspace, under the obstacles, airways, procedures, airports
 * and every other symbol (VATSIM's online sectors); it runs between a save and a restore, with the device-pixel transform set.
 */
export function paintMap(ctx: CanvasRenderingContext2D, scene: MapScene, view: View, colors: MapColors, layers: EffectiveShow, selected?: string, ground?: Ground, procedures: readonly ProcedureScene[] = [], flightLine?: FlightLineScene, procedureLabels?: 'none' | 'names' | 'full', underSymbols?: () => void): void {
  const {scale, offsetX, offsetY, dpr} = view;
  // Chart units to screen px through the rotation-aware transform (identity at bearing 0).
  const s = (x: number, y: number) => toScreen(x, y, view);
  // What to show is judged in pixels per ground mile, which grows with latitude under Mercator.
  const show = layersAt(ground ? pxPerNm(scale, ground.centre) : scale);
  const w = ctx.canvas.width / dpr;
  const h = ctx.canvas.height / dpr;
  const onScreen = (x: number, y: number, margin = 60) => x > -margin && y > -margin && x < w + margin && y < h + margin;
  // A holding pattern's racetrack, added to the current path.
  const racetrack = (h: {x: number; y: number; inboundTrue: number; turn: 'L' | 'R'; legNm: number}) => {
    const r = holdRacetrack(h.inboundTrue, h.turn, h.legNm);

    const at = (dx: number, dy: number) => {
      const p = s(h.x + dx, h.y + dy);
      return [p.x, p.y] as const;
    };
    ctx.moveTo(...at(r.inbound[0], r.inbound[1]));
    ctx.lineTo(...at(r.inbound[2], r.inbound[3]));
    ctx.arc(...at(r.turns[0]!.x, r.turns[0]!.y), r.radius * scale, arcAngle(r.turns[0]!.start, view), arcAngle(r.turns[0]!.end, view), r.anticlockwise);
    ctx.lineTo(...at(r.outbound[2], r.outbound[3]));
    ctx.arc(...at(r.turns[1]!.x, r.turns[1]!.y), r.radius * scale, arcAngle(r.turns[1]!.start, view), arcAngle(r.turns[1]!.end, view), r.anticlockwise);
  };

  // A Maltese cross: four arms widening to notched ends, in the current fill, edged in paper so it reads over lines.
  const maltese = (x: number, y: number) => {
    const reach = 9;
    const half = 5;
    const notch = 3;
    ctx.beginPath();
    for (let k = 0; k < 4; k++) {
      const c = Math.cos((k * Math.PI) / 2);
      const n = Math.sin((k * Math.PI) / 2);
      // In the arm's frame (u along it, v across it), the arm from the middle to its notched end.
      const at = (u: number, v: number) => [x + u * c - v * n, y + u * n + v * c] as const;
      ctx.moveTo(x, y);
      ctx.lineTo(...at(reach, -half));
      ctx.lineTo(...at(reach - notch, 0));
      ctx.lineTo(...at(reach, half));
      ctx.closePath();
    }
    ctx.save();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = colors.paper;
    ctx.stroke();
    ctx.restore();
    ctx.fill();
  };

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = colors.paper;
  ctx.fillRect(0, 0, w, h);
  if (ground) paintGround(ctx, ground, view, colors, w, h);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Labels in the order they claim space; text is measured as it is queued.
  const queue: Text[] = [];
  const text = (t: string, x: number, y: number, font: string, color: string) => {
    ctx.font = font;
    const size = font.includes(`${SMALL}px`) ? SMALL : NAME;
    queue.push({text: t, x, y: y - size / 2 - 1, width: ctx.measureText(t).width, height: size + 2, font, color});
  };
  const bold = `600 ${NAME}px ${colors.font}`;
  const regular = `${NAME}px ${colors.font}`;
  const small = `${SMALL}px ${colors.font}`;

  // Airspace first, under everything: classes B and C solid, D dashed; special use with a
  // light band just inside its edge (restricted, prohibited, warning, danger) or broken (the rest).
  // A ring reaching far off screen (an ocean FIR at an airport's zoom) is clipped to the area
  // round it first: canvas loses precision with coordinates that far out.
  const around = {x: (-w - offsetX) / scale, y: (-h - offsetY) / scale, width: (3 * w) / scale, height: (3 * h) / scale};
  const ring = (r: readonly number[]) => {
    let box = ringBoxes.get(r);
    if (!box) ringBoxes.set(r, (box = boxOf(r)));
    const points = inside(around, box) ? r : clipPolygon(Float32Array.from(r), around);
    ctx.beginPath();
    for (let i = 0; i < points.length; i += 2) {
      const p = s(points[i]!, points[i + 1]!);
      ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
  };
  const airspaceColor = (kind: MapScene['airspaces'][number]['kind']) => (kind === 'fir' || kind === 'A' ? colors.pencil : kind === 'sector' ? colors.sector : kind === 'C' ? colors.classC : kind === 'B' || kind === 'D' || kind === 'ctr' ? colors.classB : colors.specialUse);
  for (const a of scene.airspaces) {
    const color = airspaceColor(a.kind);
    const banded = a.kind === 'restricted' || a.kind === 'prohibited' || a.kind === 'warning' || a.kind === 'danger';
    ctx.strokeStyle = color;
    for (const r of a.rings) {
      if (banded) {
        ctx.save();
        ring(r);
        ctx.clip();
        ctx.globalAlpha = 0.18;
        ctx.lineWidth = 10;
        ctx.stroke();
        ctx.restore();
      }
      ring(r);
      ctx.setLineDash(DASHES[a.kind] ?? []);
      ctx.lineWidth = a.kind === 'B' || a.kind === 'C' || a.kind === 'sfr' ? 2.5 : a.kind === 'fir' ? 1.2 : a.kind === 'A' || a.kind === 'sector' ? 1 : 1.5;
      ctx.globalAlpha = 0.8;
      ctx.stroke();
    }
  }
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;

  if (underSymbols) {
    ctx.save();
    underSymbols();
    ctx.restore();
  }

  // Obstacles, as on aeronautical charts: an upright V over a dot at its foot, taller for 1,000 ft
  // and more above ground, with rays from the top when lit. Shortest first so the tallest lie on top.
  ctx.strokeStyle = colors.obstacle;
  ctx.fillStyle = colors.obstacle;
  ctx.lineWidth = 1.2;
  for (let i = scene.obstacles.length - 1; i >= 0; i--) {
    const o = scene.obstacles[i]!;
    const {x, y} = s(o.x, o.y);
    if (!onScreen(x, y, 10)) continue;
    const tall = o.agl >= 1000 ? 11 : 8;
    ctx.beginPath();
    ctx.moveTo(x - tall * 0.4, y);
    ctx.lineTo(x, y - tall);
    ctx.lineTo(x + tall * 0.4, y);
    if (o.lit) {
      for (const [dx, dy] of [[-3.5, -2], [0, -4], [3.5, -2]] as const) {
        ctx.moveTo(x + dx * 0.4, y - tall + dy * 0.4);
        ctx.lineTo(x + dx, y - tall + dy);
      }
    }
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 1.3, 0, 2 * Math.PI);
    ctx.fill();
  }

  // Airways: thin pencil lines.
  ctx.strokeStyle = colors.pencil;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const a of scene.airways) {
    const p1 = s(a.x1, a.y1);
    const p2 = s(a.x2, a.y2);
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Holding patterns: racetracks at their fixes, inbound leg ending at the fix.
  ctx.strokeStyle = colors.hold;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (const h of scene.holds) {
    const p = s(h.x, h.y);
    if (onScreen(p.x, p.y, h.legNm * 1.6 * scale)) racetrack(h);
  }
  ctx.stroke();

  // Minimum sector altitudes: a thin circle at each sector's radius, dividers from the centre, a tick at
  // magnetic north, and the altitude in hundreds of feet in each wedge (drawn last, over the lines).
  const msaLabels: {t: string; x: number; y: number}[] = [];
  if (layers.msa && scene.msa.length) {
    ctx.strokeStyle = colors.msa;
    ctx.lineWidth = 1;
    const rad = (bearing: number) => (bearing * Math.PI) / 180;
    // Screen position of a point `nm` out from the centre on a true bearing.
    const at = (m: MapScene['msa'][number], bearing: number, nm: number) => s(m.x + nm * Math.sin(rad(bearing)), m.y - nm * Math.cos(rad(bearing)));
    for (const m of scene.msa) {
      const c = s(m.x, m.y);
      const reach = Math.max(...m.sectors.map((q) => q.radiusNm)) * scale;
      if (!onScreen(c.x, c.y, reach)) continue;
      ctx.beginPath();
      for (const q of m.sectors) {
        const full = q.toTrue - q.fromTrue >= 360;
        const start = at(m, q.fromTrue, q.radiusNm);
        ctx.moveTo(start.x, start.y);
        ctx.arc(c.x, c.y, q.radiusNm * scale, arcAngle(rad(q.fromTrue - 90), view), arcAngle(rad(q.toTrue - 90), view));
        if (!full) {
          // Dividers: out along the sector's start edge from the centre.
          ctx.moveTo(c.x, c.y);
          ctx.lineTo(start.x, start.y);
        }
        const mid = (q.fromTrue + q.toTrue) / 2;
        const p = at(m, mid, q.radiusNm * 0.62);
        msaLabels.push({t: String(Math.round(q.altitudeFt / 100)), x: p.x, y: p.y});
      }
      if (m.magneticNorth !== null) {
        const a = at(m, m.magneticNorth, m.sectors[0]!.radiusNm);
        const b = at(m, m.magneticNorth, m.sectors[0]!.radiusNm + 7 / scale);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      ctx.stroke();
    }
  }

  // The chosen procedure and the plan's approach, over the airways: each route fix to fix, a filled
  // triangle at each fix and a Maltese cross at the final approach fix. The plan's is in the flight line's
  // colour; the missed approach is the same hue, dashed and lighter; a transition not chosen is thin and faint.
  for (const procedure of procedures) {
    const color = procedure.role === 'plan' ? colors.flightLine : colors.procedure;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    for (const style of ['faint', 'solid', 'dashed', 'missed'] as const) {
      ctx.lineWidth = style === 'faint' ? 1 : 2.2;
      ctx.globalAlpha = style === 'faint' ? 0.5 : style === 'missed' ? 0.6 : 1;
      ctx.setLineDash(style === 'dashed' || style === 'missed' ? [7, 5] : []);
      ctx.beginPath();
      for (const {points, dashed, missed, faint} of procedure.lines) {
        if ((faint ? 'faint' : missed ? 'missed' : dashed ? 'dashed' : 'solid') !== style) continue;
        for (let i = 0; i + 1 < points.length; i += 2) {
          const p = s(points[i]!, points[i + 1]!);
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
      }
      // The holds as their lines are: the missed approach's dashed and lighter, a transition not chosen's faint.
      for (const h of procedure.holds) if ((h.faint ? 'faint' : h.missed ? 'missed' : 'solid') === style) racetrack(h);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.lineWidth = 2.2;
    ctx.globalAlpha = 1;
    for (const f of procedure.fixes) {
      const {x, y} = s(f.x, f.y);
      ctx.globalAlpha = f.faint ? 0.5 : 1;
      if (f.role === 'FAF') {
        maltese(x, y);
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(x, y - 5);
      ctx.lineTo(x + 4.5, y + 3);
      ctx.lineTo(x - 4.5, y + 3);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    // The fix the profile strip (or the pointer) has picked out: a ring round it.
    const picked = procedure.highlighted === undefined ? undefined : procedure.fixes.find((f) => f.ident === procedure.highlighted);
    if (picked) {
      const {x, y} = s(picked.x, picked.y);
      ctx.lineWidth = 2.5;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(x, y, 11, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // The loaded flight plan: one line through its points, a dot at each, a ring at the origin and a square at the destination.
  if (flightLine) {
    ctx.strokeStyle = colors.flightLine;
    ctx.fillStyle = colors.flightLine;
    ctx.lineWidth = 2.5;
    ctx.setLineDash([]);
    ctx.beginPath();
    for (let i = 0; i + 1 < flightLine.line.length; i += 2) {
      const p = s(flightLine.line[i]!, flightLine.line[i + 1]!);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
    ctx.lineWidth = 2;
    for (const f of flightLine.fixes) {
      const {x, y} = s(f.x, f.y);
      ctx.beginPath();
      if (f.role === 'origin') {
        ctx.arc(x, y, 6, 0, 2 * Math.PI);
        ctx.stroke();
      } else if (f.role === 'dest') {
        ctx.rect(x - 5, y - 5, 10, 10);
        ctx.stroke();
      } else {
        ctx.arc(x, y, 3, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
  }

  // Waypoints: small open triangles. The layer filter can force them on or off; otherwise it
  // matches the zoom rule the labels use (layersAt), so Auto is unchanged.
  if (layers.waypoints) {
    ctx.strokeStyle = colors.pencil;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const p of scene.waypoints) {
      const q = s(p.x, p.y);
      const x = q.x;
      const y = q.y;
      if (!onScreen(x, y)) continue;
      ctx.moveTo(x, y - 3.5);
      ctx.lineTo(x + 3.5, y + 2.5);
      ctx.lineTo(x - 3.5, y + 2.5);
      ctx.closePath();
    }
    ctx.stroke();
  }

  // NDBs: a dotted ring around a dot.
  ctx.fillStyle = colors.ndb;
  for (const n of scene.ndbs) {
    const q = s(n.x, n.y);
    const x = q.x;
    const y = q.y;
    if (!onScreen(x, y)) continue;
    for (let i = 0; i < 12; i++) {
      const t = (i / 12) * 2 * Math.PI;
      ctx.fillRect(x + 7 * Math.cos(t) - 0.75, y + 7 * Math.sin(t) - 0.75, 1.5, 1.5);
    }
    ctx.beginPath();
    ctx.arc(x, y, 2, 0, 2 * Math.PI);
    ctx.fill();
  }

  // VHF navaids, as on aeronautical charts: a VOR is a hexagon with a dot, a VOR/DME the same
  // in a box, a VORTAC a hexagon with three solid leaves, a TACAN the leaves in outline with no
  // dot, a DME a box with a dot.
  ctx.strokeStyle = colors.vor;
  ctx.fillStyle = colors.vor;
  ctx.lineWidth = 1.5;
  const corner = (x: number, y: number, i: number, r = 6) => [x + r * Math.cos((i * Math.PI) / 3), y + r * Math.sin((i * Math.PI) / 3)] as const;
  for (const v of scene.vors) {
    const q = s(v.x, v.y);
    const x = q.x;
    const y = q.y;
    if (!onScreen(x, y)) continue;
    if (v.type !== 'DME') {
      ctx.beginPath();
      for (let i = 0; i < 6; i++) ctx.lineTo(...corner(x, y, i));
      ctx.closePath();
      ctx.stroke();
    }
    if (v.type === 'VORTAC' || v.type === 'TACAN') {
      // Leaves on the lower-right, lower-left and top edges, standing 4 px out.
      for (const i of [0, 2, 4]) {
        // Outward from the middle of the edge.
        const [ox, oy] = corner(0, 0, i + 0.5, 4);
        const [ax, ay] = corner(x, y, i);
        const [bx, by] = corner(x, y, i + 1);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.lineTo(bx + ox, by + oy);
        ctx.lineTo(ax + ox, ay + oy);
        ctx.closePath();
        if (v.type === 'VORTAC') ctx.fill();
        else ctx.stroke();
      }
    }
    if (v.type === 'VOR/DME') ctx.strokeRect(x - 8, y - 7, 16, 14);
    if (v.type === 'DME') ctx.strokeRect(x - 6, y - 5, 12, 10);
    if (v.type !== 'TACAN') {
      ctx.beginPath();
      ctx.arc(x, y, 1.5, 0, 2 * Math.PI);
      ctx.fill();
    }
  }

  // Final approach courses, under the runways. A runway end without an ILS gets a thin broken
  // extended centreline; an ILS gets the chart's localizer feather, its right half (as flown) shaded.
  if (layers.approaches) {
    ctx.strokeStyle = colors.pencil;
    ctx.lineWidth = 1;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    for (const [x1, y1, x2, y2] of scene.centrelines) {
      const p1 = s(x1, y1);
      const p2 = s(x2, y2);
      if (!onScreen(p1.x, p1.y, 400) && !onScreen(p2.x, p2.y, 400)) continue;
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    for (const f of scene.feathers) {
      const [tx, ty, lx, ly, nx, ny, rx, ry] = f.points;
      const [tip, left, notch, right] = [s(tx, ty), s(lx, ly), s(nx, ny), s(rx, ry)];
      if (!onScreen(tip.x, tip.y, 400) && !onScreen(notch.x, notch.y, 400)) continue;
      ctx.fillStyle = colors.procedure;
      ctx.globalAlpha = 0.22;
      ctx.beginPath();
      ctx.moveTo(tip.x, tip.y);
      ctx.lineTo(notch.x, notch.y);
      ctx.lineTo(right.x, right.y);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = colors.procedure;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(tip.x, tip.y);
      ctx.lineTo(left.x, left.y);
      ctx.lineTo(notch.x, notch.y);
      ctx.lineTo(right.x, right.y);
      ctx.closePath();
      ctx.moveTo(tip.x, tip.y);
      ctx.lineTo(notch.x, notch.y);
      ctx.stroke();
      // Named once there is room: beside the notch, clear of the feather's own lines.
      if (show.waypoints || Math.hypot(notch.x - tip.x, notch.y - tip.y) > 160) text(f.label, notch.x + 6, notch.y, small, colors.procedure);
    }
  }

  // Runways at their true length, never thinner than a hairline.
  ctx.strokeStyle = colors.ink;
  ctx.lineWidth = Math.max(1.5, Math.min(4, scale * 0.03));
  ctx.beginPath();
  for (const [x1, y1, x2, y2] of scene.runways) {
    const p1 = s(x1, y1);
    const p2 = s(x2, y2);
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
  }
  ctx.stroke();

  // Airports: a heavier ring when the folder has their charts, a light one when it doesn't;
  // zoomed out, dots. The selected airport is always a ring.
  for (const a of scene.airports) {
    const q = s(a.x, a.y);
    const x = q.x;
    const y = q.y;
    if (!onScreen(x, y)) continue;
    const isSelected = a.ident === selected;
    if (show.airportDots && !isSelected) {
      ctx.fillStyle = a.charted ? colors.ink : colors.pencil;
      ctx.beginPath();
      ctx.arc(x, y, a.charted ? 2 : 1.5, 0, 2 * Math.PI);
      ctx.fill();
      continue;
    }
    ctx.strokeStyle = isSelected ? colors.selected : a.charted ? colors.ink : colors.pencil;
    ctx.lineWidth = isSelected ? 2.5 : 1.5;
    ctx.beginPath();
    ctx.arc(x, y, a.charted || isSelected ? 7 : 5, 0, 2 * Math.PI);
    ctx.stroke();
  }

  // Labels, most important first: the selected airport, airports with charts, navaids,
  // the other airports, airway names, waypoint names.
  const airport = (a: MapScene['airports'][number], font: string, color: string) => {
    const p = s(a.x, a.y);
    text(a.ident, p.x + (show.airportDots && a.ident !== selected ? 4 : 10), p.y + (show.airportDots && a.ident !== selected ? 0 : 10), font, color);
  };
  for (const a of scene.airports) if (a.ident === selected) airport(a, bold, colors.selected);
  for (const procedure of procedures) {
    const color = procedure.role === 'plan' ? colors.flightLine : colors.procedure;
    // Jeppesen's procedures keep their fix names at every zoom; CIFP ones are labelled by zoom.
    const level = procedure.source === 'jeppesen' ? 'names' : procedureLabels ?? show.procedureLabels;
    if (level === 'none') continue;
    for (const f of procedure.fixes) {
      const p = s(f.x, f.y);
      if (!onScreen(p.x, p.y, 0)) continue;
      const lines: TextLine[] = [];
      const head = level === 'full' && !f.faint ? [f.ident, f.role].filter(Boolean).join(' ') : f.ident;
      if (head) lines.push({text: head, font: bold});
      if (level === 'full' && !f.faint) {
        if (f.alt) lines.push(...altitudeLines(f.alt, regular));
        if (f.speedKt) lines.push({text: `${f.speedKt} kt`, font: small});
      }
      if (!lines.length) continue;
      // The cross's arm reaches 9 px from the fix, the triangle 5.
      const gap = f.role === 'FAF' ? 11 : 7;
      if (lines.length === 1 && !lines[0]!.bar) {
        text(lines[0]!.text, p.x + gap, p.y, lines[0]!.font, color);
        continue;
      }
      const width = Math.max(...lines.map((l) => ((ctx.font = l.font), ctx.measureText(l.text).width)));
      queue.push({text: head, x: p.x + gap + 2, y: p.y - LINE / 2, width, height: lines.length * LINE, font: bold, color, lines});
    }
    if (level === 'full' && procedure.finalLabel && procedure.finalLabelAt) {
      const p = s(procedure.finalLabelAt.x, procedure.finalLabelAt.y);
      if (onScreen(p.x, p.y, 0)) {
        // On the other side of the line from the fix labels, which are written to its right.
        ctx.font = small;
        text(procedure.finalLabel, p.x - 8 - ctx.measureText(procedure.finalLabel).width, p.y, small, color);
      }
    }
  }
  if (show.airportNames) for (const a of scene.airports) {
    const p = s(a.x, a.y);
    if (a.charted && a.ident !== selected && onScreen(p.x, p.y, 0)) airport(a, show.airportDots ? small : bold, colors.ink);
  }
  for (const [list, color] of [
    [scene.vors, colors.vor],
    [scene.ndbs, colors.ndb],
  ] as const) {
    for (const n of list) {
      const q = s(n.x, n.y);
      const x = q.x + 10;
      const y = q.y;
      if (!onScreen(x, y, 0)) continue;
      text(n.ident, x, y - 5, bold, color);
      if (show.navaidNames) text(n.label, x, y + 7, small, color);
    }
  }
  // Flight-line fix names rank below chart-airport and navaid names so they fill remaining space.
  for (const f of flightLine?.fixes ?? []) {
    const p = s(f.x, f.y);
    if (onScreen(p.x, p.y, 0)) text(f.ident, p.x + 9, p.y - 8, bold, colors.flightLine);
  }
  if (show.otherAirportNames) for (const a of scene.airports) {
    const p = s(a.x, a.y);
    if (!a.charted && a.ident !== selected && onScreen(p.x, p.y, 0)) airport(a, regular, colors.pencil);
  }
  // Airspace names, once each, at the highest point of the outline on screen.
  const named = new Set<string>();
  for (const a of scene.airspaces) {
    const special = a.kind !== 'A' && a.kind !== 'B' && a.kind !== 'C' && a.kind !== 'D' && a.kind !== 'ctr';
    const label = a.kind === 'fir' ? `${a.name} FIR` : special ? a.name : `${a.name} (${a.kind === 'ctr' ? 'CTR' : a.kind})`;
    if (!a.name || named.has(label)) continue;
    let top: [number, number] | undefined;
    for (const r of a.rings) {
      for (let i = 0; i < r.length; i += 2) {
        const q = s(r[i]!, r[i + 1]!);
        const x = q.x;
        const y = q.y;
        if (onScreen(x, y, -20) && (!top || y < top[1])) top = [x, y];
      }
    }
    if (!top) continue;
    named.add(label);
    ctx.font = small;
    text(label, top[0] - ctx.measureText(label).width / 2, top[1] + 9, small, airspaceColor(a.kind));
  }
  // Each sector's floor and ceiling inside it, where the sector is wider than the text.
  if (show.airspaceLimits) {
    ctx.font = small;
    for (const a of scene.airspaces) {
      if (!a.limits || !a.inside) continue;
      const q = s(a.inside[0], a.inside[1]);
      const x = q.x;
      const y = q.y;
      if (!onScreen(x, y, 0)) continue;
      const width = ctx.measureText(a.limits).width;
      let west = Infinity;
      let east = -Infinity;
      for (const r of a.rings) for (let i = 0; i < r.length; i += 2) [west, east] = [Math.min(west, r[i]!), Math.max(east, r[i]!)];
      if ((east - west) * scale < width + 8) continue;
      text(a.limits, x - width / 2, y, small, airspaceColor(a.kind));
    }
  }
  if (show.airwayNames) {
    for (const a of scene.airways) {
      const q = s((a.x1 + a.x2) / 2, (a.y1 + a.y2) / 2);
      const x = q.x;
      const y = q.y;
      if (!onScreen(x, y, 0)) continue;
      ctx.font = small;
      text(a.ident, x - ctx.measureText(a.ident).width / 2, y, small, colors.pencil);
    }
  }
  if (show.waypointNames) for (const p of scene.waypoints) {
    const q = s(p.x, p.y);
    if (onScreen(q.x, q.y, 0)) text(p.ident, q.x + 6, q.y, small, colors.pencil);
  }
  // Obstacles' tops above sea level, tallest first, with their height above ground once close in.
  for (const o of scene.obstacles) {
    const {x, y} = s(o.x, o.y);
    if (!onScreen(x, y, 0)) continue;
    const label = show.obstacleHeights ? `${o.msl.toLocaleString('en-US')} (${o.agl.toLocaleString('en-US')})` : o.msl.toLocaleString('en-US');
    text(label, x + 5, y - 4, small, colors.obstacle);
  }

  if (msaLabels.length) {
    ctx.font = `600 ${NAME}px ${colors.font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3;
    for (const l of msaLabels) {
      ctx.strokeStyle = colors.paper;
      ctx.strokeText(l.t, l.x, l.y);
      ctx.fillStyle = colors.msa;
      ctx.fillText(l.t, l.x, l.y);
    }
  }

  // Each kept label on a knocked-out background so it reads over lines.
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.lineWidth = 3;
  ctx.strokeStyle = colors.paper;
  for (const l of placeLabels(queue)) {
    ctx.fillStyle = l.color;
    if (l.lines) {
      l.lines.forEach((line, i) => {
        const y = l.y + i * LINE + LINE / 2;
        ctx.font = line.font;
        ctx.strokeText(line.text, l.x, y);
        ctx.fillText(line.text, l.x, y);
        if (!line.bar) return;
        // The chart's bar: under a figure for at or above, over it for at or below, both for at.
        const w = ctx.measureText(line.text).width;
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = l.color;
        for (const side of line.bar === 'both' ? (['over', 'under'] as const) : [line.bar]) {
          const by = side === 'under' ? y + 6.5 : y - 6.5;
          ctx.beginPath();
          ctx.moveTo(l.x, by);
          ctx.lineTo(l.x + w, by);
          ctx.stroke();
        }
        ctx.lineWidth = 3;
        ctx.strokeStyle = colors.paper;
      });
      continue;
    }
    const y = l.y + l.height / 2;
    ctx.font = l.font;
    ctx.strokeText(l.text, l.x, y);
    ctx.fillText(l.text, l.x, y);
  }
}
