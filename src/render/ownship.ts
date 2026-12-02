/** Half the ownship symbol's length, in CSS px: it keeps this size however far the map is zoomed. */
const HALF = 14;
const FILL = '#0a84ff';
const OUTLINE = '#ffffff';

/** Draws the aircraft as a chevron at a device-pixel point, nose along headingDeg (0 = up/north, clockwise). */
export function drawOwnship(ctx: CanvasRenderingContext2D, screenX: number, screenY: number, headingDeg: number, dpr: number): void {
  const h = HALF * dpr;
  ctx.save();
  ctx.translate(screenX, screenY);
  ctx.rotate((headingDeg * Math.PI) / 180);
  ctx.beginPath();
  ctx.moveTo(0, -h);
  ctx.lineTo(h * 0.7, h);
  ctx.lineTo(0, h * 0.5);
  ctx.lineTo(-h * 0.7, h);
  ctx.closePath();
  ctx.fillStyle = FILL;
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 1.5 * dpr;
  ctx.lineJoin = 'round';
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

const TRAIL_ALPHA_MIN = 0.08;
const TRAIL_ALPHA_MAX = 0.6;

/**
 * Strokes the recent track as a polyline through device-pixel points (oldest first), fading from faint at
 * the tail to stronger at the head in the ownship blue. Draws under the identity transform, like drawOwnship;
 * fewer than two points draws nothing.
 */
export function drawTrail(ctx: CanvasRenderingContext2D, pts: {x: number; y: number}[], dpr: number): void {
  const n = pts.length - 1;
  if (n < 1) return;
  ctx.save();
  ctx.strokeStyle = FILL;
  ctx.lineWidth = 3 * dpr;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 0; i < n; i++) {
    ctx.globalAlpha = TRAIL_ALPHA_MIN + (TRAIL_ALPHA_MAX - TRAIL_ALPHA_MIN) * ((i + 1) / n);
    ctx.beginPath();
    ctx.moveTo(pts[i].x, pts[i].y);
    ctx.lineTo(pts[i + 1].x, pts[i + 1].y);
    ctx.stroke();
  }
  ctx.restore();
}

/** The north-indicator radius, in CSS px: a small fixed-size compass glyph. */
const NORTH_R = 12;
const NORTH_FILL = '#ff3b30';

/**
 * Draws a small north arrow (a red triangle under an upright "N") centred at a device-pixel point,
 * its arrow rotated to `angleRad` (canvas convention, 0 = up) so it points to true north under a
 * track-up rotation. The "N" stays upright and sits at the arrow's head. Fixed screen size.
 */
export function drawNorthIndicator(ctx: CanvasRenderingContext2D, cx: number, cy: number, angleRad: number, dpr: number, colors: {paper: string; rule: string; ink: string} = {paper: 'rgba(255, 255, 255, 0.92)', rule: '#c3ccd4', ink: '#16202a'}): void {
  const r = NORTH_R * dpr;
  ctx.save();
  ctx.translate(cx, cy);
  // A paper disc behind the glyph (the same paper as the map's other readouts) keeps it legible over any
  // background, and is wide enough to hold the "N" wherever the arrow points.
  ctx.beginPath();
  ctx.arc(0, 0, r + 10 * dpr, 0, 2 * Math.PI);
  ctx.fillStyle = colors.paper;
  ctx.fill();
  ctx.strokeStyle = colors.rule;
  ctx.lineWidth = dpr;
  ctx.stroke();
  // The arrow, rotated so straight-up points to true north.
  ctx.save();
  ctx.rotate(angleRad);
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.lineTo(r * 0.5, r * 0.45);
  ctx.lineTo(0, r * 0.15);
  ctx.lineTo(-r * 0.5, r * 0.45);
  ctx.closePath();
  ctx.fillStyle = NORTH_FILL;
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 1.2 * dpr;
  ctx.lineJoin = 'round';
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  // An upright "N" at the arrow's head (the head is at angle `angleRad` from up).
  const hx = Math.sin(angleRad) * (r + 3 * dpr);
  const hy = -Math.cos(angleRad) * (r + 3 * dpr);
  ctx.fillStyle = colors.ink;
  ctx.font = `600 ${10 * dpr}px 'Avenir Next', Avenir, 'Segoe UI', system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('N', hx, hy);
  ctx.restore();
}
