// Online flying on the map (VATSIM traffic and controllers). Opt-in and remembered: nothing is asked for until a switch is on.
// The feed is asked no faster than every 15 s, only while the page is visible and the map (or, for ATC, the Info list) is on screen.

import {useEffect, useMemo, useRef, useState} from 'react';
import type {OnlineAircraft, OnlineSnapshot} from '../online/model.ts';
import {freshness, glide, GONE_MS, POLL_MS, withoutOwn} from '../online/traffic.ts';
import {parseVatsim, VATSIM_DATA_URL} from '../online/vatsim.ts';
import {placeStations, vatspyAirport, type PlacedStation, type VatspyData} from '../online/vatspy.ts';
import {cacheStore, loadVatspy, type VatspyStore} from '../online/vatspy-source.ts';
import {latestOnly} from './latest.ts';

const TRAFFIC_KEY = 'koukuuzu.map.vatsim.traffic';
const ATC_KEY = 'koukuuzu.map.vatsim.atc';

export type OnlineStatus = 'off' | 'loading' | 'ready' | 'stale' | 'unavailable';
export type Own = {lat: number; lon: number; altitudeFt: number};
export interface UseOnline {
  traffic: {on: boolean; setOn(on: boolean): void};
  atc: {on: boolean; setOn(on: boolean): void; mapData: 'loading' | 'ready' | 'unavailable'};
  status: OnlineStatus;
  asOf?: number;
  /** Glided to now, own removed; [] when traffic is off. */
  aircraft: OnlineAircraft[];
  /** [] when ATC is off. */
  stations: PlacedStation[];
  /** The map and the Info tab say when they are on screen. */
  setWatching(who: 'map' | 'info', on: boolean): void;
  setOwn(own?: Own): void;
  /** The VATSpy airport (position and FIR), for the centres over it; undefined until VATSpy is loaded. */
  airportOf(icao: string): {lat: number; lon: number; fir: string} | undefined;
}
export interface OnlineDeps {
  fetchJson?(url: string): Promise<unknown>;
  fetchText?(url: string): Promise<string>;
  store?: VatspyStore;
  now?(): number;
}

/** Whether the feed should be asked now. The Info list counts only for ATC. */
export function shouldPoll(s: {traffic: boolean; atc: boolean; enabled: boolean; visible: boolean; map: boolean; info: boolean}): boolean {
  if (!s.enabled || !s.visible) return false;
  return ((s.traffic || s.atc) && s.map) || (s.atc && s.info);
}

/** Whether an ask now would come too soon after the last: a little slack so a tick firing early still counts as its cycle. */
export function askedTooSoon(lastAsk: number | undefined, now: number): boolean {
  return lastAsk !== undefined && now >= lastAsk && now - lastAsk < POLL_MS - 1000;
}

/** The status shown: a failed refresh keeps the picture as 'stale'; an answer held past GONE_MS reads 'unavailable'. */
export function onlineStatus(s: {active: boolean; answerReceivedAt?: number; failed: boolean; now: number}): OnlineStatus {
  if (!s.active) return 'off';
  if (s.answerReceivedAt === undefined) return s.failed ? 'unavailable' : 'loading';
  const fresh = freshness(s.answerReceivedAt, s.now);
  return fresh === 'gone' ? 'unavailable' : fresh === 'stale' || s.failed ? 'stale' : 'ready';
}

/** How often the clock ticks while polling: every second to glide traffic, else one poll's worth, enough for stale and gone. */
export function clockMs(trafficShown: boolean): number {
  return trafficShown ? 1000 : POLL_MS;
}

/** Whether a `failed` flag survives polling starting again: not when there is no answer to call stale, nor when the answer has gone. */
export function failedOnResume(failed: boolean, answerReceivedAt: number | undefined, now: number): boolean {
  return failed && answerReceivedAt !== undefined && now - answerReceivedAt < GONE_MS;
}

/** The one empty list handed out while nothing is shown, so a consumer keyed on the list doesn't redraw for nothing. */
export const NO_AIRCRAFT: OnlineAircraft[] = [];
const NO_STATIONS: PlacedStation[] = [];

