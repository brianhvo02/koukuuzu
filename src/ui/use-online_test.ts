import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {VatspyData} from '../online/vatspy.ts';
import {askedTooSoon, clockMs, createPoller, createVatspyLoader, failedOnResume, NO_AIRCRAFT, onlineStatus, shouldPoll, shownAircraft, VATSPY_RETRY_MS} from './use-online.ts';

const base = {traffic: false, atc: false, enabled: true, visible: true, map: false, info: false};

describe('shouldPoll', () => {
  it('polls for traffic while visible and the map is on screen', () => expect(shouldPoll({...base, traffic: true, map: true})).toBe(true));
  it('does not poll when the page is hidden', () => expect(shouldPoll({...base, traffic: true, map: true, visible: false})).toBe(false));
  it('polls for ATC when only the Info list is on screen', () => expect(shouldPoll({...base, atc: true, info: true})).toBe(true));
  it('does not poll for traffic when only the Info list is on screen', () => expect(shouldPoll({...base, traffic: true, info: true})).toBe(false));
  it('does not poll when not enabled', () => expect(shouldPoll({...base, traffic: true, map: true, enabled: false})).toBe(false));
  it('does not poll with both switches off', () => expect(shouldPoll({...base, map: true, info: true})).toBe(false));
});

describe('createPoller', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it('asks at once on start and then every interval', () => {
    const ask = vi.fn();
    const p = createPoller({ask, intervalMs: 15_000});
    p.start();
    expect(ask).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(30_000);
    expect(ask).toHaveBeenCalledTimes(3);
  });
  it('start while started is a no-op', () => {
    const ask = vi.fn();
    const p = createPoller({ask, intervalMs: 15_000});
    p.start();
    p.start();
    expect(ask).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(15_000);
    expect(ask).toHaveBeenCalledTimes(2);
  });
  it('stop then start asks at once again and runs one interval', () => {
    const ask = vi.fn();
    const p = createPoller({ask, intervalMs: 15_000});
    p.start(); // t=0
    vi.advanceTimersByTime(10_000);
    p.stop();
    vi.advanceTimersByTime(10_000);
    p.start(); // t=20
    vi.advanceTimersByTime(25_000); // to t=45: asks at 20 and 35 only; a second interval would add more
    expect(ask).toHaveBeenCalledTimes(3);
  });
  it('stop halts asking', () => {
    const ask = vi.fn();
    const p = createPoller({ask, intervalMs: 15_000});
    p.start();
    p.stop();
    vi.advanceTimersByTime(60_000);
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

describe('onlineStatus', () => {
  const now = 1_000_000;
  it('is off when inactive', () => expect(onlineStatus({active: false, failed: false, now})).toBe('off'));
  it('is loading before any answer or failure', () => expect(onlineStatus({active: true, failed: false, now})).toBe('loading'));
  it('is unavailable after a failure with no answer', () => expect(onlineStatus({active: true, failed: true, now})).toBe('unavailable'));
  it('is ready with a fresh answer', () => expect(onlineStatus({active: true, answerReceivedAt: now - 10_000, failed: false, now})).toBe('ready'));
  it('is stale after a failed refresh even when the answer is fresh', () => expect(onlineStatus({active: true, answerReceivedAt: now - 10_000, failed: true, now})).toBe('stale'));
  it('is stale when the answer is over 2 min old', () => expect(onlineStatus({active: true, answerReceivedAt: now - 130_000, failed: false, now})).toBe('stale'));
  it('is unavailable at 5 min', () => expect(onlineStatus({active: true, answerReceivedAt: now - 300_000, failed: false, now})).toBe('unavailable'));
});

describe('clockMs', () => {
  it('ticks every second with traffic on and once a poll with only ATC', () => {
    expect(clockMs(true)).toBe(1000);
    expect(clockMs(false)).toBe(15_000);
  });
});

describe('failedOnResume', () => {
  const now = 1_000_000;
  it('clears a failure when there is no answer, so resuming reads as loading', () => expect(failedOnResume(true, undefined, now)).toBe(false));
  it('clears it once the answer has gone', () => expect(failedOnResume(true, now - 300_000, now)).toBe(false));
  it('keeps a failure beside a held answer, and no failure stays none', () => {
    expect(failedOnResume(true, now - 10_000, now)).toBe(true);
    expect(failedOnResume(false, now - 10_000, now)).toBe(false);
  });
});

describe('askedTooSoon', () => {
  it('lets the first ask through', () => expect(askedTooSoon(undefined, 5)).toBe(false));
  it('skips a re-ask a few seconds later', () => expect(askedTooSoon(0, 5_000)).toBe(true));
  it('lets a tick that fires 1 ms early through', () => expect(askedTooSoon(0, 14_999)).toBe(false));
  it('lets a clock that went backwards through', () => expect(askedTooSoon(10_000, 5_000)).toBe(false));
});

describe('shownAircraft', () => {
  const t0 = 1_000_000;
  const answer = {receivedAt: t0, snapshot: {network: 'vatsim' as const, at: t0, aircraft: [{callsign: 'TST1', lat: 40, lon: -73, altitudeFt: 35_000, groundspeedKt: 360, headingDeg: 90}], stations: []}};

  it('is the one shared empty list while off, before an answer and once the answer is gone, so the map has nothing new to redraw', () => {
    expect(shownAircraft({on: false, answer, now: t0})).toBe(NO_AIRCRAFT);
    expect(shownAircraft({on: true, now: t0})).toBe(NO_AIRCRAFT);
    expect(shownAircraft({on: true, answer, now: t0 + 300_000})).toBe(NO_AIRCRAFT);
    expect(NO_AIRCRAFT).toEqual([]);
  });

  it('glides each aircraft to now and leaves out the own one', () => {
    const [a] = shownAircraft({on: true, answer, now: t0 + 10_000});
    expect(a!.lon).toBeGreaterThan(-73);
    expect(shownAircraft({on: true, answer, now: t0, own: {lat: 40, lon: -73, altitudeFt: 35_100}})).toEqual([]);
  });
});

describe('createVatspyLoader', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const DATA: VatspyData = {airports: [], firs: [], uirs: [], boundaries: new Map()};
  /** A loader whose loads answer from `answers` in turn (undefined = failed). */
  function setup(answers: (VatspyData | undefined | 'throw')[]) {
    const states: string[] = [];
    let loads = 0;
    const loader = createVatspyLoader({
      load: () => {
        const a = answers[loads++];
        return a === 'throw' ? Promise.reject(new Error('down')) : Promise.resolve(a);
      },
      retryMs: VATSPY_RETRY_MS,
      onState: (state) => void states.push(state),
    });
    return {loader, states, loads: () => loads};
  }

  it('loads once when wanted and keeps what it got', async () => {
    const t = setup([DATA]);
    t.loader.want(true);
    await vi.advanceTimersByTimeAsync(0);
    t.loader.want(false);
    t.loader.want(true);
    await vi.advanceTimersByTimeAsync(VATSPY_RETRY_MS * 2);
    expect(t.loads()).toBe(1);
    expect(t.states).toEqual(['loading', 'ready']);
  });

  it('tries a failed load again after 5 minutes while still wanted', async () => {
    const t = setup(['throw', DATA]);
    t.loader.want(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.states).toEqual(['loading', 'unavailable']);
    await vi.advanceTimersByTimeAsync(VATSPY_RETRY_MS - 1);
    expect(t.loads()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.loads()).toBe(2);
    expect(t.states).toEqual(['loading', 'unavailable', 'loading', 'ready']);
  });

  it('tries a failed load again on the next switch-on, and not while off', async () => {
    const t = setup([undefined, DATA]);
    t.loader.want(true);
    await vi.advanceTimersByTimeAsync(0);
    t.loader.want(false);
    await vi.advanceTimersByTimeAsync(VATSPY_RETRY_MS * 2);
    expect(t.loads()).toBe(1);
    t.loader.want(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.loads()).toBe(2);
    expect(t.states.at(-1)).toBe('ready');
  });
});
