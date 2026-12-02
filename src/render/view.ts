// Zoom/pan math. Screen (CSS px) = chart units × scale + offset; the canvas backing
// store is that times dpr.

import type {Rect} from '../tcl/display-list.ts';

export interface View {
  /** CSS pixels per chart unit. */
  scale: number;
  /** Vertical scale when it differs from `scale`. Only used to imitate a printed page. */
  scaleY?: number;
  offsetX: number;
  offsetY: number;
  dpr: number;
  /** The scale that fits the whole picture; zoom is clamped to [fitScale / 2, fitScale × 32]. */
  fitScale: number;
  /** Map rotation in radians clockwise (the ownship's heading for track-up). Undefined or 0 is north-up. */
  bearing?: number;
  /** Screen-px rotation centre (the centred ownship); only used when `bearing` is nonzero. */
  pivot?: {x: number; y: number};
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 32;

export function fitView(bounds: Rect, viewportW: number, viewportH: number, dpr: number): View {
  const w = Math.max(bounds.width, 1);
  const h = Math.max(bounds.height, 1);
  const scale = Math.max(Math.min(viewportW / w, viewportH / h), 1e-6);
  return {
    scale,
    offsetX: (viewportW - w * scale) / 2 - bounds.x * scale,
    offsetY: (viewportH - h * scale) / 2 - bounds.y * scale,
    dpr,
    fitScale: scale,
  };
}

/**
 * Maps the bounds onto the whole viewport, stretching x and y separately, as a printer
 * does (GDI anisotropic mapping onto a fixed page).
 */
export function stretchView(bounds: Rect, viewportW: number, viewportH: number, dpr: number): View {
  const scale = viewportW / Math.max(bounds.width, 1);
  const scaleY = viewportH / Math.max(bounds.height, 1);
  return {scale, scaleY, offsetX: -bounds.x * scale, offsetY: -bounds.y * scaleY, dpr, fitScale: scale};
}

/** Zooms about a point; the scale stays within `limits` (by default half to 32 times the fitting scale). */
export function zoomAt(view: View, factor: number, px: number, py: number, limits = {min: view.fitScale * MIN_ZOOM, max: view.fitScale * MAX_ZOOM}): View {
  const scale = Math.min(Math.max(view.scale * factor, limits.min), limits.max);
  const cx = (px - view.offsetX) / view.scale;
  const cy = (py - view.offsetY) / view.scale;
  return {...view, scale, offsetX: px - cx * scale, offsetY: py - cy * scale};
}

export function panBy(view: View, dx: number, dy: number): View {
  return {...view, offsetX: view.offsetX + dx, offsetY: view.offsetY + dy};
}

interface Pt {
  x: number;
  y: number;
}

/** A default cockpit zoom: this many chart units across the canvas width, tighter than FIT_NM. */
export const COCKPIT_NM = 6;
/** The ownship is "drifting out" once it passes this fraction of the loaded radius from the loaded centre. */
const DRIFT_FRACTION = 0.4;

/** Shifts the view (scale unchanged) so a chart-unit point lands at the canvas centre (w/2, h/2). Screen = x·scale + offset. */
export function recenterView(view: View, w: number, h: number, pt: Pt): View {
  return {...view, offsetX: w / 2 - pt.x * view.scale, offsetY: h / 2 - pt.y * view.scale};
}

/** Zoomed in past the whole-page fit by more than this factor counts as "zoomed in" for plate follow. */
const FOLLOW_ZOOMED = 1.01;

/**
 * Plate follow: keeps the pilot's zoom and only recentres on the point. At (or below) the whole-page fit the
 * whole plate is already in view, so the view is returned untouched and the ownship just moves across it.
 */
export function followView(view: View, w: number, h: number, pt: Pt): View {
  return view.scale > view.fitScale * FOLLOW_ZOOMED ? recenterView(view, w, h, pt) : view;
}

/** A fixed zoom showing `nmAcross` chart units across the width, centred on a chart-unit point: the connect-flow default. */
export function cockpitFit(w: number, h: number, dpr: number, pt: Pt, nmAcross = COCKPIT_NM): View {
  const scale = w / Math.max(nmAcross, 1e-6);
  return {scale, offsetX: w / 2 - pt.x * scale, offsetY: h / 2 - pt.y * scale, dpr, fitScale: scale};
}

/** Whether a chart-unit point (the ownship projected from the loaded area centre) is beyond `fraction` of the loaded radius. */
export function driftedOut(pt: Pt, radiusNm: number, fraction = DRIFT_FRACTION): boolean {
  return Math.hypot(pt.x, pt.y) > fraction * radiusNm;
}

/**
 * Two-finger gesture: zooms by the ratio of the finger distances about the previous midpoint,
 * then pans so that point follows the midpoint to where the fingers are now.
 */
export function pinch(view: View, prevA: Pt, prevB: Pt, nextA: Pt, nextB: Pt, limits?: {min: number; max: number}): View {
  const before = Math.hypot(prevB.x - prevA.x, prevB.y - prevA.y);
  const after = Math.hypot(nextB.x - nextA.x, nextB.y - nextA.y);
  const factor = before > 0 && after > 0 ? after / before : 1;
  const midX = (prevA.x + prevB.x) / 2;
  const midY = (prevA.y + prevB.y) / 2;
  const zoomed = zoomAt(view, factor, midX, midY, limits);
  return panBy(zoomed, (nextA.x + nextB.x) / 2 - midX, (nextA.y + nextB.y) / 2 - midY);
}

/**
 * Chart units to screen CSS px. At bearing 0/undefined this is exactly `x·scale + offsetX`,
 * `y·scale + offsetY` (early return, no rotation math). Otherwise that point is rotated about
 * `view.pivot` by −bearing (screen y points down), so a vector along the heading ends up pointing up.
 * Returns `{x, y}`.
 */
export function toScreen(x: number, y: number, view: View): {x: number; y: number} {
  const px = x * view.scale + view.offsetX;
  const py = y * view.scale + view.offsetY;
  if (!view.bearing) return {x: px, y: py};
  const pivot = view.pivot ?? {x: 0, y: 0};
  const dx = px - pivot.x;
  const dy = py - pivot.y;
  const c = Math.cos(-view.bearing);
  const s = Math.sin(-view.bearing);
  return {x: pivot.x + dx * c - dy * s, y: pivot.y + dx * s + dy * c};
}

/** The inverse of toScreen: the frame point drawn at a screen position, under the view's rotation. */
export function fromScreen(px: number, py: number, view: View): {x: number; y: number} {
  let qx = px;
  let qy = py;
  if (view.bearing) {
    const pivot = view.pivot ?? {x: 0, y: 0};
    const dx = px - pivot.x;
    const dy = py - pivot.y;
    const c = Math.cos(view.bearing);
    const s = Math.sin(view.bearing);
    qx = pivot.x + dx * c - dy * s;
    qy = pivot.y + dx * s + dy * c;
  }
  return {x: (qx - view.offsetX) / view.scale, y: (qy - view.offsetY) / view.scale};
}

/** A canvas arc angle (radians) expressed under the view's rotation: `angle − bearing`. */
export function arcAngle(angle: number, view: View): number {
  return angle - (view.bearing ?? 0);
}

/** The screen angle (radians, canvas convention) of true north's up direction under the rotation: `−bearing`. */
export function northAngle(view: View): number {
  return -(view.bearing ?? 0);
}
