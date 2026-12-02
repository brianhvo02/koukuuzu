import {describe, expect, it} from 'vitest';
import {COCKPIT_NM, cockpitFit, driftedOut, fitView, panBy, pinch, followView, recenterView, stretchView, zoomAt, toScreen, fromScreen, arcAngle, northAngle, type View} from './view.ts';

const bounds = {x: 100, y: 50, width: 200, height: 100};

describe('view math', () => {
  it('fitView centres the bounds', () => {
    const v = fitView(bounds, 800, 800, 2);
    expect(v.scale).toBe(4); // limited by width: 800 / 200
    expect(v.dpr).toBe(2);
    // left edge at 0, right at 800; vertically centred: 400 px tall in 800
    expect(bounds.x * v.scale + v.offsetX).toBeCloseTo(0);
    expect((bounds.x + bounds.width) * v.scale + v.offsetX).toBeCloseTo(800);
    expect(bounds.y * v.scale + v.offsetY).toBeCloseTo(200);
    expect((bounds.y + bounds.height) * v.scale + v.offsetY).toBeCloseTo(600);
  });

  it('fitView survives empty bounds', () => {
    const v = fitView({x: 0, y: 0, width: 0, height: 0}, 800, 600, 1);
    expect(Number.isFinite(v.scale) && v.scale > 0).toBe(true);
  });

  it('zoomAt keeps the point under the cursor fixed', () => {
    const v = fitView(bounds, 800, 800, 1);
    const px = 250;
    const py = 330;
    const before = {x: (px - v.offsetX) / v.scale, y: (py - v.offsetY) / v.scale};
    const z = zoomAt(v, 3, px, py);
    expect(z.scale).toBeCloseTo(v.scale * 3);
    expect(before.x * z.scale + z.offsetX).toBeCloseTo(px);
    expect(before.y * z.scale + z.offsetY).toBeCloseTo(py);
  });

  it('zoom is clamped', () => {
    const v = fitView(bounds, 800, 800, 1);
    expect(zoomAt(v, 1000, 0, 0).scale).toBeCloseTo(v.fitScale * 32);
    expect(zoomAt(v, 0.001, 0, 0).scale).toBeCloseTo(v.fitScale / 2);
    // The map, from the whole world to an airport, gives its own limits.
    expect(zoomAt(v, 1e-6, 0, 0, {min: 0.01, max: 900}).scale).toBe(0.01);
    expect(zoomAt(v, 1e9, 0, 0, {min: 0.01, max: 900}).scale).toBe(900);
  });

  it('panBy moves the offsets', () => {
    const v = fitView(bounds, 800, 800, 1);
    const p = panBy(v, 10, -5);
    expect(p.offsetX).toBe(v.offsetX + 10);
    expect(p.offsetY).toBe(v.offsetY - 5);
    expect(p.scale).toBe(v.scale);
  });

  it('stretchView maps the bounds onto the whole viewport with separate x and y scales', () => {
    const v = stretchView(bounds, 400, 400, 1);
    expect(v.scale).toBe(2);
    expect(v.scaleY).toBe(4);
    expect(bounds.x * v.scale + v.offsetX).toBeCloseTo(0);
    expect((bounds.y + bounds.height) * v.scaleY! + v.offsetY).toBeCloseTo(400);
  });

  it('pinch zooms about a fixed midpoint by the distance ratio', () => {
    const v = fitView(bounds, 800, 800, 1);
    const mid = {x: 400, y: 300};
    const before = {x: (mid.x - v.offsetX) / v.scale, y: (mid.y - v.offsetY) / v.scale};
    const z = pinch(v, {x: 350, y: 300}, {x: 450, y: 300}, {x: 250, y: 300}, {x: 550, y: 300});
    expect(z.scale).toBeCloseTo(v.scale * 3);
    expect(before.x * z.scale + z.offsetX).toBeCloseTo(mid.x);
    expect(before.y * z.scale + z.offsetY).toBeCloseTo(mid.y);
  });

  it('pinch with both fingers translated equally is a pure pan', () => {
    const v = fitView(bounds, 800, 800, 1);
    const z = pinch(v, {x: 100, y: 100}, {x: 200, y: 140}, {x: 130, y: 90}, {x: 230, y: 130});
    const p = panBy(v, 30, -10);
    expect(z.scale).toBeCloseTo(p.scale);
    expect(z.offsetX).toBeCloseTo(p.offsetX);
    expect(z.offsetY).toBeCloseTo(p.offsetY);
  });

  it('recenterView puts the point at the canvas centre, scale unchanged', () => {
    const v = fitView(bounds, 800, 800, 2);
    const pt = {x: 123, y: -45};
    const r = recenterView(v, 800, 600, pt);
    expect(r.scale).toBe(v.scale);
    expect(r.fitScale).toBe(v.fitScale);
    expect(r.dpr).toBe(v.dpr);
    // The point lands at the canvas centre (CSS px): screen = x*scale + offset.
    expect(pt.x * r.scale + r.offsetX).toBeCloseTo(400);
    expect(pt.y * r.scale + r.offsetY).toBeCloseTo(300);
  });

  it('cockpitFit gives ~nmAcross across the canvas width centred on the point', () => {
    const pt = {x: 10, y: 20};
    const v = cockpitFit(900, 600, 2, pt, 6);
    expect(v.dpr).toBe(2);
    // 6 chart units span the 900px width.
    expect(v.scale).toBeCloseTo(900 / 6);
    // The point is centred.
    expect(pt.x * v.scale + v.offsetX).toBeCloseTo(450);
    expect(pt.y * v.scale + v.offsetY).toBeCloseTo(300);
    // The left and right edges are nmAcross apart on the ground.
    const leftX = (0 - v.offsetX) / v.scale;
    const rightX = (900 - v.offsetX) / v.scale;
    expect(rightX - leftX).toBeCloseTo(6);
  });

  it('COCKPIT_NM is a tight cockpit zoom', () => {
    expect(COCKPIT_NM).toBe(6);
  });

  // Plate follow keeps the pilot's zoom: it only recentres, and only once zoomed in past the whole-page fit.
  it('followView leaves a whole-page fit alone (nothing to follow when the whole plate is in view)', () => {
    const v = fitView(bounds, 800, 800, 2);
    expect(followView(v, 800, 800, {x: 120, y: 60})).toBe(v);
  });

  it('followView centres the point at the current zoom, leaving scale and fitScale untouched', () => {
    const fit = fitView(bounds, 800, 800, 2);
    const zoomed = zoomAt(fit, 3, 400, 400);
    const pt = {x: 120, y: 60};
    const v = followView(zoomed, 800, 600, pt);
    expect(pt.x * v.scale + v.offsetX).toBeCloseTo(400);
    expect(pt.y * v.scale + v.offsetY).toBeCloseTo(300);
    expect(v.scale).toBe(zoomed.scale);
    expect(v.fitScale).toBe(fit.fitScale);
  });

  it('a followed view can still zoom all the way out (limits stay tied to the whole-page fit)', () => {
    const fit = fitView(bounds, 800, 800, 2);
    const followed = followView(zoomAt(fit, 8, 400, 400), 800, 800, {x: 120, y: 60});
    expect(zoomAt(followed, 1e-6, 400, 400).scale).toBeCloseTo(fit.fitScale * 0.5);
  });

  it('driftedOut is true only once the point passes the fraction of the radius', () => {
    // radius 100, fraction 0.4 → threshold 40 chart units from the centre.
    expect(driftedOut({x: 30, y: 0}, 100, 0.4)).toBe(false);
    expect(driftedOut({x: 0, y: 39}, 100, 0.4)).toBe(false);
    expect(driftedOut({x: 41, y: 0}, 100, 0.4)).toBe(true);
    expect(driftedOut({x: 30, y: 30}, 100, 0.4)).toBe(true); // hypot ≈ 42.4
  });

  it('pinch respects the zoom limits', () => {
    const v = fitView(bounds, 800, 800, 1);
    const a = {x: 399, y: 300};
    const b = {x: 401, y: 300};
    expect(pinch(v, a, b, {x: 0, y: 300}, {x: 800, y: 300}).scale).toBeCloseTo(v.fitScale * 32);
    expect(pinch(v, {x: 0, y: 300}, {x: 800, y: 300}, a, b, {min: 0.01, max: 900}).scale).toBeCloseTo(v.scale * 0.0025);
    expect(pinch(v, {x: 0, y: 300}, {x: 800, y: 300}, a, b, {min: v.scale * 0.5, max: 900}).scale).toBeCloseTo(v.scale * 0.5);
  });
});

