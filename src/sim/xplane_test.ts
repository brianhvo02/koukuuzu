import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createXplaneClient, kuukouSimBase, LockHeldError, type LockEvent, msToKt, parseSample, resolveSimBase, subscribePayload, type DatarefIds, type OwnshipSample, type SimState} from './xplane.ts';

const ids: DatarefIds = {lat: 101, lon: 102, heading: 103, groundspeed: 104, onGround: 105, altitude: 106};

describe('kuukouSimBase', () => {
  it("is the Kuukou server's sim relay beside the app, over ws or wss as the page is served", () => {
    expect(kuukouSimBase('http://192.168.1.5:8080/koukuuzu/')).toEqual({httpBase: 'http://192.168.1.5:8080/kuukou/api/sim', wsBase: 'ws://192.168.1.5:8080/kuukou/api/sim'});
    expect(kuukouSimBase('https://hub.example/apps/koukuuzu/')).toEqual({httpBase: 'https://hub.example/apps/kuukou/api/sim', wsBase: 'wss://hub.example/apps/kuukou/api/sim'});
  });
});

describe('resolveSimBase', () => {
  it('uses localhost:8086 from a hosted https origin', () => {
    expect(resolveSimBase({protocol: 'https:', hostname: 'koukuuzu.pages.dev', host: 'koukuuzu.pages.dev'})).toEqual({httpBase: 'http://localhost:8086', wsBase: 'ws://localhost:8086'});
  });
  it('uses localhost:8086 from the dev server on localhost', () => {
    expect(resolveSimBase({protocol: 'http:', hostname: 'localhost', host: 'localhost:5173'})).toEqual({httpBase: 'http://localhost:8086', wsBase: 'ws://localhost:8086'});
  });
  it('uses the same origin from a LAN host (the proxy forwards server-side)', () => {
    expect(resolveSimBase({protocol: 'http:', hostname: '192.168.1.20', host: '192.168.1.20:8080'})).toEqual({httpBase: 'http://192.168.1.20:8080', wsBase: 'ws://192.168.1.20:8080'});
  });
  it('uses the same origin from a bare-hostname http LAN host', () => {
    expect(resolveSimBase({protocol: 'http:', hostname: 'devbox', host: 'devbox:5173'})).toEqual({httpBase: 'http://devbox:5173', wsBase: 'ws://devbox:5173'});
  });
  it('never downgrades an https LAN origin', () => {
    expect(resolveSimBase({protocol: 'https:', hostname: '192.168.1.20', host: '192.168.1.20'}).wsBase).toBe('ws://localhost:8086');
  });
  it('honours an override regardless of origin', () => {
    expect(resolveSimBase({protocol: 'https:', hostname: 'koukuuzu.pages.dev', host: 'koukuuzu.pages.dev'}, {host: '10.0.0.5', port: 8087})).toEqual({httpBase: 'http://10.0.0.5:8087', wsBase: 'ws://10.0.0.5:8087'});
  });
});

describe('msToKt', () => {
  it('converts metres per second to knots', () => {
    expect(msToKt(10)).toBeCloseTo(19.4384, 4);
  });
});

describe('subscribePayload', () => {
  it('subscribes to every dataref id', () => {
    const p = subscribePayload(ids) as {type: string; params: {datarefs: {id: number}[]}};
    expect(p.type).toBe('dataref_subscribe_values');
    expect(p.params.datarefs.map((d) => d.id).sort()).toEqual([101, 102, 103, 104, 105, 106]);
  });
});

