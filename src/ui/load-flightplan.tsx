import {Fragment, useEffect, useMemo, useRef} from 'react';
import type {ChartRecord} from '../catalog/catalog.ts';
import {parseFms, type ParsedPlan} from '../flightplan/fms.ts';
import {formatDistanceNm} from '../flightplan/next-waypoint.ts';
import {routeRows} from '../flightplan/route.ts';
import {RecommendedStar} from './recommended-star.tsx';
import {sourceText} from './source-text.ts';

interface Props {
  /** The loaded plan, or null when none is loaded. */
  plan: ParsedPlan | null;
  /** What is wrong with the plan's approach (not in the X-Plane data), shown beside the procedures. */
  approachNote?: string;
  /** A parse error to show, or undefined when there's none. */
  error?: string;
  /** A plan parsed from a picked file. */
  onLoad: (plan: ParsedPlan) => void;
  /** A file that didn't parse: a short message to show, map left as it was. */
  onError: (message: string) => void;
  /** A route airport tapped: load its charts. */
  onPickAirport: (icao: string) => void;
  /** The destination's approach charts, the recommended ones first. */
  destApproaches: ChartRecord[];
  /** Of those, the ones the plan points to: starred. */
  recommended?: readonly ChartRecord[];
  /** An approach chart tapped: open it. */
  onOpenChart: (chart: ChartRecord) => void;
  /** Drop the loaded plan (flight line + picks gone). */
  onClear: () => void;
  /** The route point being flown to (an index into the plan's points), or null when the sim isn't feeding a position. */
  activeWaypoint?: number | null;
  /** Where the plan came from when it isn't a .fms file, shown after the route: a label and the time it was made (Unix ms). */
  source?: {label: string; at?: number};
}

/** Names a procedure as text, e.g. "SNEEZ4 RW28R via BRIXX". */
function procLabel(kind: string, p: {name: string; runway?: string; transition?: string}): string {
  const parts = [`${kind} ${p.name}`];
  if (p.runway) parts.push(`RW${p.runway}`);
  if (p.transition) parts.push(`via ${p.transition}`);
  return parts.join(' ');
}

/** The route's airports in order; a plan whose ends aren't airports in the route still shows origin and destination. */
function stops(plan: ParsedPlan): string[] {
  return plan.airports.length >= 2 ? plan.airports : [plan.origin, plan.dest];
}

export function LoadFlightPlan({plan, approachNote, error, onLoad, onError, onPickAirport, destApproaches, recommended = [], onOpenChart, onClear, activeWaypoint, source}: Props) {
  const rows = useMemo(() => (plan ? routeRows(plan.points) : []), [plan]);
  const pick = async (file: File) => {
    const text = await file.text();
    const result = parseFms(text);
    if ('error' in result) onError(result.error);
    else onLoad(result);
  };

  // The strip's dropdowns (the written route, the approaches) close on a pick, on Escape and on a press outside them.
  const stripRef = useRef<HTMLDivElement>(null);
  const closeMenus = (except?: Element | null) => {
    for (const el of stripRef.current?.querySelectorAll<HTMLDetailsElement>('details[open]') ?? []) if (el !== except) el.open = false;
  };
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      const target = e.target as Element | null;
      closeMenus(target?.closest?.('details.strip-menu'));
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, []);

  return (
    <div className="load-flightplan">
      <label className="load-flightplan-button">
        <input
          type="file"
          accept=".fms"
          onChange={(e) => {
            const file = e.target.files?.[0];
            // Clear the input so re-picking the same file fires onChange again.
            e.target.value = '';
            if (file) void pick(file).catch(() => onError("Couldn't read that file."));
          }}
        />
        <span className="label-long">Load flight plan</span>
        <span className="label-short">Flight plan</span>
      </label>
      {error && <span className="load-flightplan-error" role="alert">{error}</span>}
      {plan && (
        <div
          className="load-flightplan-summary"
          ref={stripRef}
          onKeyDown={(e) => {
            if (e.key === 'Escape') closeMenus();
          }}
        >
          <span className="load-flightplan-route load-flightplan-picks">
            {stops(plan).map((icao, i) => (
              <Fragment key={icao}>
                {i > 0 && ' → '}
                <button type="button" title={`Show ${icao}'s charts`} onClick={() => onPickAirport(icao)}>
                  {icao}
                </button>
              </Fragment>
            ))}
          </span>
          {source && <span className="load-flightplan-source">{sourceText(source)}</span>}
          <details className="strip-menu load-flightplan-routelist">
            <summary>
              Route <span className="count">{formatDistanceNm(rows.at(-1)?.totalNm ?? 0)} NM</span>
            </summary>
            <div className="strip-menu-panel">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Fix</th>
                    <th scope="col">Via</th>
                    <th scope="col" className="num">
                      Leg
                    </th>
                    <th scope="col" className="num">
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    // A route can name the same fix twice, so the position is part of the key.
                    <tr key={`${i}-${r.ident}`} className={activeWaypoint == null ? undefined : i < activeWaypoint ? 'flown' : i === activeWaypoint ? 'active' : undefined} aria-current={i === activeWaypoint ? 'step' : undefined}>
                      <th scope="row">{r.ident}</th>
                      <td>{r.via}</td>
                      <td className="num">{i === 0 ? '' : formatDistanceNm(r.legNm)}</td>
                      <td className="num">{formatDistanceNm(r.totalNm)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          {plan.sid && <span className="load-flightplan-proc">{procLabel('SID', plan.sid)}</span>}
          {plan.star && <span className="load-flightplan-proc">{procLabel('STAR', plan.star)}</span>}
          {plan.approach && <span className="load-flightplan-proc">{procLabel('APP', plan.approach)}</span>}
          {approachNote && <span className="load-flightplan-proc caution load-flightplan-approach-note">{approachNote}</span>}
          {destApproaches.length > 0 ? (
            <details className="strip-menu load-flightplan-approaches">
              <summary>
                {plan.dest} approaches <span className="count">{destApproaches.length}</span>
              </summary>
              <ul>
                {destApproaches.map((c) => (
                  <li key={c.fileName}>
                    <button
                      type="button"
                      className={c.available ? '' : 'unavailable'}
                      disabled={!c.available}
                      onClick={() => {
                        closeMenus();
                        onOpenChart(c);
                      }}
                    >
                      {recommended.some((r) => r.fileName === c.fileName) && <RecommendedStar />}
                      <span className="index-no">{c.indexNo}</span> {c.procId}
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          ) : (
            <span className="load-flightplan-approaches note">No approach charts for {plan.dest}</span>
          )}
          <button type="button" className="load-flightplan-clear" onClick={onClear}>
            Clear plan
          </button>
        </div>
      )}
    </div>
  );
}
