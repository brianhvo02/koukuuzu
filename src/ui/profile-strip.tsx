// The approach profile under the map: altitude constraints against distance to the runway, the glide path and the aircraft.

import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import type {Profile} from '../flightplan/profile.ts';

const KEY = 'koukuuzu.profile';

/** Whether the strip is open: remembered in this browser, open until it is closed. */
function loadProfileOpen(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'closed';
  } catch {
    return true;
  }
}

function saveProfileOpen(open: boolean): void {
  try {
    localStorage.setItem(KEY, open ? 'open' : 'closed');
  } catch {
    // Not remembered.
  }
}

const HEIGHT = 168;
const PAD = {left: 46, right: 30, top: 34, bottom: 24};
const LABEL_ROWS = 2;
/** Room left of the farthest fix for its figures, clear of the altitude scale. */
const LEAD = 48;
const feet = (n: number) => n.toLocaleString('en-US');
/** The width of a written figure or name, near enough to keep labels apart. */
const written = (text: string) => text.length * 6.4;

interface Props {
  profile: Profile;
  onHoverFix: (ident: string | undefined) => void;
  /** A fix to emphasise, shared with the map. */
  highlighted?: string;
  /** What is drawn: the approach's name, with its transition. */
  title?: string;
  /** The plan's approach is drawn in the flight line's colour, a picked one in the procedure colour. */
  role?: 'plan' | 'picked';
}

/** A round step for an axis, so that about `count` of them span `range`. */
function step(range: number, ladder: readonly number[], count: number): number {
  return ladder.find((s) => range / s <= count) ?? ladder.at(-1)!;
}

