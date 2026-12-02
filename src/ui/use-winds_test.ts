import {describe, expect, it} from 'vitest';
import {HOUR_MS, NOW, RUN_12Z, fakeDecode, server} from 'kyouyuu/gfs/fake-gfs';
import {createGfsFields, type WindField} from 'kyouyuu/gfs/fields';
import {OFF_STATE, createWindsLoader, type WindsState} from './use-winds.ts';

// The repo has no React hook-test harness (node env, no renderer), so the hook's fetch/clear/guard
// logic is the pure createWindsLoader, tested here; useWinds is a thin wrapper over it.
const T = RUN_12Z + 3 * HOUR_MS;

function setup() {
  const s = server();
  const gfs = createGfsFields(s.fetch as typeof fetch, () => NOW, fakeDecode);
  const states: WindsState[] = [];
  const loader = createWindsLoader(gfs, (st) => states.push(st));
  const last = () => states[states.length - 1];
  const settle = () => new Promise((r) => setTimeout(r, 20));
  return {s, gfs, states, loader, last, settle};
}

describe('createWindsLoader', () => {
  it('does not fetch while off', async () => {
    const {s, loader, last, settle} = setup();
    loader.load(false, 250, T);
    await settle();
    expect(last()).toEqual(OFF_STATE);
    expect(s.fetch).not.toHaveBeenCalled();
  });

  it('loads once on, clearing first, then ready with a field', async () => {
    const {s, loader, states, last, settle} = setup();
    loader.load(true, 250, T);
    expect(last()).toEqual({field: undefined, status: 'loading'});
    await settle();
    expect(last()?.status).toBe('ready');
    expect(last()?.field?.validMs).toBe(T);
    expect(last()?.level).toBe(250);
    expect(states.length).toBe(2);
    expect(s.log.length).toBe(2); // one index + one range
  });

  it('clears on a level change and drops a stale earlier reply', async () => {
    const {gfs, loader, last, settle} = setup();
    const real = gfs.windField.bind(gfs);
    const resolvers: Array<(f: WindField | undefined) => void> = [];
    // Hold the first reply open so it arrives after the second request began.
    let n = 0;
    gfs.windField = (hpa, ms) => (n++ === 0 ? new Promise((res) => resolvers.push(res)) : real(hpa, ms));
    loader.load(true, 250, T);
    loader.load(true, 300, T);
    expect(last()).toEqual({field: undefined, status: 'loading'});
    await settle();
    const newer = last();
    expect(newer?.status).toBe('ready');
    resolvers[0]?.(await real(250, T));
    await settle();
    expect(last()).toBe(newer);
  });

  it('is unavailable (no throw) for a level the server lacks', async () => {
    const {loader, last, settle} = setup();
    loader.load(true, 150, T);
    await settle();
    expect(last()).toEqual({field: undefined, status: 'unavailable'});
  });

  it('turning off clears, drops an in-flight reply and fetches nothing more', async () => {
    const {s, loader, last, settle} = setup();
    loader.load(true, 250, T);
    await settle();
    expect(last()?.status).toBe('ready');
    const calls = s.fetch.mock.calls.length;
    loader.load(true, 300, T);
    loader.load(false, 300, T);
    await settle();
    expect(last()).toEqual(OFF_STATE);
    // Only the already-started 300 hPa request may have hit the network; off itself fetched nothing.
    const after = s.fetch.mock.calls.length;
    loader.load(false, 250, T);
    await settle();
    expect(s.fetch.mock.calls.length).toBe(after);
    expect(after).toBeGreaterThanOrEqual(calls);
  });
});

describe('createWindsLoader with an injected fields source', () => {
  it('uses the injected windField and publishes its field', async () => {
    const field = {runMs: 1, forecastHour: 0, validMs: 2, nx: 1, ny: 1, u: new Float32Array(1), v: new Float32Array(1)} as WindField;
    const calls: Array<[number, number]> = [];
    const states: WindsState[] = [];
    const loader = createWindsLoader({windField: async (h, t) => (calls.push([h, t]), field)}, (st) => states.push(st));
    loader.load(true, 250, 5);
    await new Promise((r) => setTimeout(r, 5));
    expect(calls).toEqual([[250, 5]]);
    expect(states[states.length - 1]).toEqual({field, status: 'ready', level: 250});
  });
});
