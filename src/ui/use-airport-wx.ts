// The selected airport's weather. Opt-in: nothing is asked for until the viewer turns Weather on (the
// choice is remembered); then each airport selected is looked up through the app's own wx relay (next to the page), and
// its ATIS, where it has a digital one, from atis.info.

import {useCallback, useEffect, useRef, useState} from 'react';
import {parseAirportWx, type AirportWx} from '../wx/airport-wx.ts';
import {ATIS_URL, parseAtis, type Atis} from '../wx/atis.ts';
import {latestOnly} from './latest.ts';

const KEY = 'koukuuzu.wx';

export type WxStatus = 'off' | 'loading' | 'ready' | 'none' | 'unavailable';

export interface UseAirportWx {
  on: boolean;
  setOn: (on: boolean) => void;
  /** off: not asked for. none: the source has no report for this airport. unavailable: it couldn't be reached. */
  status: WxStatus;
  wx: AirportWx | null;
  /** The airport's ATIS broadcasts; empty when it has no digital ATIS, or it couldn't be read. */
  atis: Atis[];
  /** The airport `wx` is for, so a stale report is never shown under another airport's name. */
  icao?: string;
  refresh: () => void;
}

function storedOn(): boolean {
  try {
    return localStorage.getItem(KEY) === 'on';
  } catch {
    return false;
  }
}

export function useAirportWx(icao: string | undefined): UseAirportWx {
  const [on, setOnState] = useState(storedOn);
  const [state, setState] = useState<{status: WxStatus; wx: AirportWx | null; icao?: string}>({status: 'off', wx: null});
  const [atis, setAtis] = useState<{list: Atis[]; icao?: string}>({list: []});
  const [tick, setTick] = useState(0);
  const begin = useRef(latestOnly()).current;
  useEffect(() => {
    const current = begin();
    if (!on || !icao) {
      setState({status: 'off', wx: null});
      setAtis({list: []});
      return;
    }
    setState({status: 'loading', wx: null, icao});
    setAtis({list: []});
    // Most airports have no digital ATIS, and it is an extra: any failure is simply no ATIS.
    void fetch(`${ATIS_URL}${encodeURIComponent(icao)}`)
      .then(async (res) => parseAtis(await res.json()))
      .catch((): Atis[] => [])
      .then((list) => {
        if (current()) setAtis({list, icao});
      });
    void fetch(`${import.meta.env.BASE_URL}wx?id=${encodeURIComponent(icao)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        return parseAirportWx(await res.json());
      })
      .then((wx) => {
        if (current()) setState({status: wx ? 'ready' : 'none', wx, icao});
      })
      .catch(() => {
        if (current()) setState({status: 'unavailable', wx: null, icao});
      });
  }, [on, icao, tick, begin]);
  const setOn = useCallback((next: boolean) => {
    setOnState(next);
    try {
      if (next) localStorage.setItem(KEY, 'on');
      else localStorage.removeItem(KEY);
    } catch {
      // Not remembered; it still applies now.
    }
  }, []);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  return {on, setOn, status: on && icao ? state.status : 'off', wx: state.icao === icao ? state.wx : null, atis: on && atis.icao === icao ? atis.list : [], icao: state.icao, refresh};
}
