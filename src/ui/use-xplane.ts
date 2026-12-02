// Owns one X-Plane client for the app. Opt-in: nothing touches the network until connect(). The
// latest sample is kept in a ref (read at a low rate by auto-select) and mirrored to a minimal
// {lat,lon,headingDeg} state the map follows/draws from; the ~10 Hz source is an acceptable render
// rate, and only the map reacts to it (the app's heavy memos don't depend on the ownship). The host
// override is remembered in this browser and resolved at connect time.

import {useCallback, useEffect, useRef, useState, type MutableRefObject} from 'react';
import type {SimWeather} from '../sim/sim-weather.ts';
import {pushTrail, type TrailPoint} from '../sim/trail.ts';
import {tuneWrites, type Tune} from '../sim/tuning.ts';
import {createXplaneClient, resolveSimBase, type LockEvent, type OwnshipSample, type SimBase, type SimState, type XplaneClient} from '../sim/xplane.ts';

const HOST_KEY = 'koukuuzu.sim.host';
/** The sim's weather is mirrored to state no more often than this. */
const WEATHER_MS = 2000;

function loadHost(): string {
  try {
    return localStorage.getItem(HOST_KEY) ?? '';
  } catch {
    return '';
  }
}
function saveHost(host: string): void {
  try {
    if (host) localStorage.setItem(HOST_KEY, host);
    else localStorage.removeItem(HOST_KEY);
  } catch {
    // Not remembered; it still applies now.
  }
}

/** Parse a "host" or "host:port" override into resolveSimBase's shape; null when blank (the auto rule then applies). Port defaults to X-Plane's 8086. */
function parseHostOverride(value: string): {host: string; port: number} | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const colon = trimmed.lastIndexOf(':');
  // A colon with digits after it is a port; a bare host keeps the default. (IPv6 literals aren't a target here — the override reaches a LAN host.)
  if (colon > 0 && /^\d+$/.test(trimmed.slice(colon + 1))) {
    const port = Number(trimmed.slice(colon + 1));
    return {host: trimmed.slice(0, colon), port};
  }
  return {host: trimmed, port: 8086};
}

export type SimControl = {state: 'held'} | {state: 'lost'; to: {app: string; device: string} | null} | null;

interface UseXplane {
  state: SimState;
  /** The latest sample as the map wants it (position + heading), or null until connected and streaming. */
  ownship: {lat: number; lon: number; headingDeg: number; groundspeedKt: number; altitudeFt?: number} | null;
  /** The full latest sample (incl. groundspeed/onGround), for the low-rate auto-select read. */
  ownshipRef: MutableRefObject<OwnshipSample | null>;
  /** The kept breadcrumb points, oldest to newest; empty until streaming and cleared on disconnect. Identity changes only when a point is kept or ages out (~1 Hz). */
  trail: TrailPoint[];
  /** The sim's weather at the aircraft, refreshed every couple of seconds; null until connected and reported. */
  weather: SimWeather | null;
  connect(): void;
  /** Force an immediate fresh attempt: drops the current client (whose internal backoff may be mid-wait) and connects anew. For the unavailable-state Retry so the user doesn't wait out the backoff. */
  retry(): void;
  disconnect(): void;
  /** Set a radio's standby frequency or the altimeter in the sim. Resolves once the sim confirms; rejects with why not. */
  tune(tune: Tune): Promise<void>;
  /** Behind a Kuukou server: whether this page holds sim control, or how it was lost. Null before any news, and without a lock. */
  control: SimControl;
  /** Take sim control from the device that has it (the user said yes). Resolves whether it is now held. */
  takeControl(): Promise<boolean>;
  host: string;
  setHost(host: string): void;
}

interface UseXplaneDeps {
  fetch?: typeof fetch;
  WebSocket?: typeof WebSocket;
  now?: () => number;
  /** The page origin the connect host is resolved from; defaults to window.location. */
  location?: {protocol: string; hostname: string; host: string};
  /** Where the sim is, given outright (a Kuukou server's relay): the host override and the origin rule then don't apply. */
  base?: SimBase;
}