/** The aircraft to draw now: glided from the answer, own removed; NO_AIRCRAFT while off, before an answer or once it is gone. */
export function shownAircraft(s: {on: boolean; answer?: {snapshot: OnlineSnapshot; receivedAt: number}; now: number; own?: Own}): OnlineAircraft[] {
  const {answer} = s;
  if (!s.on || !answer || freshness(answer.receivedAt, s.now) === 'gone') return NO_AIRCRAFT;
  return withoutOwn(answer.snapshot.aircraft.map((a) => glide(a, s.now - answer.receivedAt)), s.own);
}

/** Asks at once on start, then every interval; start while started does nothing; stop clears. */
export function createPoller({ask, intervalMs}: {ask(): void; intervalMs: number}): {start(): void; stop(): void} {
  let timer: ReturnType<typeof setInterval> | undefined;
  return {
    start() {
      if (timer !== undefined) return;
      ask();
      timer = setInterval(ask, intervalMs);
    },
    stop() {
      if (timer !== undefined) clearInterval(timer);
      timer = undefined;
    },
  };
}

/** How long a failed VATSpy load waits before it is tried again while ATC stays on. */
export const VATSPY_RETRY_MS = 5 * 60_000;

/**
 * Loads VATSpy once while wanted. A failed load is tried again on the next `want(true)` (ATC switched on again) or after
 * `retryMs` while still wanted; a load that worked is kept. `want(false)` stops a pending retry.
 */
export function createVatspyLoader({load, retryMs, onState}: {load(): Promise<VatspyData | undefined>; retryMs: number; onState(state: 'loading' | 'ready' | 'unavailable', data?: VatspyData): void}): {want(on: boolean): void} {
  let state: 'idle' | 'loading' | 'ready' | 'failed' = 'idle';
  let wanted = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined; };
  const failed = () => {
    state = 'failed';
    onState('unavailable');
    if (wanted) timer = setTimeout(() => { timer = undefined; if (wanted && state === 'failed') start(); }, retryMs);
  };
  const start = () => {
    clear();
    state = 'loading';
    onState('loading');
    load().then((data) => {
      if (!data) return failed();
      state = 'ready';
      onState('ready', data);
    }, failed);
  };
  return {
    want(on) {
      wanted = on;
      if (!on) return clear();
      if (state === 'idle' || state === 'failed') start();
    },
  };
}

async function defaultFetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, {headers: {accept: 'application/json'}, credentials: 'omit'});
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}
async function defaultFetchText(url: string): Promise<string> {
  const res = await fetch(url, {credentials: 'omit'});
  if (!res.ok) throw new Error(String(res.status));
  return res.text();
}

function storedOn(key: string): boolean {
  try {
    return localStorage.getItem(key) === 'on';
  } catch {
    return false;
  }
}
function remember(key: string, on: boolean): void {
  try {
    if (on) localStorage.setItem(key, 'on');
    else localStorage.removeItem(key);
  } catch {
    // Not remembered; it still applies now.
  }
}
const isVisible = () => typeof document === 'undefined' || document.visibilityState === 'visible';

