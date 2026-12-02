// The weather-hazards switch in the map's corner, with what is shown while on.

import type {UseHazards} from './use-hazards.ts';

export function hazardsLabel(h: Pick<UseHazards, 'status' | 'hazards'>): string {
  if (h.status === 'loading') return 'Loading hazards…';
  if (h.status === 'unavailable') return 'Hazards unavailable';
  if (h.status === 'ready') return h.hazards.length === 1 ? '1 hazard area in force' : `${h.hazards.length} hazard areas in force`;
  return '';
}

export function HazardsControl({hazards}: {hazards: UseHazards}) {
  const label = hazardsLabel(hazards);
  return (
    <div className="map-switch hazards-control">
      <label title="SIGMETs and G-AIRMETs from NOAA's Aviation Weather Center, through this site. Off, nothing is asked for.">
        <input type="checkbox" checked={hazards.on} onChange={(e) => hazards.setOn(e.target.checked)} />
        Weather hazards
      </label>
      {hazards.on && label && <span className="hazards-label">{label}</span>}
    </div>
  );
}
