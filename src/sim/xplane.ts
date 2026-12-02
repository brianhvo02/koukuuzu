// Browser client for X-Plane 12's built-in web API (REST + WebSocket, default port 8086).
// Opt-in: nothing here touches the network until createXplaneClient(...).connect() is called.

import {parseSimWeather, SIM_WX_DATAREFS, type SimWeather, type SimWxIds} from './sim-weather.ts';
import {setPayload, type DatarefWrite, type TuneWrites} from './tuning.ts';

export interface OwnshipSample {
  lat: number;
  lon: number;
  headingDeg: number;
  groundspeedKt: number;
  onGround: boolean;
  /** Feet above mean sea level, from the read-only elevation dataref; absent when the sim has none. */
  altitudeFt?: number;
  at: number;
}

export type SimState = 'off' | 'connecting' | 'connected' | 'unavailable';

export interface SimBase {
  httpBase: string;
  wsBase: string;
}

/** Session ids (from the REST dataref lookup) for the datarefs we subscribe to. */
export interface DatarefIds {
  lat: number;
  lon: number;
  heading: number;
  groundspeed: number;
  /** Best-effort: absent when the dataref lookup fails; parseSample then falls back to a groundspeed threshold. */
  onGround?: number;
  /** Best-effort, like onGround: metres above mean sea level. */
  altitude?: number;
}

// Heading is TRUE heading (true_psi, degrees), matching the map's true-north-up frame.
// onGround comes from a dedicated dataref (nonzero = any gear on the ground) when it resolves, else a groundspeed threshold.
const DATAREF_NAMES: Record<keyof DatarefIds, string> = {
  lat: 'sim/flightmodel/position/latitude',
  lon: 'sim/flightmodel/position/longitude',
  heading: 'sim/flightmodel/position/true_psi',
  groundspeed: 'sim/flightmodel/position/groundspeed',
  onGround: 'sim/flightmodel/failures/onground_any',
  altitude: 'sim/flightmodel/position/elevation',
};

const ESSENTIAL: (keyof DatarefIds)[] = ['lat', 'lon', 'heading', 'groundspeed'];
const ON_GROUND_FALLBACK_KT = 30;
const DEFAULT_PORT = 8086;
const MS_TO_KT = 3600 / 1852;
const M_TO_FT = 3.28084;

export function msToKt(ms: number): number {
  return ms * MS_TO_KT;
}

const isLoopback = (hostname: string): boolean => hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';

/**
 * Where to reach X-Plane. Hosted/localhost origins talk straight to localhost:8086 (the literal "localhost", so
 * it is the only request host). A plain-http non-loopback origin is the dev/preview server on the LAN, whose proxy forwards to X-Plane, so use
 * the same origin (https is never downgraded: mixed content). An explicit override wins.
 */
export function resolveSimBase(loc: {protocol: string; hostname: string; host: string}, override?: {host: string; port: number} | null): SimBase {
  if (override) return {httpBase: `http://${override.host}:${override.port}`, wsBase: `ws://${override.host}:${override.port}`};
  if (loc.protocol === 'http:' && !isLoopback(loc.hostname)) return {httpBase: `http://${loc.host}`, wsBase: `ws://${loc.host}`};
  return {httpBase: `http://localhost:${DEFAULT_PORT}`, wsBase: `ws://localhost:${DEFAULT_PORT}`};
}

/** The Kuukou server's relay to the sim, `../kuukou/api/sim` from the app root (the page's folder URL). */
export function kuukouSimBase(appRoot: string): SimBase {
  const httpBase = new URL('../kuukou/api/sim', appRoot).href;
  return {httpBase, wsBase: httpBase.replace(/^http/, 'ws')};
}

/** The WebSocket subscribe message (dataref_subscribe_values), covering only the ids that resolved, plus any extra ids (the weather's). */
export function subscribePayload(ids: DatarefIds, extra: readonly number[] = []): unknown {
  return {req_id: 1, type: 'dataref_subscribe_values', params: {datarefs: [...Object.values(ids).filter((id): id is number => typeof id === 'number'), ...extra].map((id) => ({id}))}};
}