export function useXplane(deps: UseXplaneDeps = {}): UseXplane {
  const [state, setState] = useState<SimState>('off');
  const [ownship, setOwnship] = useState<{lat: number; lon: number; headingDeg: number; groundspeedKt: number; altitudeFt?: number} | null>(null);
  const ownshipRef = useRef<OwnshipSample | null>(null);
  const trailRef = useRef<TrailPoint[]>([]);
  const [trail, setTrail] = useState<TrailPoint[]>([]);
  // Weather changes slowly but arrives with every update, so state takes it at most every WEATHER_MS.
  const [weather, setWeather] = useState<SimWeather | null>(null);
  const weatherAt = useRef(0);
  const [host, setHostState] = useState<string>(loadHost);
  const [control, setControl] = useState<SimControl>(null);
  const clientRef = useRef<XplaneClient | null>(null);
  // deps and the host are read through refs so connect() stays stable and resolves the host at connect time.
  const depsRef = useRef(deps);
  const hostRef = useRef(host);
  useEffect(() => {
    depsRef.current = deps;
    hostRef.current = host;
  });

  const teardown = useCallback(() => {
    clientRef.current?.disconnect();
    clientRef.current = null;
    ownshipRef.current = null;
    trailRef.current = [];
    setTrail((t) => (t.length ? [] : t));
    weatherAt.current = 0;
    setWeather(null);
    setControl(null);
  }, []);

  const connect = useCallback(() => {
    if (clientRef.current) return; // already connecting/connected
    const d = depsRef.current;
    const loc = d.location ?? window.location;
    const base = d.base ?? resolveSimBase(loc, parseHostOverride(hostRef.current));
    // Behind a Kuukou server (its base is given outright) writes need its lock; the public site and a direct sim have none.
    const client = createXplaneClient({base, lockApp: d.base ? 'koukuuzu' : undefined, fetch: d.fetch, WebSocket: d.WebSocket, now: d.now});
    clientRef.current = client;
    client.onState((st) => {
      setState(st);
      // A gap (anything but connected) must not be bridged by a straight line on reconnect.
      if (st !== 'connected') {
        trailRef.current = [];
        setTrail((t) => (t.length ? [] : t));
        weatherAt.current = 0;
        setWeather(null);
        setControl(null);
      }
    });
    client.onLock((e: LockEvent) => setControl(e.kind === 'held' ? {state: 'held'} : e.kind === 'lost' ? {state: 'lost', to: e.to} : null));
    client.onWeather((w) => {
      const now = depsRef.current.now?.() ?? Date.now();
      if (weatherAt.current && now - weatherAt.current < WEATHER_MS) return;
      weatherAt.current = now;
      setWeather(w);
    });
    client.onSample((s) => {
      ownshipRef.current = s;
      setOwnship({lat: s.lat, lon: s.lon, headingDeg: s.headingDeg, groundspeedKt: s.groundspeedKt, altitudeFt: s.altitudeFt});
      // The ~10 Hz append stays in the ref; state mirrors it only when the helper keeps/trims (~1 Hz).
      const prev = trailRef.current;
      const next = pushTrail(prev, s, depsRef.current.now?.() ?? Date.now(), prev[prev.length - 1]);
      if (next !== prev) {
        trailRef.current = next;
        setTrail(next);
      }
    });
    client.connect();
  }, []);

  // Tear down the current client (unavailable clients are still non-null and auto-reconnecting on an
  // internal backoff that plain connect() would be swallowed behind) and start a fresh attempt now.
  const retry = useCallback(() => {
    teardown();
    connect();
  }, [teardown, connect]);

  const disconnect = useCallback(() => {
    teardown();
    setState('off');
    setOwnship(null);
  }, [teardown]);

  const tune = useCallback((t: Tune): Promise<void> => {
    const client = clientRef.current;
    return client ? client.set(tuneWrites(t)) : Promise.reject(new Error('Not connected to the sim.'));
  }, []);

  const takeControl = useCallback(async (): Promise<boolean> => {
    const client = clientRef.current;
    if (!client) return false;
    return (await client.takeLock(true)).held;
  }, []);

  const setHost = useCallback((next: string) => {
    setHostState(next);
    saveHost(next);
  }, []);

  // Clean up the socket and subscriptions on unmount; never leave a connection running.
  useEffect(() => teardown, [teardown]);

  return {state, ownship, ownshipRef, trail, weather, connect, retry, disconnect, tune, control, takeControl, host, setHost};
}