export function ProfileStrip({profile, onHoverFix, highlighted, title, role = 'picked'}: Props) {
  const [open, setOpen] = useState(loadProfileOpen);
  const sheet = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = sheet.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    watch.observe(el);
    return () => watch.disconnect();
  }, [open]);
  // A hover that ends because the strip went away must not leave the map's fix emphasised.
  useEffect(() => () => onHoverFix(undefined), [onHoverFix]);
  const toggle = () => {
    saveProfileOpen(!open);
    setOpen(!open);
  };
  const {fixes, gap} = profile;

  return (
    <section className={`profile-strip is-${role}`} aria-label="Approach profile">
      <div className="profile-head">
        <button type="button" className="profile-toggle" aria-expanded={open} onClick={toggle}>
          Profile
        </button>
        {title && <span className="profile-title">{title}</span>}
      </div>
      {open && (
        <div className="profile-sheet" ref={sheet}>
          {fixes.length > 0 && width > 0 && <Plot profile={profile} width={width} onHoverFix={onHoverFix} highlighted={highlighted} />}
          {fixes.length === 0 && !gap && <p className="profile-note">This approach has no distances to plot.</p>}
          {gap && (
            <p className="profile-note profile-gap" role="status">
              Part of this approach couldn't be placed
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function Plot({profile, width, onHoverFix, highlighted}: {profile: Profile; width: number; onHoverFix: Props['onHoverFix']; highlighted?: string}) {
  const {fixes, glidePath, ownship} = profile;
  const innerW = Math.max(1, width - PAD.left - PAD.right);
  const innerH = HEIGHT - PAD.top - PAD.bottom;

  const farNm = Math.max(...fixes.map((f) => f.nm), glidePath?.fromNm ?? 0, ownship?.nm ?? 0);
  const nmStep = step(farNm, [1, 2, 5, 10, 20], 6);
  const maxNm = Math.max(nmStep, Math.ceil(farNm / nmStep) * nmStep);
  const x = (nm: number) => PAD.left + innerW - (nm / maxNm) * Math.max(1, innerW - LEAD);

  const altitudes = [...fixes.flatMap((f) => (f.alt ? [f.alt.ft, ...(f.alt.lowerFt !== undefined ? [f.alt.lowerFt] : [])] : [])), ...(glidePath ? [glidePath.fromFt, glidePath.toFt] : []), ...(ownship ? [ownship.ft] : [])];
  const ground = glidePath?.toFt ?? 0;
  const low = Math.max(0, Math.floor(Math.min(ground, ...altitudes) / 1000) * 1000);
  const ftStep = step(Math.max(...altitudes, low + 1000) - low, [500, 1000, 2000, 5000], 5);
  const high = low + Math.max(ftStep * 2, Math.ceil((Math.max(...altitudes, low + 1) - low) / ftStep) * ftStep);
  const y = (ft: number) => PAD.top + innerH - ((Math.min(Math.max(ft, low), high) - low) / (high - low)) * innerH;
  const groundY = y(ground);

  const nmTicks: number[] = [];
  for (let n = 0; n <= maxNm; n += nmStep) nmTicks.push(n);
  const ftTicks: number[] = [];
  for (let f = low; f <= high; f += ftStep) ftTicks.push(f);

  // Fix names along the top, on the first row where they clear the one before.
  const names = new Map<string, number>();
  const ends: number[] = Array.from({length: LABEL_ROWS}, () => -Infinity);
  for (const f of [...fixes].sort((a, b) => b.nm - a.nm)) {
    const w = written(f.ident);
    const row = ends.findIndex((end) => end + 6 < x(f.nm) - w / 2);
    const at = row === -1 ? 0 : row;
    names.set(f.ident, at);
    ends[at] = x(f.nm) + w / 2;
  }

  return (
    <svg className="profile-plot" width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-label="Altitude constraints along the approach, by distance to the runway">
      {ftTicks.map((f) => (
        <g key={f}>
          <line className="profile-grid" x1={PAD.left} x2={PAD.left + innerW} y1={y(f)} y2={y(f)} />
          <text className="profile-tick" x={PAD.left - 6} y={y(f)} textAnchor="end" dominantBaseline="central">
            {feet(f)}
          </text>
        </g>
      ))}
      {nmTicks.map((n) => (
        <text key={n} className="profile-tick" x={x(n)} y={HEIGHT - PAD.bottom + 14} textAnchor="middle">
          {n === 0 ? '0 NM' : n}
        </text>
      ))}
      <rect className="profile-ground" x={PAD.left} y={groundY} width={innerW} height={Math.max(0, PAD.top + innerH - groundY)} />
      <line className="profile-threshold" x1={x(0)} x2={x(0)} y1={groundY - 6} y2={groundY} />

      {glidePath && (
        <g data-testid="profile-glide">
          <line className="profile-glide" x1={x(glidePath.fromNm)} y1={y(glidePath.fromFt)} x2={x(0)} y2={y(glidePath.toFt)} />
          <text className="profile-glide-label" x={(x(glidePath.fromNm) + x(0)) / 2} y={(y(glidePath.fromFt) + y(glidePath.toFt)) / 2 - 7} textAnchor="middle">
            {glidePath.angleDeg.toFixed(2)}°
          </text>
        </g>
      )}

      {fixes.map((f) => {
        const hot = f.ident === highlighted;
        const fx = x(f.nm);
        const row = names.get(f.ident) ?? 0;
        return (
          <g key={f.ident} className={`profile-fix${hot ? ' is-hot' : ''}`} data-testid={`profile-fix-${f.ident}`} data-hot={hot ? 'true' : undefined} onPointerEnter={() => onHoverFix(f.ident)} onPointerLeave={() => onHoverFix(undefined)}>
            <line className="profile-rule" x1={fx} x2={fx} y1={PAD.top - 8} y2={groundY} />
            <text className="profile-name" x={fx} y={PAD.top - 20 + row * 12} textAnchor="middle">
              {f.ident}
            </text>
            {f.alt && <Constraint alt={f.alt} x={fx} y={y} />}
            <rect className="profile-hit" x={fx - 12} y={PAD.top - 28} width={24} height={groundY - PAD.top + 28} />
          </g>
        );
      })}

      {ownship && (
        <g data-testid="profile-ownship">
          <circle className="profile-ownship" cx={x(ownship.nm)} cy={y(ownship.ft)} r={5.5} />
          <text className="profile-ownship-label" x={x(ownship.nm) + (x(ownship.nm) > PAD.left + innerW - 60 ? -10 : 10)} y={y(ownship.ft) - 8} textAnchor={x(ownship.nm) > PAD.left + innerW - 60 ? 'end' : 'start'}>
            {feet(Math.round(ownship.ft))} ft
          </text>
        </g>
      )}
    </svg>
  );
}

/** A fix's constraint as the chart writes it: the figure with a bar under it (at or above), over it (at or below), both (at); between is two figures, the upper barred over and the lower under. */
function Constraint({alt, x, y}: {alt: NonNullable<Profile['fixes'][number]['alt']>; x: number; y: (ft: number) => number}) {
  const figure = (ft: number, bar: 'over' | 'under' | 'both') => {
    const text = feet(ft);
    const w = written(text);
    const at = y(ft);
    // Written to the left of the fix's rule, on the side the aircraft comes from.
    const right = x - 7;
    return (
      <g key={`${ft}${bar}`}>
        <rect className="profile-marker" x={x - 2.5} y={at - 2.5} width={5} height={5} />
        <text className="profile-figure" x={right} y={at} textAnchor="end" dominantBaseline="central">
          {text}
        </text>
        {(bar === 'over' || bar === 'both') && <line className="profile-bar" x1={right - w} x2={right} y1={at - 7} y2={at - 7} />}
        {(bar === 'under' || bar === 'both') && <line className="profile-bar" x1={right - w} x2={right} y1={at + 7} y2={at + 7} />}
      </g>
    );
  };
  if (alt.kind === 'between') return <>{[figure(alt.ft, 'over'), ...(alt.lowerFt !== undefined ? [figure(alt.lowerFt, 'under')] : [])]}</>;
  return figure(alt.ft, alt.kind === 'at-or-above' ? 'under' : alt.kind === 'at-or-below' ? 'over' : 'both');
}
