// The viewer's per-layer Auto/On/Off choices, remembered in this browser. Mirrors how the
// background choice is stored (koukuuzu.map.background): a validated load that ignores anything it
// doesn't recognise and falls back to all-Auto, and a best-effort save.

import type {LayerKey, LayerOverrides, LayerState} from '../map/layers.ts';

const LAYERS_KEY = 'koukuuzu.map.layers';
/** Every layer the filter knows, in the order the control groups them. */
const LAYER_KEYS: readonly LayerKey[] = ['airports', 'runways', 'approaches', 'vors', 'ndbs', 'waypoints', 'airways', 'airspace', 'classA', 'firs', 'sectors', 'obstacles', 'holds', 'msa', 'mora'];
const STATES: readonly LayerState[] = ['auto', 'on', 'off'];

function isKey(key: string): key is LayerKey {
  return (LAYER_KEYS as readonly string[]).includes(key);
}
function isState(value: unknown): value is LayerState {
  return typeof value === 'string' && (STATES as readonly string[]).includes(value);
}

/** The remembered overrides, or all-Auto ({}) when none are stored or the store can't be read. Unknown keys or values are dropped; 'auto' is left unset (it is the default). */
export function loadLayerOverrides(): LayerOverrides {
  try {
    const raw = localStorage.getItem(LAYERS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const out: LayerOverrides = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (isKey(key) && isState(value) && value !== 'auto') out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

/** Remembers the overrides in this browser; a failure is ignored, the choice still applies now. */
export function saveLayerOverrides(overrides: LayerOverrides): void {
  try {
    localStorage.setItem(LAYERS_KEY, JSON.stringify(overrides));
  } catch {
    // Not remembered; it still applies now.
  }
}
