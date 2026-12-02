// The pinboard: a bar at the bottom holding the charts kept to hand, grouped under their airports.
// It takes no room until something is pinned.

import type {ChartRecord} from '../catalog/catalog.ts';
import {pinKey, pinsByAirport, type Pin} from './pins.ts';

/** A pushpin, drawn to sit in a line of text. */
export function PinIcon() {
  return (
    <svg className="pin-icon" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
      <path d="M4 1.2h4l-.6 3.3 1.9 1.9v.9H6.5V11L6 11.8 5.5 11V7.3H2.7v-.9l1.9-1.9z" />
    </svg>
  );
}

export function Pinboard({pins, selected, onOpen, onUnpin}: {pins: readonly Pin[]; selected?: string; onOpen: (chart: ChartRecord) => void; onUnpin: (chart: ChartRecord) => void}) {
  if (pins.length === 0) return null;
  return (
    <nav className="pinboard" aria-label="Pinned charts">
      <span className="pinboard-title">
        <PinIcon /> Pinned
      </span>
      {pinsByAirport(pins).map((group) => (
        <div key={group.icao} className="pinboard-airport" role="group" aria-label={group.icao}>
          <span className="pinboard-icao">{group.icao}</span>
          {group.pins.map((p) => (
            <span key={pinKey(p)} className={`pin${p.fileName === selected ? ' selected' : ''}`}>
              <button type="button" className="pin-open" aria-current={p.fileName === selected ? 'true' : undefined} title={`${p.icao} ${p.indexNo} ${p.procId}${p.auto ? ' (pinned for the flight plan)' : ''}`} onClick={() => onOpen(p)}>
                <span className="index-no">{p.indexNo}</span> <span className="pin-name">{p.procId}</span>
              </button>
              <button type="button" className="pin-remove" aria-label={`Unpin ${p.icao} ${p.indexNo}`} title="Unpin" onClick={() => onUnpin(p)}>
                ×
              </button>
            </span>
          ))}
        </div>
      ))}
    </nav>
  );
}