describe('toScreen (bearing/pivot)', () => {
  const base: View = {scale: 2, offsetX: 10, offsetY: -5, dpr: 1, fitScale: 2};
  const pivot = {x: 100, y: 100};

  it('is the exact affine map at bearing 0 / undefined', () => {
    for (const v of [base, {...base, bearing: 0, pivot}]) {
      for (const [x, y] of [[0, 0], [3.7, -8.1], [-250, 41]]) {
        expect(toScreen(x, y, v)).toEqual({x: x * 2 + 10, y: y * 2 - 5});
      }
    }
  });

  it('rotates about the pivot: heading points up, north points left at 90 degrees', () => {
    const v: View = {scale: 1, offsetX: 0, offsetY: 0, dpr: 1, fitScale: 1, bearing: Math.PI / 2, pivot};
    const near = (p: {x: number; y: number}, x: number, y: number) => {
      expect(p.x).toBeCloseTo(x);
      expect(p.y).toBeCloseTo(y);
    };
    near(toScreen(100, 100, v), 100, 100); // pivot is fixed
    near(toScreen(150, 100, v), 100, 50); // 50 px east (heading 90 deg) -> straight up
    near(toScreen(100, 50, v), 50, 100); // 50 px north (screen up before rotation) -> left
  });

  it('arcAngle subtracts the bearing and northAngle is its negative', () => {
    const v: View = {...base, bearing: 0.5};
    expect(arcAngle(1.25, v)).toBeCloseTo(0.75);
    expect(northAngle(v)).toBeCloseTo(-0.5);
    expect(arcAngle(1.25, base)).toBe(1.25);
    expect(northAngle(base)).toBeCloseTo(0);
  });
});

describe('fromScreen', () => {
  it('undoes toScreen, north-up and under a bearing', () => {
    const base = {scale: 2, offsetX: 10, offsetY: -5, dpr: 1, fitScale: 1};
    for (const v of [base, {...base, bearing: Math.PI / 2, pivot: {x: 100, y: 100}}, {...base, bearing: 0.7, pivot: {x: 40, y: 220}}] as View[]) {
      for (const [x, y] of [[0, 0], [12.5, -40], [300, 7]]) {
        const s = toScreen(x!, y!, v);
        const back = fromScreen(s.x, s.y, v);
        expect(back.x).toBeCloseTo(x!, 9);
        expect(back.y).toBeCloseTo(y!, 9);
      }
    }
  });
});