/** Turn a (complete) dataref_update_values payload into a sample, or null if it is not one. */
export function parseSample(payload: unknown, ids: DatarefIds, at: number): OwnshipSample | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const p = payload as {type?: unknown; data?: unknown};
  if (p.type !== 'dataref_update_values' || typeof p.data !== 'object' || p.data === null) return null;
  const data = p.data as Record<string, unknown>;
  const num = (id: number): number | null => {
    const v = data[String(id)];
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  };
  const lat = num(ids.lat);
  const lon = num(ids.lon);
  const heading = num(ids.heading);
  const gs = num(ids.groundspeed);
  const ground = ids.onGround === undefined ? null : num(ids.onGround);
  const metres = ids.altitude === undefined ? null : num(ids.altitude);
  if (lat === null || lon === null || heading === null || gs === null) return null;
  if (ids.onGround !== undefined && ground === null) return null;
  const groundspeedKt = msToKt(gs);
  return {lat, lon, headingDeg: heading, groundspeedKt, onGround: ground === null ? groundspeedKt < ON_GROUND_FALLBACK_KT : ground !== 0, ...(metres === null ? {} : {altitudeFt: metres * M_TO_FT}), at};
}

/** Who holds the Kuukou server's sim control. */
export interface LockHolder {
  app: string;
  device: string;
}

/** What the server says about this socket's sim control, as it happens. `dropped`: a write was refused for lack of it. */
export type LockEvent = {kind: 'held'} | {kind: 'lost'; to: LockHolder | null} | {kind: 'dropped'};

/** The answer to asking for sim control: held, or who has it. */
export type LockResult = {held: true} | {held: false; holder?: LockHolder};

/** A write was not made because another device has sim control; taking it over needs the user's yes. */
export class LockHeldError extends Error {
  readonly holder: LockHolder | undefined;
  constructor(holder?: LockHolder) {
    super('Another device has sim control.');
    this.holder = holder;
  }
}

interface XplaneClientOptions {
  base: SimBase;
  /** Behind a Kuukou server: the app's name, for taking its write lock. Absent (the public site, a direct sim): there is no lock and none is asked for. */
  lockApp?: string;
  fetch?: typeof fetch;
  WebSocket?: typeof WebSocket;
  now?: () => number;
}

export interface XplaneClient {
  readonly state: SimState;
  connect(): void;
  disconnect(): void;
  onSample(cb: (s: OwnshipSample) => void): () => void;
  onState(cb: (s: SimState) => void): () => void;
  /** The sim's weather at the aircraft, each time an update arrives once its datarefs resolved (they are best-effort). */
  onWeather(cb: (w: SimWeather) => void): () => void;
  /**
   * Write dataref values in the sim, all in one message: the aircraft's own datarefs when it has every
   * one of them, else X-Plane's. Resolves once the sim has confirmed the write and the values read back
   * as written (an aircraft can accept a write and then undo it); rejects when not connected, when a
   * dataref is unknown to this sim, when the sim refuses, when no answer comes, or when the value did not hold.
   */
  set(writes: TuneWrites): Promise<void>;
  /** Whether this socket holds the server's sim control (always false without a lock). */
  readonly lockHeld: boolean;
  /** Ask the server for sim control; `confirm` takes it from another device. Rejects when not connected, or without a lock. */
  takeLock(confirm: boolean): Promise<LockResult>;
  /** Changes in this socket's sim control. */
  onLock(cb: (e: LockEvent) => void): () => void;
}

/** How long the server has to answer a request for sim control. */
const LOCK_TIMEOUT_MS = 4000;
const NO_CONTROL = 'no sim control';

const BACKOFF_MS = [1000, 2000, 4000, 8000, 15000];
/** How long a write waits for the sim's answer. */
const SET_TIMEOUT_MS = 4000;
/** How long after a write its values are read back: long enough for an aircraft that undoes it to have done so. */
const READ_BACK_MS = 400;
/** A read-back counts as the written value within this (floats come back as 32-bit). */
const READ_BACK_TOLERANCE = 0.006;