describe('parseSample', () => {
  const update = {type: 'dataref_update_values', data: {'101': 40.64, '102': -73.78, '103': 90, '104': 10, '105': 1, '106': 1000}};
  it('parses a well-formed update, the altitude from metres to feet', () => {
    expect(parseSample(update, ids, 5)).toEqual({lat: 40.64, lon: -73.78, headingDeg: 90, groundspeedKt: msToKt(10), onGround: true, altitudeFt: 3280.84, at: 5});
  });
  it('is still a sample without an altitude value', () => {
    const {'106': _, ...data} = update.data;
    expect(parseSample({...update, data}, ids, 0)?.altitudeFt).toBeUndefined();
  });
  it('is not a sample until every dataref has a value', () => {
    expect(parseSample({type: 'dataref_update_values', data: {'101': 1}}, ids, 0)).toBeNull();
  });
  it('treats onGround 0 as airborne', () => {
    expect(parseSample({...update, data: {...update.data, '105': 0}}, ids, 0)?.onGround).toBe(false);
  });
  it('falls back to a groundspeed threshold with no onGround id', () => {
    const noGround: DatarefIds = {lat: 101, lon: 102, heading: 103, groundspeed: 104};
    const d = (gs: number) => ({type: 'dataref_update_values', data: {'101': 1, '102': 2, '103': 3, '104': gs}});
    expect(parseSample(d(5), noGround, 0)?.onGround).toBe(true);
    expect(parseSample(d(100), noGround, 0)?.onGround).toBe(false);
  });
  it('subscribes only to known ids', () => {
    const p = subscribePayload({lat: 1, lon: 2, heading: 3, groundspeed: 4}) as {params: {datarefs: unknown[]}};
    expect(p.params.datarefs).toHaveLength(4);
  });
  it('returns null for garbage', () => {
    expect(parseSample(null, ids, 0)).toBeNull();
    expect(parseSample('x', ids, 0)).toBeNull();
    expect(parseSample({type: 'result'}, ids, 0)).toBeNull();
    expect(parseSample({type: 'dataref_update_values', data: {...update.data, '101': 'nope'}}, ids, 0)).toBeNull();
  });
});

