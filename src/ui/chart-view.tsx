import {useCallback, useEffect, useRef, useState, type ReactNode} from 'react';
import {measureBounds} from '../render/bounds.ts';
import {drawOwnship, drawTrail} from '../render/ownship.ts';
import {renderDisplayList, type RenderOptions} from '../render/canvas.ts';
import {drawInk} from '../render/ink.ts';
import {fitView, followView, panBy, pinch, zoomAt, type View} from '../render/view.ts';
import type {DisplayList, Rect} from '../tcl/display-list.ts';
import {latLonToChart, onPlate} from '../tcl/georef.ts';
import {ERASE_PX, eraseAt, extendStroke, HIGHLIGHT_COLOR, HIGHLIGHT_PX, loadInk, PEN_COLORS, PEN_PX, saveInk, type InkColor, type InkTool, type Stroke} from './ink.ts';

interface Props {
  list: DisplayList | null;
  /** Shown instead of the chart, e.g. a parse error or an unavailable chart. */
  error?: string;
  /** The chart being opened, while the worker reads it. */
  opening?: string;
  options: RenderOptions;
  /** Windows cell height of a font in ems, for sizing the page as Windows does. */
  cellHeight: (font: number) => number | undefined;
  /** The Charts/Map switch, at the left of the bar above the chart. */
  switcher?: ReactNode;
  /** The live aircraft, drawn on a georeferenced plate when it lies on the plate. */
  ownship?: {lat: number; lon: number; headingDeg: number} | null;
  /** Recent ownship track (oldest to newest), drawn as a fading trail on a georeferenced plate. */
  trail?: {lat: number; lon: number}[] | null;
  /** When true, the plate recentres on the ownship as it moves, at whatever zoom the pilot has (its own state, separate from the map's). */
  follow?: boolean;
  /** Called from any manual view gesture (pan/zoom/pinch/fit) so a deliberate move turns follow off. */
  onBreakFollow?: () => void;
  /** Re-enable follow: recentre on the ownship at the current zoom (the Follow/recenter control). */
  onRecenter?: () => void;
  /** What the open chart's drawing is kept under; without it there is nothing to draw on. */
  inkKey?: string;
}

const PRINT_DPI = 300;
/** Fallback for the table colour around the chart; the stylesheet's --table wins. */
const TABLE = '#d8dfe5';
const PRINT_PAGE_IN = {width: 7.5, height: 10}; // letter with margins, portrait

/** Asks the print dialog for paper the chart's way round: landscape when it is wider than tall. */
function setPrintOrientation(landscape: boolean): void {
  let style = document.getElementById('print-orientation');
  if (!style) {
    style = document.createElement('style');
    style.id = 'print-orientation';
    document.head.append(style);
  }
  style.textContent = `@page { size: ${landscape ? 'landscape' : 'portrait'}; }`;
}