export function createXplaneClient(opts: XplaneClientOptions): XplaneClient {
  const sampleCbs = new Set<(s: OwnshipSample) => void>();
  const stateCbs = new Set<(s: SimState) => void>();
  const weatherCbs = new Set<(w: SimWeather) => void>();
  let state: SimState = 'off';
  let run = 0; // bumped on every connect/disconnect so stale async work is ignored
  let socket: InstanceType<typeof WebSocket> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;
  let version = 2;
  // Writes: ids are per sim session, so they are looked up on first use and dropped with the socket.
  const writeIds = new Map<string, number>();
  const pending = new Map<number, {resolve: () => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout>}>();
  let reqId = 1; // 1 is the subscription's
  // The server's write lock is per socket: held only on the socket that took it, and gone with it.
  const lockCbs = new Set<(e: LockEvent) => void>();
  let lockHeld = false;
  let lockWait: {confirm: boolean; promise: Promise<LockResult>; settle: (r: LockResult | Error) => void} | null = null;
  const emitLock = (e: LockEvent): void => {
    for (const cb of lockCbs) cb(e);
  };

  const dropWrites = (): void => {
    writeIds.clear();
    for (const p of pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('The connection to the sim closed.'));
    }
    pending.clear();
    lockHeld = false;
    lockWait?.settle(new Error('The connection to the sim closed.'));
  };

  const setState = (s: SimState): void => {
    if (state === s) return;
    state = s;
    if (s !== 'connected') dropWrites();
    for (const cb of stateCbs) cb(s);
  };

  // Runs at most once per socket: an error is always followed by a close, and a stale socket must not reschedule.
  const fail = (id: number, ws?: InstanceType<typeof WebSocket>): void => {
    if (id !== run) return;
    if (ws) {
      if (socket !== ws) return;
      ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
      try {
        ws.close();
      } catch {
        // already closed
      }
    }
    socket = null;
    setState('unavailable');
    const delay = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)];
    attempt++;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (id === run) start();
    }, delay);
  };

  const start = (): void => {
    const id = run;
    setState('connecting');
    void open(id).catch(() => fail(id));
  };

  const open = async (id: number): Promise<void> => {
    const doFetch = opts.fetch ?? globalThis.fetch.bind(globalThis);
    const WS = opts.WebSocket ?? globalThis.WebSocket;
    const caps = (await (await doFetch(`${opts.base.httpBase}/api/capabilities`)).json()) as {api?: {versions?: unknown}};
    if (id !== run) return;
    const versions = Array.isArray(caps.api?.versions) ? (caps.api.versions as unknown[]).map((v) => Number(String(v).replace(/^v/i, ''))).filter((n) => Number.isFinite(n)) : [];
    version = versions.length ? Math.max(...versions) : 2;
    const ids = {} as DatarefIds;
    for (const key of [...ESSENTIAL, 'onGround' as const, 'altitude' as const]) {
      let found: unknown;
      try {
        const res = await doFetch(`${opts.base.httpBase}/api/v${version}/datarefs?filter[name]=${encodeURIComponent(DATAREF_NAMES[key])}`);
        const body = (await res.json()) as {data?: {id?: unknown}[]};
        found = body.data?.[0]?.id;
      } catch (e) {
        if (ESSENTIAL.includes(key)) throw e;
      }
      if (id !== run) return;
      if (typeof found === 'number') ids[key] = found;
      else if (ESSENTIAL.includes(key)) throw new Error(`dataref not found: ${DATAREF_NAMES[key]}`);
    }
    // The weather's datarefs: looked up together and best-effort, so a sim without one of them still connects.
    const wxIds: SimWxIds = {};
    await Promise.all(
      (Object.keys(SIM_WX_DATAREFS) as (keyof typeof SIM_WX_DATAREFS)[]).map(async (key) => {
        try {
          const res = await doFetch(`${opts.base.httpBase}/api/v${version}/datarefs?filter[name]=${encodeURIComponent(SIM_WX_DATAREFS[key])}`);
          const found = ((await res.json()) as {data?: {id?: unknown}[]}).data?.[0]?.id;
          if (typeof found === 'number') wxIds[key] = found;
        } catch {
          // Left out.
        }
      }),
    );
    if (id !== run) return;
    const ws = new WS(`${opts.base.wsBase}/api/v${version}`);
    socket = ws;
    const merged: Record<string, unknown> = {}; // X-Plane sends only changed values, so keep the latest of each
    ws.onopen = () => {
      if (id !== run) return;
      attempt = 0;
      setState('connected');
      ws.send(JSON.stringify(subscribePayload(ids, Object.values(wxIds))));
    };
    ws.onmessage = (e: MessageEvent) => {
      if (id !== run) return;
      let msg: {type?: unknown; data?: unknown; req_id?: unknown; success?: unknown; error_message?: unknown};
      try {
        msg = JSON.parse(String(e.data));
      } catch {
        return;
      }
      if (opts.lockApp !== undefined) {
        const m = msg as {holder?: unknown; held?: unknown; to?: unknown; error?: unknown};
        const holderOf = (v: unknown): LockHolder | null => {
          const h = v as {app?: unknown; device?: unknown} | null;
          return typeof h === 'object' && h !== null && typeof h.app === 'string' && typeof h.device === 'string' ? {app: h.app, device: h.device} : null;
        };
        if (msg.type === 'kuukou_lock') {
          if (m.held === true) {
            lockHeld = true;
            lockWait?.settle({held: true});
            emitLock({kind: 'held'});
          } else {
            const wasHeld = lockHeld;
            lockHeld = false;
            const holder = holderOf(m.holder);
            lockWait?.settle(holder ? {held: false, holder} : {held: false});
            if (wasHeld) emitLock({kind: 'dropped'});
          }
          return;
        }
        if (msg.type === 'kuukou_lock_lost') {
          lockHeld = false;
          emitLock({kind: 'lost', to: holderOf(m.to)});
          return;
        }
        if (msg.type === 'kuukou_error') {
          if (typeof msg.req_id === 'number') {
            const p = pending.get(msg.req_id);
            if (p) {
              pending.delete(msg.req_id);
              clearTimeout(p.timer);
              p.reject(new Error(m.error === NO_CONTROL ? "You don't have sim control." : typeof m.error === 'string' && m.error ? m.error : 'The sim refused the change.'));
            }
          }
          if (m.error === NO_CONTROL && lockHeld) {
            lockHeld = false;
            emitLock({kind: 'dropped'});
          }
          return;
        }
      }
      if (msg.type === 'result' && typeof msg.req_id === 'number') {
        const p = pending.get(msg.req_id);
        if (!p) return;
        pending.delete(msg.req_id);
        clearTimeout(p.timer);
        if (msg.success === true) p.resolve();
        else p.reject(new Error(typeof msg.error_message === 'string' && msg.error_message ? msg.error_message : 'The sim refused the change.'));
        return;
      }
      if (msg.type !== 'dataref_update_values' || typeof msg.data !== 'object' || msg.data === null) return;
      Object.assign(merged, msg.data);
      const sample = parseSample({type: 'dataref_update_values', data: merged}, ids, (opts.now ?? Date.now)());
      if (sample) for (const cb of sampleCbs) cb(sample);
      if (weatherCbs.size) {
        const weather = parseSimWeather(merged, wxIds);
        if (weather) for (const cb of weatherCbs) cb(weather);
      }
    };
    ws.onerror = () => fail(id, ws);
    ws.onclose = () => fail(id, ws);
  };

  const takeLock = (confirm: boolean): Promise<LockResult> => {
    if (opts.lockApp === undefined) return Promise.reject(new Error('There is no sim control to take here.'));
    if (state !== 'connected' || !socket) return Promise.reject(new Error('Not connected to the sim.'));
    if (lockWait && lockWait.confirm === confirm) return lockWait.promise;
    const ws = socket;
    let settle!: (r: LockResult | Error) => void;
    const promise = new Promise<LockResult>((resolve, reject) => {
      const timer = setTimeout(() => settle(new Error('The sim did not answer.')), LOCK_TIMEOUT_MS);
      settle = (r) => {
        clearTimeout(timer);
        if (lockWait?.promise === promise) lockWait = null;
        if (r instanceof Error) reject(r);
        else resolve(r);
      };
    });
    lockWait = {confirm, promise, settle};
    ws.send(JSON.stringify({type: 'kuukou_lock_take', app: opts.lockApp, confirm}));
    return promise;
  };

  return {
    get state() {
      return state;
    },
    connect() {
      if (state !== 'off') return;
      run++;
      attempt = 0;
      start();
    },
    disconnect() {
      run++;
      if (timer) clearTimeout(timer);
      timer = null;
      const s = socket;
      socket = null;
      if (s) {
        s.onopen = s.onmessage = s.onerror = s.onclose = null;
        if (lockHeld) {
          try {
            s.send(JSON.stringify({type: 'kuukou_lock_release'}));
          } catch {
            // The socket was not open; the lock goes with it.
          }
        }
        s.close();
      }
      setState('off');
    },
    onSample(cb) {
      sampleCbs.add(cb);
      return () => sampleCbs.delete(cb);
    },
    onState(cb) {
      stateCbs.add(cb);
      return () => stateCbs.delete(cb);
    },
    onWeather(cb) {
      weatherCbs.add(cb);
      return () => weatherCbs.delete(cb);
    },
    get lockHeld() {
      return lockHeld;
    },
    onLock(cb) {
      lockCbs.add(cb);
      return () => lockCbs.delete(cb);
    },
    takeLock,
    async set(writes) {
      const id = run;
      const live = (): InstanceType<typeof WebSocket> => {
        if (id !== run || state !== 'connected' || !socket) throw new Error('Not connected to the sim.');
        return socket;
      };
      live();
      // Behind a Kuukou server the first write takes the lock (without taking it from anyone); later ones reuse it.
      if (opts.lockApp !== undefined && !lockHeld) {
        const got = await takeLock(false);
        if (!got.held) throw new LockHeldError(got.holder);
        live();
      }
      const doFetch = opts.fetch ?? globalThis.fetch.bind(globalThis);
      const base = `${opts.base.httpBase}/api/v${version}/datarefs`;
      /** The session id of a writable dataref, or undefined when this aircraft has none by that name. */
      const lookup = async (name: string): Promise<number | undefined> => {
        const known = writeIds.get(name);
        if (known !== undefined) return known;
        const res = await doFetch(`${base}?filter[name]=${encodeURIComponent(name)}`);
        const row = ((await res.json()) as {data?: {id?: unknown; is_writable?: unknown}[]}).data?.[0];
        live();
        if (typeof row?.id !== 'number' || row.is_writable === false) return undefined;
        writeIds.set(name, row.id);
        return row.id;
      };
      const resolve = async (list: readonly DatarefWrite[]): Promise<{id: number; value: number}[] | string> => {
        const out: {id: number; value: number}[] = [];
        for (const w of list) {
          const found = await lookup(w.name);
          if (found === undefined) return w.name;
          out.push({id: found, value: w.value});
        }
        return out;
      };
      const own = writes.own?.length ? await resolve(writes.own) : null;
      const resolved = Array.isArray(own) ? own : await resolve(writes.standard);
      if (typeof resolved === 'string') throw new Error(`This aircraft does not take ${resolved}.`);
      if (resolved.length === 0) throw new Error('There is nothing to set.');
      const ws = live();
      const req = ++reqId;
      await new Promise<void>((done, reject) => {
        const timer = setTimeout(() => {
          pending.delete(req);
          reject(new Error('The sim did not answer.'));
        }, SET_TIMEOUT_MS);
        pending.set(req, {resolve: done, reject, timer});
        ws.send(JSON.stringify(setPayload(req, resolved)));
      });
      // The sim's yes only says the write was made. Read it back, since an aircraft with its own systems can undo it.
      await new Promise((r) => setTimeout(r, READ_BACK_MS));
      live();
      for (const w of resolved) {
        const got = ((await (await doFetch(`${base}/${w.id}/value`)).json()) as {data?: unknown}).data;
        live();
        if (typeof got !== 'number' || Math.abs(got - w.value) > READ_BACK_TOLERANCE) throw new Error('The aircraft did not keep it.');
      }
    },
  };
}
