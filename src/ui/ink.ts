// Drawing on charts: freehand strokes kept with each chart, in the chart's own units so they stay
// where they were drawn at any zoom. Remembered in this browser.

export type InkTool = 'pen' | 'highlighter' | 'eraser';
export type InkColor = 'ink' | 'red' | 'blue' | 'green' | 'yellow';

export interface Stroke {
  tool: 'pen' | 'highlighter';
  color: InkColor;
  /** Line width in chart units (chosen as a screen width at the zoom it was drawn at). */
  width: number;
  /** x0, y0, x1, y1, … in chart units. */
  points: number[];
}

/** The pen colours offered, and the highlighter's. */
export const PEN_COLORS: readonly InkColor[] = ['ink', 'red', 'blue', 'green'];
export const HIGHLIGHT_COLOR: InkColor = 'yellow';
/** Line widths on screen (CSS px) when drawn. */
export const PEN_PX = 2.5;
export const HIGHLIGHT_PX = 14;
/** How near (CSS px) the eraser must pass to a stroke to take it. */
export const ERASE_PX = 10;

const KEY = 'koukuuzu.ink';
/** The most strokes kept for one chart, and points for one stroke: bounds what the browser has to store. */
const MAX_STROKES = 400;
const MAX_POINTS = 4000;

const round = (n: number) => Math.round(n * 10) / 10;

/** Adds a point to a stroke being drawn, unless it is within `minGap` (chart units) of the last one. Returns whether it was added. */
export function extendStroke(stroke: Stroke, x: number, y: number, minGap: number): boolean {
  const n = stroke.points.length;
  if (n >= MAX_POINTS * 2) return false;
  if (n >= 2 && Math.hypot(x - stroke.points[n - 2]!, y - stroke.points[n - 1]!) < minGap) return false;
  stroke.points.push(round(x), round(y));
  return true;
}

/** The distance from a point to a segment. */
function segmentDistance(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const [dx, dy] = [x2 - x1, y2 - y1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/** Whether a stroke passes within `radius` of a point (its own width counted). */
export function strokeNear(stroke: Stroke, x: number, y: number, radius: number): boolean {
  const p = stroke.points;
  const reach = radius + stroke.width / 2;
  if (p.length === 2) return Math.hypot(x - p[0]!, y - p[1]!) <= reach;
  for (let i = 0; i + 3 < p.length; i += 2) if (segmentDistance(x, y, p[i]!, p[i + 1]!, p[i + 2]!, p[i + 3]!) <= reach) return true;
  return false;
}

/** The strokes left after the eraser passes a point: any it touches go whole. Returns the same array when none do. */
export function eraseAt(strokes: readonly Stroke[], x: number, y: number, radius: number): readonly Stroke[] {
  const kept = strokes.filter((s) => !strokeNear(s, x, y, radius));
  return kept.length === strokes.length ? strokes : kept;
}

const isStroke = (v: unknown): v is Stroke => {
  if (!v || typeof v !== 'object') return false;
  const s = v as Record<string, unknown>;
  return (
    (s['tool'] === 'pen' || s['tool'] === 'highlighter') &&
    ['ink', 'red', 'blue', 'green', 'yellow'].includes(s['color'] as string) &&
    typeof s['width'] === 'number' &&
    s['width'] > 0 &&
    Array.isArray(s['points']) &&
    s['points'].length >= 2 &&
    s['points'].length % 2 === 0 &&
    s['points'].every((n) => typeof n === 'number' && Number.isFinite(n))
  );
};

/** Everything stored, by chart; anything malformed is dropped. Never throws. */
export function parseInk(raw: string | null | undefined): Record<string, Stroke[]> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, Stroke[]> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const strokes = Array.isArray(value) ? value.filter(isStroke) : [];
      if (strokes.length) out[key] = strokes;
    }
    return out;
  } catch {
    return {};
  }
}

export function loadInk(chartKey: string): Stroke[] {
  try {
    return parseInk(localStorage.getItem(KEY))[chartKey] ?? [];
  } catch {
    return [];
  }
}

/** Stores one chart's strokes (the newest MAX_STROKES of them); none removes its entry. Returns false when the browser's store is full. */
export function saveInk(chartKey: string, strokes: readonly Stroke[]): boolean {
  try {
    const all = parseInk(localStorage.getItem(KEY));
    if (strokes.length) all[chartKey] = strokes.slice(-MAX_STROKES);
    else delete all[chartKey];
    if (Object.keys(all).length) localStorage.setItem(KEY, JSON.stringify(all));
    else localStorage.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}