/** `enabled`: whether the switches can be shown here (the flying aids); a remembered On fetches nothing while it can't. */
export function useOnline(enabled: boolean, deps: OnlineDeps = {}): UseOnline {
  const [trafficOn, setTrafficState] = useState(() => storedOn(TRAFFIC_KEY));
  const [atcOn, setAtcState] = useState(() => storedOn(ATC_KEY));
  const [visible, setVisible] = useState(isVisible);
  const [map, setMap] = useState(false);
  const [info, setInfo] = useState(false);
  const [own, setOwn] = useState<Own | undefined>();
  const [answer, setAnswer] = useState<{snapshot: OnlineSnapshot; receivedAt: number} | undefined>();
  const [failed, setFailed] = useState(false);
  const [vatspy, setVatspy] = useState<VatspyData | undefined>();
  const [mapData, setMapData] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [tick, setTick] = useState(0);
  const depsRef = useRef(deps);
  depsRef.current = deps;
  const [begin] = useState(latestOnly);
  const mounted = useRef(false);
  const answerRef = useRef<typeof answer>(undefined);
  answerRef.current = answer;
  const lastAsk = useRef<number | undefined>(undefined);
  const vatspyLoader = useRef<ReturnType<typeof createVatspyLoader> | undefined>(undefined);
  const nowOf = () => (depsRef.current.now ?? Date.now)();

  const setTraffic = (on: boolean) => { setTrafficState(on); remember(TRAFFIC_KEY, on); };
  const setAtc = (on: boolean) => { setAtcState(on); remember(ATC_KEY, on); };
  const setWatching = useRef((who: 'map' | 'info', on: boolean) => (who === 'map' ? setMap : setInfo)(on)).current;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    const onChange = () => setVisible(isVisible());
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);

  const polling = shouldPoll({traffic: trafficOn, atc: atcOn, enabled, visible, map, info});
  useEffect(() => {
    if (!polling) return;
    // A picture held past GONE_MS is no picture: wait for the new answer as 'loading'.
    const t0 = nowOf();
    setAnswer((a) => (a && t0 - a.receivedAt >= GONE_MS ? undefined : a));
    setFailed((f) => failedOnResume(f, answerRef.current?.receivedAt, t0));
    const ask = () => {
      const t = nowOf();
      if (askedTooSoon(lastAsk.current, t)) return; // about every 15 s at most
      lastAsk.current = t;
      const current = begin();
      void (depsRef.current.fetchJson ?? defaultFetchJson)(VATSIM_DATA_URL).then(
        (json) => {
          if (!current() || !mounted.current) return;
          const snapshot = parseVatsim(json);
          if (snapshot) { setAnswer({snapshot, receivedAt: nowOf()}); setFailed(false); } else setFailed(true);
        },
        () => { if (current() && mounted.current) setFailed(true); },
      );
    };
    const poller = createPoller({ask, intervalMs: POLL_MS});
    poller.start();
    return () => poller.stop();
  }, [polling, begin]);

  // The clock moves the glide each second with traffic on; with only ATC on, stale and gone need no more than a poll's pace.
  const trafficShown = trafficOn && enabled;
  useEffect(() => {
    if (!polling) return;
    const clock = setInterval(() => setTick((n) => n + 1), clockMs(trafficShown));
    return () => clearInterval(clock);
  }, [polling, trafficShown]);

  // VATSpy: loaded on the first ATC switch-on; a failure is tried again on the next switch-on, or every 5 minutes while on.
  const vatspyWanted = atcOn && enabled;
  useEffect(() => {
    vatspyLoader.current ??= createVatspyLoader({
      load: () => {
        const d = depsRef.current;
        return loadVatspy(d.fetchText ?? defaultFetchText, d.store ?? cacheStore(), nowOf());
      },
      retryMs: VATSPY_RETRY_MS,
      onState: (state, data) => {
        if (!mounted.current) return;
        if (data) setVatspy(data);
        setMapData(state);
      },
    });
    vatspyLoader.current.want(vatspyWanted);
    return () => vatspyLoader.current?.want(false);
  }, [vatspyWanted]);

  void tick;
  const now = nowOf();
  const fresh = answer ? freshness(answer.receivedAt, now) : 'gone';
  const active = (trafficOn || atcOn) && enabled;
  const status = onlineStatus({active, answerReceivedAt: answer?.receivedAt, failed, now});
  const showing = answer !== undefined && fresh !== 'gone';

  // A new list only when the picture moves (each answer and each second's glide) or the own aircraft changes.
  const aircraft = useMemo(() => {
    void tick;
    return shownAircraft({on: trafficShown, answer, now: nowOf(), own});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trafficShown, answer, tick, own]);
  const stationSource = atcOn && enabled && showing ? answer.snapshot.stations : undefined;
  const stations = useMemo(() => (stationSource ? placeStations(stationSource, vatspy ?? {airports: [], firs: [], uirs: [], boundaries: new Map()}) : NO_STATIONS), [stationSource, vatspy]);

  return {
    traffic: {on: trafficOn, setOn: setTraffic},
    atc: {on: atcOn, setOn: setAtc, mapData},
    status,
    asOf: showing ? answer.snapshot.at : undefined,
    aircraft,
    stations,
    setWatching,
    setOwn,
    airportOf: (icao) => (vatspy ? vatspyAirport(vatspy, icao) : undefined),
  };
}
