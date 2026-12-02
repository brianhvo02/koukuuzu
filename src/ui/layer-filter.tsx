// The Layers control: a panel beside the Background picker and Key with an Auto/On/Off choice per
// layer. Auto leaves the zoom to decide; On forces it, Off hides it. Heavy layers have a floor
// (see FLOORS): forced On below it they stay hidden, so the control says to zoom in.

import {useState, type ReactNode} from 'react';
import {floorSuppressed, type LayerKey, type LayerOverrides, type LayerState} from '../map/layers.ts';

/** The layers, grouped as they read on the map: aerodrome, radio navaids, en route, hazards, terrain. */
const GROUPS: readonly (readonly {key: LayerKey; label: string}[])[] = [
  [{key: 'airports', label: 'Airports'}, {key: 'runways', label: 'Runways'}, {key: 'approaches', label: 'Approaches'}],
  [{key: 'vors', label: 'VOR'}, {key: 'ndbs', label: 'NDB'}],
  [{key: 'waypoints', label: 'Waypoints'}, {key: 'airways', label: 'Airways'}, {key: 'airspace', label: 'Airspace'}, {key: 'classA', label: 'Class A'}, {key: 'firs', label: 'FIRs'}, {key: 'sectors', label: 'ATC sectors'}],
  [{key: 'obstacles', label: 'Obstacles'}, {key: 'holds', label: 'Holds'}, {key: 'msa', label: 'MSA'}],
  [{key: 'mora', label: 'MORA'}],
];
/** Layers whose data only an X-Plane folder has. */
const XPLANE_ONLY: ReadonlySet<LayerKey> = new Set<LayerKey>(['classA', 'sectors', 'msa']);
const STATES: readonly {state: LayerState; label: string}[] = [
  {state: 'auto', label: 'Auto'},
  {state: 'on', label: 'On'},
  {state: 'off', label: 'Off'},
];

/**
 * `chart`: the enroute chart choice, shown first, since a chart sets each layer's Auto. `hiddenBy`: the chart in
 * effect and the layers its defaults hide, so an Auto row can say why it is empty.
 */
export function LayerFilter({overrides, onChange, pxPerNm, xplane, chart, hiddenBy}: {overrides: LayerOverrides; onChange: (next: LayerOverrides) => void; pxPerNm: number; xplane: boolean; chart?: ReactNode; hiddenBy?: {name: string; layers: ReadonlySet<LayerKey>}}) {
  const [open, setOpen] = useState(false);
  const set = (key: LayerKey, state: LayerState) => {
    const next = {...overrides};
    // Auto is the default, so it is stored as the absence of an override.
    if (state === 'auto') delete next[key];
    else next[key] = state;
    onChange(next);
  };
  return (
    <div className="layer-filter">
      <button type="button" className="layer-filter-button" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        Layers
      </button>
      {open && (
        <aside className="layer-panel" aria-label="Layers">
          <div className="layer-panel-head">
            <h2>Layers</h2>
            <button type="button" onClick={() => onChange({})}>
              Reset to Auto
            </button>
          </div>
          {chart && <div className="layer-chart">{chart}</div>}
          {GROUPS.map((all) => [...all].filter((l) => xplane || !XPLANE_ONLY.has(l.key))).map((group) => (
            <section key={group[0]!.key}>
              {group.map(({key, label}) => {
                const current = overrides[key] ?? 'auto';
                const hint = current === 'on' && floorSuppressed(key, pxPerNm);
                return (
                  <div key={key} className="layer-row">
                    <span className="layer-name">{label}</span>
                    <div className="layer-states" role="radiogroup" aria-label={label}>
                      {STATES.map(({state, label: stateLabel}) => (
                        <label key={state}>
                          <input type="radio" name={`layer-${key}`} checked={current === state} onChange={() => set(key, state)} />
                          {stateLabel}
                        </label>
                      ))}
                    </div>
                    {hint && <span className="layer-hint">zoom in to show</span>}
                    {current === 'auto' && hiddenBy?.layers.has(key) && <span className="layer-hint">hidden by the {hiddenBy.name} chart</span>}
                  </div>
                );
              })}
            </section>
          ))}
        </aside>
      )}
    </div>
  );
}