export function ChartView({list, error, opening, options, cellHeight, switcher, ownship, trail, follow = false, onBreakFollow, onRecenter, inkKey}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<View | null>(null);
  const frame = useRef(0);
  const printing = useRef(false);
  // The page box and the colour around it, cached at fit time: measuring text every frame is slow.
  const pageRef = useRef<RenderOptions['page']>(undefined);

  // Drawing on the chart. The strokes live in refs (the canvas reads them each frame); `inkCount` mirrors
  // how many there are, for the Undo and Clear controls.
  const [drawing, setDrawing] = useState(false);
  const [tool, setTool] = useState<InkTool>('pen');
  const [penColor, setPenColor] = useState<InkColor>('red');
  const inkRef = useRef<readonly Stroke[]>([]);
  const liveStroke = useRef<Stroke | null>(null);
  const [inkCount, setInkCount] = useState(0);
  const [inkFull, setInkFull] = useState(false);
  const drawingRef = useRef(false);
  const toolRef = useRef(tool);
  const penColorRef = useRef(penColor);
  useEffect(() => {
    drawingRef.current = drawing;
    toolRef.current = tool;
    penColorRef.current = penColor;
  });

  const draw = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx || !list || !viewRef.current || printing.current) return;
      const start = performance.now();
      const view = viewRef.current;
      // The table colour is read at draw time, so it follows the theme without a refit.
      const page = pageRef.current && {rect: pageRef.current.rect, surround: getComputedStyle(canvas).getPropertyValue('--table').trim() || TABLE};
      renderDisplayList(ctx, list, view, {...options, page: page ?? undefined});
      // The viewer's own drawing, over the chart and under the aircraft. Not printed: print renders the chart alone.
      const ink = liveStroke.current ? [...inkRef.current, liveStroke.current] : inkRef.current;
      if (ink.length) {
        const css = getComputedStyle(canvas);
        drawInk(ctx, ink, view, (color) => css.getPropertyValue(`--pen-${color}`).trim() || '#d1242f');
      }
      if (trail && trail.length >= 2 && list.georef) {
        const georef = list.georef;
        const pts: {x: number; y: number}[] = [];
        for (const p of trail) {
          const c = latLonToChart(georef, p.lat, p.lon);
          if (!onPlate(georef, c.x, c.y)) continue;
          pts.push({x: (c.x * view.scale + view.offsetX) * view.dpr, y: (c.y * view.scale + view.offsetY) * view.dpr});
        }
        if (pts.length >= 2) {
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          drawTrail(ctx, pts, view.dpr);
          ctx.restore();
        }
      }
      if (ownship && list.georef) {
        const c = latLonToChart(list.georef, ownship.lat, ownship.lon);
        if (onPlate(list.georef, c.x, c.y)) {
          // renderDisplayList leaves a dpr scale on the context; drawOwnship takes device pixels, so reset it like the map does.
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          drawOwnship(ctx, (c.x * view.scale + view.offsetX) * view.dpr, (c.y * view.scale + view.offsetY) * view.dpr, ownship.headingDeg, view.dpr);
          ctx.restore();
        }
      }
      // Timed so a smoothness check (e2e/browsers.spec.ts) can read it; costs nothing otherwise.
      performance.measure('chart-draw', {start});
    });
  }, [list, options, ownship, trail]);

  // A chart's drawing comes with it: loaded when the chart changes, stored after every change.
  useEffect(() => {
    inkRef.current = inkKey ? loadInk(inkKey) : [];
    liveStroke.current = null;
    setInkCount(inkRef.current.length);
    setInkFull(false);
    draw();
    // Only a change of chart reloads; `draw` changing must not throw away an unsaved stroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inkKey]);
  const setInk = useCallback(
    (next: readonly Stroke[]) => {
      if (next === inkRef.current) return;
      inkRef.current = next;
      setInkCount(next.length);
      if (inkKey) setInkFull(!saveInk(inkKey, next));
      draw();
    },
    [inkKey, draw],
  );
  // A pointer's position in chart units.
  const chartPoint = (e: {clientX: number; clientY: number; currentTarget: HTMLCanvasElement}) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const view = viewRef.current!;
    return {x: (e.clientX - rect.left - view.offsetX) / view.scale, y: (e.clientY - rect.top - view.offsetY) / view.scale};
  };

  // The page is the content's box including text, which needs the fonts to measure.
  const pageBounds = useCallback((): Rect | null => {
    const ctx = canvasRef.current?.getContext('2d');
    return list && ctx ? measureBounds(ctx, list, options.fontFamily, cellHeight) : null;
  }, [list, options.fontFamily, cellHeight]);

  const fit = useCallback(() => {
    const canvas = canvasRef.current;
    const bounds = pageBounds();
    if (!canvas || !bounds) return;
    const dpr = window.devicePixelRatio || 1;
    viewRef.current = fitView(bounds, canvas.clientWidth, canvas.clientHeight, dpr);
    const surround = getComputedStyle(canvas).getPropertyValue('--table').trim() || TABLE;
    pageRef.current = {rect: bounds, surround};
  }, [pageBounds]);

  // The resize effect draws through a ref, so a change of options (such as showing hidden
  // text) redraws without refitting: only a new chart, its fonts or a new size refit.
  const drawRef = useRef(draw);

  // Plate-follow, read through refs so the effects it gates don't re-run when follow flips.
  const followRef = useRef(follow);
  const onBreakFollowRef = useRef(onBreakFollow);
  useEffect(() => {
    onBreakFollowRef.current = onBreakFollow;
  }, [onBreakFollow]);
  // Turns follow off only when it was on, so a gesture is inert when not following and never churns state.
  const breakFollow = useCallback(() => {
    if (followRef.current) onBreakFollowRef.current?.();
  }, []);
  const ownshipRef = useRef(ownship);
  useEffect(() => {
    ownshipRef.current = ownship;
  }, [ownship]);
  // Follow keeps the pilot's zoom: recentres the current view on the ownship when it is on the plate and the
  // view is zoomed in past the whole-page fit (followView); false when there is nothing to follow.
  const applyFollowView = useCallback((): boolean => {
    const canvas = canvasRef.current;
    const georef = list?.georef;
    const os = ownshipRef.current;
    const view = viewRef.current;
    if (!canvas || !georef || !os || !view) return false;
    const here = latLonToChart(georef, os.lat, os.lon);
    if (!onPlate(georef, here.x, here.y)) return false;
    viewRef.current = followView(view, canvas.clientWidth, canvas.clientHeight, here);
    return true;
  }, [list]);
  // The chart the current view was fitted for: a resize of the same chart while following keeps the zoom.
  const fittedFor = useRef<typeof list>(null);
  const applyFollowRef = useRef(applyFollowView);
  useEffect(() => {
    applyFollowRef.current = applyFollowView;
  }, [applyFollowView]);

  // Size the backing store to the element; refit when the chart or the size changes. While following the
  // same chart, the zoom is kept and the view recentred on the ownship, so a resize/dpr/sidebar toggle
  // preserves the follow view instead of snapping to the whole chart. A new chart always starts at the fit.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const resize = () => {
      // Print layout resizes the element; resizing the backing store would wipe the print
      // render. afterprint sizes it back and redraws.
      if (printing.current) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr));
      // fit() always sets the page box/surround (and the zoom limits); following then restores the zoom over it.
      const kept = followRef.current && fittedFor.current === list ? viewRef.current : null;
      fit();
      fittedFor.current = list;
      if (kept && viewRef.current) viewRef.current = {...viewRef.current, scale: kept.scale, offsetX: kept.offsetX, offsetY: kept.offsetY};
      if (followRef.current) applyFollowRef.current();
      drawRef.current();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();
    return () => observer.disconnect();
  }, [fit, list]);

  // Follow turning on (or resume via the control): recentre on the ownship at the current zoom. A
  // static ownship won't re-trigger the per-sample effect, so apply here too.
  const prevFollow = useRef(follow);
  useEffect(() => {
    const turnedOn = follow && !prevFollow.current;
    prevFollow.current = follow;
    followRef.current = follow;
    if (turnedOn && applyFollowRef.current()) drawRef.current();
  }, [follow]);

  // Each ownship sample while following recentres at the current zoom (cheap, scale unchanged).
  // Suppressed while the ownship is off the plan rect; resumes when it re-enters.
  useEffect(() => {
    if (!followRef.current || !ownship || !list?.georef) return;
    if (applyFollowRef.current()) drawRef.current();
  }, [ownship, list]);

  useEffect(() => {
    drawRef.current = draw;
    draw();
  }, [draw]);

  // Wheel and pinch (Chrome reports pinch as ctrl+wheel) zoom about the cursor.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      if (!viewRef.current) return;
      e.preventDefault();
      // Zooming keeps follow: the zoom is the pilot's, and follow recentres on the ownship at it.
      const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002));
      viewRef.current = zoomAt(viewRef.current, factor, e.offsetX, e.offsetY);
      if (followRef.current) applyFollowRef.current();
      draw();
    };
    canvas.addEventListener('wheel', onWheel, {passive: false});
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [draw]);

  // Print: re-render at 300 dpi fitted to the page, restore afterwards.
  useEffect(() => {
    const before = () => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      const bounds = pageBounds();
      if (!canvas || !ctx || !list || !bounds) return;
      printing.current = true;
      const landscape = bounds.width > bounds.height;
      setPrintOrientation(landscape);
      const pageW = (landscape ? PRINT_PAGE_IN.height : PRINT_PAGE_IN.width) * PRINT_DPI;
      const pageH = (landscape ? PRINT_PAGE_IN.width : PRINT_PAGE_IN.height) * PRINT_DPI;
      const v = fitView(bounds, pageW, pageH, 1);
      const w = Math.ceil(Math.max(bounds.width, 1) * v.scale);
      const h = Math.ceil(Math.max(bounds.height, 1) * v.scale);
      canvas.width = w;
      canvas.height = h;
      // Paper is always black on white, whatever the screen's theme.
      renderDisplayList(ctx, list, fitView(bounds, w, h, 1), {...options, night: false});
    };
    const after = () => {
      printing.current = false;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr));
      draw();
    };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, [list, options, draw, pageBounds]);

  // One pointer pans; two pinch. Positions are kept per pointer id.
  const pointers = useRef(new Map<number, {x: number; y: number}>());
  const zoomButton = (factor: number) => {
    const canvas = canvasRef.current;
    if (!canvas || !viewRef.current) return;
    viewRef.current = zoomAt(viewRef.current, factor, canvas.clientWidth / 2, canvas.clientHeight / 2);
    if (followRef.current) applyFollowRef.current();
    draw();
  };

  return (
    <main className="chart-view">
      <div className="view-bar">
        {switcher}
        {list && !error && ownship && list.georef && onRecenter && (
          <button type="button" className="map-follow-button" aria-pressed={follow} onClick={onRecenter}>
            {follow ? 'Following' : 'Follow'}
          </button>
        )}
        {list && !error && inkKey && (
          <div className="bar-group ink-tools">
            <button type="button" className="ink-toggle" aria-pressed={drawing} title="Draw on this chart. Your drawing is kept with the chart, in this browser." onClick={() => setDrawing((d) => !d)}>
              Draw
            </button>
            {drawing && (
              <>
                <div className="ink-switch" role="group" aria-label="Drawing tool">
                  {(['pen', 'highlighter', 'eraser'] as const).map((t) => (
                    <button key={t} type="button" aria-pressed={tool === t} onClick={() => setTool(t)}>
                      {t === 'pen' ? 'Pen' : t === 'highlighter' ? 'Highlighter' : 'Eraser'}
                    </button>
                  ))}
                </div>
                {tool === 'pen' && (
                  <div className="ink-colors" role="group" aria-label="Pen colour">
                    {PEN_COLORS.map((c) => (
                      <button key={c} type="button" className={`ink-swatch pen-${c}`} aria-pressed={penColor === c} aria-label={c === 'ink' ? 'Black' : c.charAt(0).toUpperCase() + c.slice(1)} onClick={() => setPenColor(c)} />
                    ))}
                  </div>
                )}
                <button type="button" disabled={inkCount === 0} onClick={() => setInk(inkRef.current.slice(0, -1))}>
                  Undo
                </button>
                <button type="button" disabled={inkCount === 0} onClick={() => setInk([])}>
                  Clear drawing
                </button>
                {inkFull && <span className="caution">The browser's storage is full, so this drawing won't be remembered.</span>}
              </>
            )}
          </div>
        )}
        {list && !error && (
          <ZoomControls
            onZoom={zoomButton}
            onFit={() => {
              breakFollow();
              fit();
              draw();
            }}
          />
        )}
      </div>
      {error && (
        <div role="alert" className="error-panel">
          {error}
        </div>
      )}
      {!list && !error && <p className="placeholder">{opening ? `Opening ${opening}…` : 'Search for an airport and pick a chart.'}</p>}
      <canvas
        ref={canvasRef}
        data-testid="chart-canvas"
        className={`chart-canvas${drawing && inkKey ? ' drawing' : ''}`}
        hidden={!list || Boolean(error)}
        onPointerDown={(e) => {
          pointers.current.set(e.pointerId, {x: e.clientX, y: e.clientY});
          e.currentTarget.setPointerCapture(e.pointerId);
          if (!drawingRef.current || !viewRef.current || !inkKey) return;
          // A second finger turns the gesture into a pinch: the stroke begun by the first is dropped.
          if (pointers.current.size > 1) {
            liveStroke.current = null;
            draw();
            return;
          }
          const {x, y} = chartPoint(e);
          const scale = viewRef.current.scale;
          if (toolRef.current === 'eraser') {
            setInk(eraseAt(inkRef.current, x, y, ERASE_PX / scale));
            return;
          }
          const highlighter = toolRef.current === 'highlighter';
          liveStroke.current = {tool: highlighter ? 'highlighter' : 'pen', color: highlighter ? HIGHLIGHT_COLOR : penColorRef.current, width: (highlighter ? HIGHLIGHT_PX : PEN_PX) / scale, points: []};
          extendStroke(liveStroke.current, x, y, 0);
          draw();
        }}
        onPointerMove={(e) => {
          const prev = pointers.current.get(e.pointerId);
          if (!prev || !viewRef.current) return;
          const next = {x: e.clientX, y: e.clientY};
          // Drawing: one pointer draws or erases instead of panning (two still pinch).
          if (drawingRef.current && inkKey && pointers.current.size === 1) {
            const {x, y} = chartPoint(e);
            const scale = viewRef.current.scale;
            if (toolRef.current === 'eraser') setInk(eraseAt(inkRef.current, x, y, ERASE_PX / scale));
            else if (liveStroke.current && extendStroke(liveStroke.current, x, y, 1.5 / scale)) draw();
            pointers.current.set(e.pointerId, next);
            return;
          }
          if (pointers.current.size === 1) {
            const dx = next.x - prev.x;
            const dy = next.y - prev.y;
            if (dx !== 0 || dy !== 0) breakFollow();
            viewRef.current = panBy(viewRef.current, dx, dy);
          } else if (pointers.current.size === 2) {
            const other = [...pointers.current.entries()].find(([id]) => id !== e.pointerId)?.[1];
            if (!other) return;
            viewRef.current = pinch(viewRef.current, prev, other, next, other);
            if (followRef.current) applyFollowRef.current();
          }
          pointers.current.set(e.pointerId, next);
          draw();
        }}
        onPointerUp={(e) => {
          pointers.current.delete(e.pointerId);
          const stroke = liveStroke.current;
          if (!stroke) return;
          liveStroke.current = null;
          setInk([...inkRef.current, stroke]);
        }}
        onPointerCancel={(e) => {
          pointers.current.delete(e.pointerId);
          liveStroke.current = null;
          draw();
        }}
        onLostPointerCapture={(e) => {
          pointers.current.delete(e.pointerId);
        }}
      />
    </main>
  );
}

/** Zoom in, out and back to the whole picture: one joined group. */
export function ZoomControls({onZoom, onFit}: {onZoom: (factor: number) => void; onFit: () => void}) {
  return (
    <div className="zoom-controls">
      <button type="button" aria-label="Zoom in" onClick={() => onZoom(1.5)}>
        +
      </button>
      <button type="button" aria-label="Zoom out" onClick={() => onZoom(1 / 1.5)}>
        −
      </button>
      <button type="button" onClick={onFit}>
        Fit
      </button>
    </div>
  );
}