class FakeSocket {
  static last: FakeSocket | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((e: {data: string}) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  sent: string[] = [];
  closed = false;
  url: string;
  constructor(url: string) {
    this.url = url;
    FakeSocket.last = this;
  }
  send(s: string): void {
    this.sent.push(s);
    // As the sim does, a write lands in the dataref; `undo` names ids an aircraft's own systems put straight back.
    const msg = JSON.parse(s) as {type?: string; params?: {datarefs?: {id: number; value: number}[]}};
    if (msg.type === 'dataref_set_values') for (const d of msg.params?.datarefs ?? []) if (!undo.has(d.id)) store.set(d.id, d.value);
  }
  close(): void {
    this.closed = true;
  }
}

const lookups: string[] = [];
const store = new Map<number, number>();
const undo = new Set<number>();
const fakeFetch = (async (url: string) => {
  const u = String(url);
  if (u.endsWith('/api/capabilities')) return {ok: true, json: async () => ({api: {versions: ['v1', 'v2']}})};
  const value = /\/datarefs\/(\d+)\/value$/.exec(u);
  if (value) return {ok: true, json: async () => ({data: store.get(Number(value[1])) ?? 0})};
  const name = decodeURIComponent(u.split('filter[name]=')[1] ?? '');
  const table: Record<string, number> = {
    'sim/flightmodel/position/latitude': 101,
    'sim/flightmodel/position/longitude': 102,
    'sim/flightmodel/position/true_psi': 103,
    'sim/flightmodel/position/groundspeed': 104,
    'sim/flightmodel/failures/onground_any': 105,
    'sim/flightmodel/position/elevation': 106,
    'sim/cockpit2/radios/actuators/com1_standby_frequency_hz_833': 201,
    'sim/cockpit2/radios/actuators/nav1_standby_frequency_hz': 202,
    'sim/cockpit2/radios/actuators/nav1_course_deg_mag_pilot': 203,
    'sim/cockpit2/gauges/actuators/barometer_setting_in_hg_pilot': 204,
    'own/baro': 205,
  };
  lookups.push(name);
  if (name === 'sim/readonly') return {ok: true, json: async () => ({data: [{id: 299, name, is_writable: false}]})};
  return {ok: true, json: async () => ({data: table[name] === undefined && (name.includes('cockpit2') || name.startsWith('own/')) ? [] : [{id: table[name], name}]})};
}) as unknown as typeof fetch;

describe('createXplaneClient', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.last = null;
  });
  afterEach(() => vi.useRealTimers());

  const make = () =>
    createXplaneClient({base: {httpBase: 'http://localhost:8086', wsBase: 'ws://localhost:8086'}, fetch: fakeFetch, WebSocket: FakeSocket as unknown as typeof WebSocket, now: () => 7});

  it('goes connecting, connected, then streams samples', async () => {
    const c = make();
    const states: SimState[] = [];
    const samples: OwnshipSample[] = [];
    c.onState((s) => states.push(s));
    c.onSample((s) => samples.push(s));
    expect(c.state).toBe('off');
    c.connect();
    expect(c.state).toBe('connecting');
    await vi.waitFor(() => expect(FakeSocket.last).not.toBeNull());
    expect(FakeSocket.last!.url).toBe('ws://localhost:8086/api/v2');
    FakeSocket.last!.onopen!();
    expect(c.state).toBe('connected');
    expect(JSON.parse(FakeSocket.last!.sent[0]).type).toBe('dataref_subscribe_values');
    FakeSocket.last!.onmessage!({data: JSON.stringify({type: 'dataref_update_values', data: {'101': 1, '102': 2, '103': 3, '104': 4, '105': 0}})});
    expect(samples).toHaveLength(1);
    expect(samples[0].at).toBe(7);
    expect(states).toEqual(['connecting', 'connected']);
  });

  it('goes unavailable on close and reconnects with backoff', async () => {
    const c = make();
    c.connect();
    await vi.waitFor(() => expect(FakeSocket.last).not.toBeNull());
    const first = FakeSocket.last!;
    first.onopen!();
    first.onclose!();
    expect(c.state).toBe('unavailable');
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.state).toBe('connecting');
    await vi.waitFor(() => expect(FakeSocket.last).not.toBe(first));
  });

  it('error then close schedules exactly one reconnect', async () => {
    const made: FakeSocket[] = [];
    class Counting extends FakeSocket {
      constructor(url: string) {
        super(url);
        made.push(this);
      }
    }
    const c = createXplaneClient({base: {httpBase: 'http://localhost:8086', wsBase: 'ws://localhost:8086'}, fetch: fakeFetch, WebSocket: Counting as unknown as typeof WebSocket, now: () => 7});
    c.connect();
    await vi.waitFor(() => expect(made).toHaveLength(1));
    const s = made[0];
    s.onopen!();
    const onerror = s.onerror!;
    const onclose = s.onclose!;
    onerror();
    onclose();
    expect(s.closed).toBe(true);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    await vi.waitFor(() => expect(made).toHaveLength(2));
    await vi.advanceTimersByTimeAsync(500);
    expect(made).toHaveLength(2);
    // next failure backs off to 2s, proving attempt incremented once
    made[1].onclose!();
    await vi.advanceTimersByTimeAsync(1500);
    expect(made).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(600);
    await vi.waitFor(() => expect(made).toHaveLength(3));
  });

  it('still connects and streams when the onGround dataref lookup fails', async () => {
    const f = (async (url: string) => {
      if (String(url).includes('onground_any')) return {ok: false, json: async () => ({data: []})};
      return fakeFetch(url as never);
    }) as unknown as typeof fetch;
    const c = createXplaneClient({base: {httpBase: 'http://localhost:8086', wsBase: 'ws://localhost:8086'}, fetch: f, WebSocket: FakeSocket as unknown as typeof WebSocket, now: () => 7});
    const samples: OwnshipSample[] = [];
    c.onSample((x) => samples.push(x));
    c.connect();
    await vi.waitFor(() => expect(FakeSocket.last).not.toBeNull());
    FakeSocket.last!.onopen!();
    expect(c.state).toBe('connected');
    expect(JSON.parse(FakeSocket.last!.sent[0]).params.datarefs).toHaveLength(5);
    FakeSocket.last!.onmessage!({data: JSON.stringify({type: 'dataref_update_values', data: {'101': 1, '102': 2, '103': 3, '104': 1, '106': 100}})});
    expect(samples).toHaveLength(1);
    expect(samples[0].onGround).toBe(true);
  });

  it('disconnect goes off and stays silent', async () => {
    const c = make();
    const states: SimState[] = [];
    c.connect();
    await vi.waitFor(() => expect(FakeSocket.last).not.toBeNull());
    const s = FakeSocket.last!;
    c.onState((x) => states.push(x));
    c.disconnect();
    expect(c.state).toBe('off');
    expect(s.closed).toBe(true);
    states.length = 0;
    s.onclose?.();
    s.onmessage?.({data: '{}'});
    await vi.advanceTimersByTimeAsync(60000);
    expect(states).toEqual([]);
    expect(c.state).toBe('off');
  });

  describe('set', () => {
    const COM1 = 'sim/cockpit2/radios/actuators/com1_standby_frequency_hz_833';
    const BARO = 'sim/cockpit2/gauges/actuators/barometer_setting_in_hg_pilot';
    beforeEach(() => {
      store.clear();
      undo.clear();
      lookups.length = 0;
    });
    const connected = async () => {
      const c = make();
      c.connect();
      await vi.waitFor(() => expect(FakeSocket.last).not.toBeNull());
      FakeSocket.last!.onopen!();
      return c;
    };
    const lastSent = () => JSON.parse(FakeSocket.last!.sent.at(-1)!) as {req_id: number; type: string; params: {datarefs: {id: number; value: number}[]}};
    const answer = (msg: object) => FakeSocket.last!.onmessage!({data: JSON.stringify(msg)});
    /** Waits for the nth message to be sent, says yes to it, and lets the read-back delay pass. */
    const confirm = async (nth: number) => {
      await vi.waitFor(() => expect(FakeSocket.last!.sent).toHaveLength(nth));
      answer({type: 'result', req_id: lastSent().req_id, success: true});
      await vi.advanceTimersByTimeAsync(400);
    };

    it("looks the dataref up, sends the value, and resolves once the sim says yes and it reads back", async () => {
      const c = await connected();
      let done = false;
      const p = c.set({standard: [{name: COM1, value: 119100}]}).then(() => (done = true));
      await vi.waitFor(() => expect(FakeSocket.last!.sent).toHaveLength(2));
      const sent = lastSent();
      expect(sent.type).toBe('dataref_set_values');
      expect(sent.params.datarefs).toEqual([{id: 201, value: 119100}]);
      expect(done).toBe(false);
      answer({type: 'result', req_id: sent.req_id, success: true});
      await vi.advanceTimersByTimeAsync(100);
      expect(done).toBe(false); // not until it has been read back
      await vi.advanceTimersByTimeAsync(300);
      await p;
      expect(done).toBe(true);
    });

    it('sends several values in one message and looks each id up once', async () => {
      const c = await connected();
      lookups.length = 0;
      const writes = {
        standard: [
          {name: 'sim/cockpit2/radios/actuators/nav1_standby_frequency_hz', value: 11030},
          {name: 'sim/cockpit2/radios/actuators/nav1_course_deg_mag_pilot', value: 284},
        ],
      };
      const first = c.set(writes);
      await confirm(2);
      expect(lastSent().params.datarefs).toEqual([
        {id: 202, value: 11030},
        {id: 203, value: 284},
      ]);
      await first;
      const second = c.set(writes);
      await confirm(3);
      await second;
      expect(lookups).toHaveLength(2);
    });

    it("writes the aircraft's own datarefs instead, when it has them all", async () => {
      const c = await connected();
      const p = c.set({standard: [{name: BARO, value: 29.92}], own: [{name: 'own/baro', value: 29.92}]});
      await confirm(2);
      await p;
      expect(lastSent().params.datarefs).toEqual([{id: 205, value: 29.92}]);
    });

    it("writes X-Plane's when the aircraft lacks one of its own", async () => {
      const c = await connected();
      const p = c.set({
        standard: [{name: BARO, value: 29.92}],
        own: [
          {name: 'own/baro', value: 29.92},
          {name: 'own/missing', value: 29.92},
        ],
      });
      await confirm(2);
      await p;
      expect(lastSent().params.datarefs).toEqual([{id: 204, value: 29.92}]);
    });

    it('rejects when the sim says yes but the aircraft puts the old value back', async () => {
      const c = await connected();
      store.set(204, 30.1);
      undo.add(204);
      const caught = c.set({standard: [{name: BARO, value: 29.92}]}).catch((e: Error) => e.message);
      await confirm(2);
      expect(await caught).toBe('The aircraft did not keep it.');
    });

    it('takes a 32-bit float read-back as the value written', async () => {
      const c = await connected();
      const p = c.set({standard: [{name: BARO, value: 29.93}]});
      await vi.waitFor(() => expect(FakeSocket.last!.sent).toHaveLength(2));
      store.set(204, Math.fround(29.93));
      answer({type: 'result', req_id: lastSent().req_id, success: true});
      await vi.advanceTimersByTimeAsync(400);
      await expect(p).resolves.toBeUndefined();
    });

    it("rejects with the sim's reason when it refuses", async () => {
      const c = await connected();
      const caught = c.set({standard: [{name: COM1, value: 1}]}).catch((e: Error) => e.message);
      await vi.waitFor(() => expect(FakeSocket.last!.sent).toHaveLength(2));
      answer({type: 'result', req_id: lastSent().req_id, success: false, error_message: 'out of range'});
      expect(await caught).toBe('out of range');
    });

    it('rejects without sending when the aircraft has no such dataref, it is read-only, or there is nothing to set', async () => {
      const c = await connected();
      await expect(c.set({standard: [{name: 'sim/cockpit2/nope', value: 1}]})).rejects.toThrow(/does not take/);
      await expect(c.set({standard: [{name: 'sim/readonly', value: 1}]})).rejects.toThrow(/does not take/);
      await expect(c.set({standard: []})).rejects.toThrow(/nothing to set/);
      expect(FakeSocket.last!.sent).toHaveLength(1);
    });

    it('rejects when the sim never answers', async () => {
      const c = await connected();
      const caught = c.set({standard: [{name: COM1, value: 1}]}).catch((e: Error) => e.message);
      await vi.waitFor(() => expect(FakeSocket.last!.sent).toHaveLength(2));
      await vi.advanceTimersByTimeAsync(4000);
      expect(await caught).toBe('The sim did not answer.');
    });

    it('rejects when not connected, and drops a waiting write when the connection closes', async () => {
      const off = make();
      await expect(off.set({standard: [{name: COM1, value: 1}]})).rejects.toThrow(/Not connected/);
      const c = await connected();
      const caught = c.set({standard: [{name: COM1, value: 1}]}).catch((e: Error) => e.message);
      await vi.waitFor(() => expect(FakeSocket.last!.sent).toHaveLength(2));
      c.disconnect();
      expect(await caught).toBe('The connection to the sim closed.');
    });
  });

  describe('sim control behind a Kuukou server', () => {
    const COM1 = 'sim/cockpit2/radios/actuators/com1_standby_frequency_hz_833';
    const makeLocked = () => createXplaneClient({base: {httpBase: 'http://hub/kuukou/api/sim', wsBase: 'ws://hub/kuukou/api/sim'}, lockApp: 'koukuuzu', fetch: fakeFetch, WebSocket: FakeSocket as unknown as typeof WebSocket, now: () => 7});
    const connectedLocked = async () => {
      const c = makeLocked();
      c.connect();
      await vi.waitFor(() => expect(FakeSocket.last).not.toBeNull());
      FakeSocket.last!.onopen!();
      return c;
    };
    const types = () => FakeSocket.last!.sent.map((m) => (JSON.parse(m) as {type: string}).type);
    const answer = (msg: object) => FakeSocket.last!.onmessage!({data: JSON.stringify(msg)});
    const sentMsg = (type: string) => JSON.parse(FakeSocket.last!.sent.find((m) => (JSON.parse(m) as {type: string}).type === type)!) as Record<string, unknown>;
    beforeEach(() => {
      store.clear();
      undo.clear();
    });
    /** Answers the lock request, then lets the write through (its yes and the read-back). */
    const takenThenWritten = async (p: Promise<void>) => {
      await vi.waitFor(() => expect(types()).toContain('kuukou_lock_take'));
      answer({type: 'kuukou_lock', held: true});
      await vi.waitFor(() => expect(types()).toContain('dataref_set_values'));
      answer({type: 'result', req_id: (sentMsg('dataref_set_values') as {req_id: number}).req_id, success: true});
      await vi.advanceTimersByTimeAsync(400);
      await p;
    };

    it('takes the lock on the first write, without confirm, then writes', async () => {
      const c = await connectedLocked();
      const events: LockEvent[] = [];
      c.onLock((e) => events.push(e));
      expect(c.lockHeld).toBe(false);
      await takenThenWritten(c.set({standard: [{name: COM1, value: 119100}]}));
      expect(sentMsg('kuukou_lock_take')).toEqual({type: 'kuukou_lock_take', app: 'koukuuzu', confirm: false});
      expect(types().indexOf('kuukou_lock_take')).toBeLessThan(types().indexOf('dataref_set_values'));
      expect(c.lockHeld).toBe(true);
      expect(events).toEqual([{kind: 'held'}]);
    });

    it('does not take it again while held', async () => {
      const c = await connectedLocked();
      await takenThenWritten(c.set({standard: [{name: COM1, value: 119100}]}));
      const second = c.set({standard: [{name: COM1, value: 119200}]});
      await vi.waitFor(() => expect(types().filter((t) => t === 'dataref_set_values')).toHaveLength(2));
      answer({type: 'result', req_id: (JSON.parse(FakeSocket.last!.sent.at(-1)!) as {req_id: number}).req_id, success: true});
      await vi.advanceTimersByTimeAsync(400);
      await second;
      expect(types().filter((t) => t === 'kuukou_lock_take')).toHaveLength(1);
    });

    it('rejects with the holder, writing nothing, when another device has it', async () => {
      const c = await connectedLocked();
      const caught = c.set({standard: [{name: COM1, value: 1}]}).catch((e: unknown) => e);
      await vi.waitFor(() => expect(types()).toContain('kuukou_lock_take'));
      answer({type: 'kuukou_lock', held: false, holder: {app: 'kouro', device: 'Laptop'}});
      const err = await caught;
      expect(err).toBeInstanceOf(LockHeldError);
      expect((err as LockHeldError).holder).toEqual({app: 'kouro', device: 'Laptop'});
      expect(types()).not.toContain('dataref_set_values');
      expect(c.lockHeld).toBe(false);
    });

    it('takes over with confirm true when asked to', async () => {
      const c = await connectedLocked();
      const taken = c.takeLock(true);
      await vi.waitFor(() => expect(types()).toContain('kuukou_lock_take'));
      expect(sentMsg('kuukou_lock_take')).toEqual({type: 'kuukou_lock_take', app: 'koukuuzu', confirm: true});
      answer({type: 'kuukou_lock', held: true});
      expect(await taken).toEqual({held: true});
      expect(c.lockHeld).toBe(true);
    });

    it('is not held after kuukou_lock_lost, says who took it, and takes it again on the next write', async () => {
      const c = await connectedLocked();
      await takenThenWritten(c.set({standard: [{name: COM1, value: 119100}]}));
      const events: LockEvent[] = [];
      c.onLock((e) => events.push(e));
      answer({type: 'kuukou_lock_lost', to: {app: 'kouro', device: 'Laptop'}});
      expect(c.lockHeld).toBe(false);
      expect(events).toEqual([{kind: 'lost', to: {app: 'kouro', device: 'Laptop'}}]);
      void c.set({standard: [{name: COM1, value: 119200}]}).catch(() => undefined);
      await vi.waitFor(() => expect(types().filter((t) => t === 'kuukou_lock_take')).toHaveLength(2));
    });

    it('reports a lapse (to null) the same way', async () => {
      const c = await connectedLocked();
      await takenThenWritten(c.set({standard: [{name: COM1, value: 119100}]}));
      const events: LockEvent[] = [];
      c.onLock((e) => events.push(e));
      answer({type: 'kuukou_lock_lost', to: null});
      expect(c.lockHeld).toBe(false);
      expect(events).toEqual([{kind: 'lost', to: null}]);
    });

    it('turns "no sim control" into a write error and drops the held state', async () => {
      const c = await connectedLocked();
      await takenThenWritten(c.set({standard: [{name: COM1, value: 119100}]}));
      const events: LockEvent[] = [];
      c.onLock((e) => events.push(e));
      const caught = c.set({standard: [{name: COM1, value: 119200}]}).catch((e: Error) => e.message);
      await vi.waitFor(() => expect(types().filter((t) => t === 'dataref_set_values')).toHaveLength(2));
      answer({type: 'kuukou_error', req_id: (JSON.parse(FakeSocket.last!.sent.at(-1)!) as {req_id: number}).req_id, error: 'no sim control'});
      expect(await caught).toBe("You don't have sim control.");
      expect(c.lockHeld).toBe(false);
      expect(events).toEqual([{kind: 'dropped'}]);
    });

    it('releases on disconnect when held, and sends nothing when not', async () => {
      const c = await connectedLocked();
      const idle = FakeSocket.last!;
      c.disconnect();
      expect(idle.sent.map((m) => (JSON.parse(m) as {type: string}).type)).not.toContain('kuukou_lock_release');
      FakeSocket.last = null;
      const d = await connectedLocked();
      await takenThenWritten(d.set({standard: [{name: COM1, value: 119100}]}));
      const sock = FakeSocket.last!;
      d.disconnect();
      expect(JSON.parse(sock.sent.at(-1)!)).toEqual({type: 'kuukou_lock_release'});
    });

    it('has no lock after a reconnect: the next write takes it again', async () => {
      const c = await connectedLocked();
      await takenThenWritten(c.set({standard: [{name: COM1, value: 119100}]}));
      FakeSocket.last!.onclose!();
      expect(c.lockHeld).toBe(false);
      await vi.advanceTimersByTimeAsync(1000);
      await vi.waitFor(() => expect(FakeSocket.last!.sent).toHaveLength(0));
      FakeSocket.last!.onopen!();
      void c.set({standard: [{name: COM1, value: 119200}]}).catch(() => undefined);
      await vi.waitFor(() => expect(types()).toContain('kuukou_lock_take'));
    });

    it('sends no lock message at all without a lock (the public site, a direct sim)', async () => {
      const c = make();
      c.connect();
      await vi.waitFor(() => expect(FakeSocket.last).not.toBeNull());
      FakeSocket.last!.onopen!();
      const p = c.set({standard: [{name: COM1, value: 119100}]});
      await vi.waitFor(() => expect(types()).toContain('dataref_set_values'));
      answer({type: 'result', req_id: (sentMsg('dataref_set_values') as {req_id: number}).req_id, success: true});
      await vi.advanceTimersByTimeAsync(400);
      await p;
      await expect(c.takeLock(false)).rejects.toThrow();
      c.disconnect();
      expect(FakeSocket.last!.sent.filter((m) => (JSON.parse(m) as {type: string}).type.startsWith('kuukou_'))).toEqual([]);
    });
  });
});
