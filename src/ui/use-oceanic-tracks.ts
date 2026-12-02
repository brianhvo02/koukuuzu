// The day's oceanic tracks for the map. Opt-in: nothing is asked for until the switch is on (it is not
// remembered: each visit starts with nothing leaving the browser). Then the track messages are fetched
// and their named fixes placed from the folder's navigation database.

import {useEffect, useRef, useState} from 'react';
import {FLYCHARTS_TRACKS_URL, namedFixes, NAT_TRACKS_URL, parseFlyChartsTracks, parseNatTracks, trackLines, type OceanicTrack, type TrackLine} from '../wx/oceanic-tracks.ts';
import {latestOnly} from './latest.ts';

export type TracksStatus = 'off' | 'loading' | 'ready' | 'unavailable';
export type {TrackLine};
/** Which service the tracks shown came from. */
export type TracksSource = 'FlyCharts' | 'VATSIM';

export interface UseOceanicTracks {
  on: boolean;
  setOn(on: boolean): void;
  status: TracksStatus;
  /** Every track in force, for the control's summary. */
  tracks: OceanicTrack[];
  /** The tracks as lines, for the map: those with at least two placed points. */
  lines: TrackLine[];
  source?: TracksSource;
}

type FindFixes = (wanted: {name: string; near: {lat: number; lon: number}}[]) => Promise<Record<string, {lat: number; lon: number}>>;

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, {headers: {accept: 'application/json'}, cache: 'no-store'});
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

/** Both oceans from FlyCharts; if that can't be reached, the North Atlantic alone from VATSIM. */
async function fetchTracks(now: number): Promise<{tracks: OceanicTrack[]; source: TracksSource}> {
  try {
    return {tracks: parseFlyChartsTracks(await getJson(FLYCHARTS_TRACKS_URL), now), source: 'FlyCharts'};
  } catch {
    return {tracks: parseNatTracks(await getJson(NAT_TRACKS_URL)), source: 'VATSIM'};
  }
}

export function useOceanicTracks(findFixes: FindFixes): UseOceanicTracks {
  const [on, setOn] = useState(false);
  const [state, setState] = useState<{status: TracksStatus; tracks: OceanicTrack[]; lines: TrackLine[]; source?: TracksSource}>({status: 'off', tracks: [], lines: []});
  const begin = useRef(latestOnly()).current;
  useEffect(() => {
    const current = begin();
    if (!on) {
      setState({status: 'off', tracks: [], lines: []});
      return;
    }
    setState({status: 'loading', tracks: [], lines: []});
    void (async () => {
      try {
        const {tracks, source} = await fetchTracks(Date.now());
        // Without a navigation database the named ends are left off; the coordinates still draw.
        const fixes = await findFixes(namedFixes(tracks)).catch(() => ({}));
        if (current()) setState({status: 'ready', tracks, lines: trackLines(tracks, fixes), source});
      } catch {
        if (current()) setState({status: 'unavailable', tracks: [], lines: []});
      }
    })();
  }, [on, findFixes, begin]);
  return {on, setOn, ...state, status: on ? state.status : 'off'};
}
