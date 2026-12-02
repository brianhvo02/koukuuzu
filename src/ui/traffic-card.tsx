// An online aircraft's card, opened by a tap on its arrow: who it is, where it is going, how high and fast, and its filed route.

import {useEffect} from 'react';
import type {OnlineAircraft} from '../online/model.ts';
import {levelText} from '../online/traffic.ts';

export interface TrafficCardContent {title: string; type?: string; route?: string; alternate?: string; rows: [string, string][]; filedRoute?: string}

/** A level as the map writes it: `FL350`, or `4,500 ft` below the transition. */
function level(ft: number, transitionFt?: number): string {
  const text = levelText(ft, transitionFt);
  return text.startsWith('FL') ? text : `${text} ft`;
}

export function trafficCardContent(a: OnlineAircraft, transitionFt?: number): TrafficCardContent {
  const p = a.plan;
  const out: TrafficCardContent = {title: a.callsign, rows: []};
  if (p?.type) out.type = p.type;
  if (p?.from || p?.to) out.route = `${p.from ?? '?'} → ${p.to ?? '?'}`;
  if (p?.alternate) out.alternate = p.alternate;
  out.rows.push(['Altitude', level(a.altitudeFt, transitionFt)], ['Groundspeed', `${Math.round(a.groundspeedKt)} kt`]);
  if (a.squawk) out.rows.push(['Squawk', a.squawk]);
  // The filed level as given (VATSIM takes free text), read as feet when it is a number.
  const filed = p?.level && /^\d+$/.test(p.level) ? level(Number(p.level), transitionFt) : p?.level;
  const filedParts = [...new Set([filed, p?.rules].filter((s): s is string => Boolean(s)))];
  if (filedParts.length) out.rows.push(['Filed', filedParts.join(' ')]);
  if (p?.route) out.filedRoute = p.route;
  return out;
}

/** `flip`: opened on the right half of the map, so the card hangs to the left of the tap and stays on screen. */
export function TrafficCard({aircraft, transitionFt, flip = false, onClose}: {aircraft: OnlineAircraft; transitionFt?: number; flip?: boolean; onClose: () => void}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const c = trafficCardContent(aircraft, transitionFt);
  return (
    <section className={flip ? 'traffic-card flip' : 'traffic-card'} role="dialog" aria-label={`Aircraft ${c.title}`} data-testid="traffic-card">
      <div className="traffic-card-head">
        <h2>
          {c.title}
          {c.type && <span className="traffic-card-type">{c.type}</span>}
        </h2>
        <button type="button" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>
      {c.route && (
        <p className="traffic-card-route">
          {c.route}
          {c.alternate && <span className="traffic-card-alternate">alternate {c.alternate}</span>}
        </p>
      )}
      <dl className="traffic-card-figures">
        {c.rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {c.filedRoute && <p className="traffic-card-text">{c.filedRoute}</p>}
    </section>
  );
}
