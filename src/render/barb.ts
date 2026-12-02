const SHAFT = 26;
const FEATHER = 11;
const STEP = 4.5;
const CALM_KT = 3;
const CALM_R = 3.5;

/**
 * Draws a station-model wind barb centred at a device-pixel point (identity transform, like drawOwnship).
 * The shaft runs from (x,y) toward the direction the wind blows FROM (dirDeg true, 0 = up/north, clockwise);
 * feathers sit at the far end, on the clockwise side of the shaft. Speed is rounded to the nearest 5 kt, then
 * decomposed greedily: pennant (filled triangle) = 50, full barb = 10, half barb = 5. Below CALM_KT a small
 * circle is drawn instead. A lone half barb is set one step in from the tip so it is not read as a stub.
 */
export function drawBarb(ctx: CanvasRenderingContext2D, x: number, y: number, dirDeg: number, speedKt: number, dpr: number, color: string): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.5 * dpr;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (!(speedKt >= CALM_KT)) {
    ctx.beginPath();
    ctx.arc(x, y, CALM_R * dpr, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    return;
  }
  const a = (dirDeg * Math.PI) / 180;
  const ux = Math.sin(a), uy = -Math.cos(a); // unit vector toward FROM
  const px = -uy, py = ux; // perpendicular, clockwise side
  const L = SHAFT * dpr, F = FEATHER * dpr, S = STEP * dpr;
  const at = (d: number): [number, number] => [x + ux * d, y + uy * d];
  const [ex, ey] = at(L);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(ex, ey);
  ctx.stroke();

  let rem = Math.round(speedKt / 5) * 5;
  const pennants = Math.floor(rem / 50); rem -= pennants * 50;
  const fulls = Math.floor(rem / 10); rem -= fulls * 10;
  const half = rem >= 5 ? 1 : 0;
  let d = L;
  for (let i = 0; i < pennants; i++) {
    const [bx, by] = at(d);
    const [cx, cy] = at(d - S);
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(bx + px * F, by + py * F);
    ctx.lineTo(cx, cy);
    ctx.closePath();
    ctx.fill();
    d -= S;
  }
  if (pennants > 0) d -= S * 0.3;
  const feather = (len: number) => {
    const [bx, by] = at(d);
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(bx + px * len + ux * len * 0.3, by + py * len + uy * len * 0.3);
    ctx.stroke();
    d -= S;
  };
  for (let i = 0; i < fulls; i++) feather(F);
  if (half) {
    if (pennants + fulls === 0) d -= S;
    feather(F / 2);
  }
  ctx.restore();
}
