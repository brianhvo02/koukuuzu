// Weather hazards for the map (SIGMETs, international SIGMETs, G-AIRMETs). Opt-in and remembered: nothing is asked
// for until the switch is on. Then the page's own relay (wx/hazards, as for METARs: NOAA sends no cross-site header)
// is asked for each kind, and asked again every 5 minutes while on.

import {useEffect, useRef, useState} from 'react';
import {hazardsNow, parseHazards, type Hazard} from '../wx/hazards.ts';
import {latestOnly} from './latest.ts';

export const HAZARD_KINDS = ['sigmet', 'isigmet', 'gairmet'] as const;
const REFRESH_MS = 5 * 60_000;
const ON_KEY = 'koukuuzu.map.hazards';

export type HazardsStatus = 'off' | 'loading' | 'ready' | 'unavailable';
export interface UseHazards {
  on: boolean;
  setOn(on: boolean): void;
  status: HazardsStatus;
  /** What stands now. */
  hazards: Hazard[];
}

export function hazardsUrl(base: string, kind: (typeof HAZARD_KINDS)[number]): string {
  return `${base}wx/hazards?kind=${kind}`;
}

/** Every kind's hazards in one list; a kind that fails is left out; undefined when none could be had. */
export async function loadHazards(fetchJson: (url: string) => Promise<unknown>, base: string): Promise<Hazard[] | undefined> {
  const answers = await Promise.allSettled(HAZARD_KINDS.map(async (kind) => parseHazards(kind, await fetchJson(hazardsUrl(base, kind)))));
  const got = answers.filter((a): a is PromiseFulfilledResult<Hazard[]> => a.status === 'fulfilled');
  return got.length === 0 ? undefined : got.flatMap((a) => a.value);
}

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, {headers: {accept: 'application/json'}});
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

function storedOn(): boolean {
  try {
    return localStorage.getItem(ON_KEY) === 'on';
  } catch {
    return false;
  }
}

/** `enabled`: whether the switch can be shown here (the flying aids); a remembered On fetches nothing while it can't. */
export function useHazards(enabled = true): UseHazards {
  const [on, setOnState] = useState(storedOn);
  const [state, setState] = useState<{status: HazardsStatus; all: Hazard[]}>({status: 'off', all: []});
  const [now, setNow] = useState(() => Date.now());
  const begin = useRef(latestOnly()).current;
  const setOn = (next: boolean) => {
    setOnState(next);
    try {
      if (next) localStorage.setItem(ON_KEY, 'on');
      else localStorage.removeItem(ON_KEY);
    } catch {
      // Not remembered; it still applies now.
    }
  };
  useEffect(() => {
    const current = begin();
    if (!on || !enabled) {
      setState({status: 'off', all: []});
      return;
    }
    setState((s) => ({status: s.all.length ? s.status : 'loading', all: s.all}));
    const load = () =>
      void loadHazards(fetchJson, import.meta.env.BASE_URL).then((all) => {
        if (!current()) return;
        setNow(Date.now());
        setState(all ? {status: 'ready', all} : {status: 'unavailable', all: []});
      });
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [on, enabled, begin]);
  return {on, setOn, status: on && enabled ? state.status : 'off', hazards: on && enabled ? hazardsNow(state.all, now) : []};
}
