// Which of the two folders are open, and what the app offers with them.

import type {FolderKind} from '../folder/pick.ts';

/** Each folder's name, as the screen says it. */
export const FOLDER_NAMES: Record<FolderKind, string> = {jeppesen: 'Jeppesen', xplane: 'X-Plane'};

export interface FolderState {
  jeppesen: 'none' | 'opening' | 'open';
  xplane: 'none' | 'opening' | 'open';
}

/** charts: the Jeppesen folder is open; sim (the simulator, flight plans and flying aids): the X-Plane folder is; map: either is. */
export function features(s: FolderState): {charts: boolean; sim: boolean; map: boolean} {
  const charts = s.jeppesen === 'open';
  const sim = s.xplane === 'open';
  return {charts, sim, map: charts || sim};
}

/** The live-sim group (Connect, the aircraft on the map and the plate, follow, track-up): the X-Plane folder, or a page served by a Kuukou server. */
export function liveSim(s: FolderState, servedByKuukou: boolean): boolean {
  return features(s).sim || servedByKuukou;
}

/** The status bar's line while a `?plan=` link waits for the X-Plane folder. */
export const HELD_PLAN_MESSAGE = 'Open your X-Plane folder to see this plan.';

export type View = 'charts' | 'map' | 'brief';

/** The view shown for the chosen one: the map in place of Charts without the Jeppesen folder, and of Brief without the X-Plane folder or a briefing. */
export function shownView(chosen: View, f: {charts: boolean; sim: boolean}, hasBriefing: boolean): View {
  if (chosen === 'charts' && !f.charts) return 'map';
  if (chosen === 'brief' && !(f.sim && hasBriefing)) return 'map';
  return chosen;
}

/**
 * The view to keep as the choice. Once the page has started (the remembered folders have all been tried) and a
 * folder is open, the shown view becomes the choice, so it stays when the folder comes back. Before then the
 * choice is left alone: remembered folders open together, and whichever lands first must not decide it.
 */
export function keptView(chosen: View, s: FolderState, hasBriefing: boolean, started: boolean): View {
  const f = features(s);
  return started && f.map ? shownView(chosen, f, hasBriefing) : chosen;
}
