// The winds-aloft control: an opt-in toggle (off by default) and, while on, a flight-level picker, a time
// picker and a label that says exactly which GFS run, valid time and pressure level the barbs show.
// The label's hPa is the level the field was fetched at, never the picker's, so it can't disagree with the barbs.

import {useState} from 'react';
import {flightLevelChoices} from '../wx/grid.ts';
import type {UseWinds} from './use-winds.ts';

const HOUR_MS = 3_600_000;
/** Hours ahead of now offered; each is well inside GFS's forecast horizon. */
const OFFSETS_H = [0, 3, 6, 12, 24];

const pad = (n: number) => String(n).padStart(2, '0');
/** An aviation date-time group in UTC, `ddHHmmZ`: the day is in it, so a run and a valid time a day apart read apart. */
export function utcStamp(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}Z`;
}

export function windsLabel(winds: Pick<UseWinds, 'status' | 'field' | 'fetchedLevel'>): string {
  if (winds.status === 'loading') return 'Loading winds…';
  if (winds.status === 'unavailable') return 'Winds unavailable';
  if (winds.status === 'ready' && winds.field && winds.fetchedLevel !== undefined) {
    return `GFS run ${utcStamp(winds.field.runMs)}, valid ${utcStamp(winds.field.validMs)}, ${winds.fetchedLevel} hPa`;
  }
  return '';
}

export function WindsControl({winds}: {winds: UseWinds}) {
  const [offset, setOffset] = useState(0);
  const label = windsLabel(winds);
  return (
    <div className="winds-control">
      <label>
        <input type="checkbox" checked={winds.on} onChange={(e) => winds.setOn(e.target.checked)} />
        Winds
      </label>
      {winds.on && (
        <>
          <select aria-label="Winds level" value={winds.level} onChange={(e) => winds.setLevel(Number(e.target.value))}>
            {flightLevelChoices().map((c) => (
              <option key={c.fl} value={c.hpa}>
                {c.label}
              </option>
            ))}
          </select>
          <select
            aria-label="Winds time"
            value={offset}
            onChange={(e) => {
              const h = Number(e.target.value);
              setOffset(h);
              winds.setTime(Date.now() + h * HOUR_MS);
            }}
          >
            {OFFSETS_H.map((h) => (
              <option key={h} value={h}>
                {h === 0 ? 'Now' : `+${h} h`}
              </option>
            ))}
          </select>
          {label && <span className="winds-label">{label}</span>}
        </>
      )}
    </div>
  );
}
