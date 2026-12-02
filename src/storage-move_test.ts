import {describe, expect, it, vi} from 'vitest';
import {MOVE_WAIT_MS, NEW_ORIGIN, OLD_ORIGIN, bringNoticeShown, bringUrl, copyLegacyKeys, dismissBringNotice, decodeMove, encodeMove, importEntries, newKey, runMoves, takeHandOff, type MoveEnv} from './storage-move.ts';

function memory(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, String(v)),
    removeItem: (k) => void data.delete(k),
    clear: () => data.clear(),
  };
}

const env = (over: Partial<MoveEnv> & {storage: Storage}): MoveEnv => ({href: 'https://koukuuzu.pages.dev/', referrer: '', replace: () => undefined, ...over});

describe('newKey', () => {
  it('maps the old prefix, keeps the new one and refuses anything else', () => {
    expect(newKey('kokuzu.theme')).toBe('koukuuzu.theme');
    expect(newKey('koukuuzu.pins')).toBe('koukuuzu.pins');
    expect(newKey('kokuzu.map.layers')).toBe('koukuuzu.map.layers');
    expect(newKey('other.theme')).toBeUndefined();
    expect(newKey('kokuzu.')).toBeUndefined();
    expect(newKey('koukuuzu.moved.site')).toBeUndefined();
    expect(newKey('kokuzu.moved.local')).toBeUndefined();
  });
});

describe('importEntries', () => {
  it('writes only string values under keys the new name does not have yet', () => {
    const s = memory({'koukuuzu.theme': 'dark'});
    expect(importEntries(s, {'kokuzu.theme': 'light', 'kokuzu.notes': '{"KTST":"x"}', 'kokuzu.pins': 3, 'evil.key': 'x'})).toBe(1);
    expect(s.getItem('koukuuzu.theme')).toBe('dark');
    expect(s.getItem('koukuuzu.notes')).toBe('{"KTST":"x"}');
    expect(s.getItem('koukuuzu.pins')).toBeNull();
    expect(s.getItem('evil.key')).toBeNull();
  });

  it('ignores anything that is not a plain object', () => {
    const s = memory();
    expect(importEntries(s, null)).toBe(0);
    expect(importEntries(s, ['kokuzu.theme'])).toBe(0);
    expect(importEntries(s, 'kokuzu.theme')).toBe(0);
  });

  it('skips a key that no longer fits and carries on', () => {
    const s = memory();
    const setItem = s.setItem;
    s.setItem = (k, v) => {
      if (k === 'koukuuzu.ink') throw new DOMException('full', 'QuotaExceededError');
      setItem(k, v);
    };
    expect(importEntries(s, {'kokuzu.ink': 'big', 'kokuzu.theme': 'dark'})).toBe(1);
    expect(s.getItem('koukuuzu.theme')).toBe('dark');
  });
});

describe('copyLegacyKeys', () => {
  it('copies once and leaves the old keys', () => {
    const s = memory({'kokuzu.theme': 'dark', 'kokuzu.flightplan': 'plan', 'unrelated': 'x'});
    expect(copyLegacyKeys(s)).toBe(2);
    expect(s.getItem('koukuuzu.theme')).toBe('dark');
    expect(s.getItem('kokuzu.theme')).toBe('dark');
    expect(s.getItem('koukuuzu.unrelated')).toBeNull();
  });

  it('never brings back something cleared after the first run', () => {
    const s = memory({'kokuzu.flightplan': 'plan'});
    copyLegacyKeys(s);
    s.removeItem('koukuuzu.flightplan');
    expect(copyLegacyKeys(s)).toBe(0);
    expect(s.getItem('koukuuzu.flightplan')).toBeNull();
  });
});

describe('encodeMove and decodeMove', () => {
  it('round-trip any text, kanji and newlines included', () => {
    const keys = {'kokuzu.notes': JSON.stringify({RJTT: '羽田 gate 4\nsquawk 4521'}), 'kokuzu.theme': 'dark'};
    const text = encodeMove(keys);
    expect(text).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeMove(text)).toEqual(keys);
  });

  it('give undefined for anything else, never throwing', () => {
    expect(decodeMove('%%%')).toBeUndefined();
    expect(decodeMove(btoa('not json'))).toBeUndefined();
    expect(decodeMove(btoa(JSON.stringify({v: 2, keys: {}})))).toBeUndefined();
    expect(decodeMove(btoa(JSON.stringify({v: 1, keys: []})))).toBeUndefined();
  });
});

describe('takeHandOff', () => {
  it('takes one hand-off only', () => {
    const s = memory();
    expect(takeHandOff(s, {'kokuzu.theme': 'dark'})).toBe(1);
    s.removeItem('koukuuzu.theme');
    expect(takeHandOff(s, {'kokuzu.theme': 'dark'})).toBe(0);
    expect(s.getItem('koukuuzu.theme')).toBeNull();
  });
});

describe('runMoves', () => {
  const fragment = (keys: Record<string, string>): string => `https://koukuuzu.pages.dev/?plan=abc#move=${encodeMove(keys)}`;

  it('takes the fragment from the old site and takes it out of the address, query kept', async () => {
    const s = memory();
    const replace = vi.fn();
    await runMoves(env({storage: s, href: fragment({'kokuzu.theme': 'dark'}), referrer: `${OLD_ORIGIN}/`, replace}));
    expect(s.getItem('koukuuzu.theme')).toBe('dark');
    expect(replace).toHaveBeenCalledWith('/?plan=abc');
  });

  it('refuses a fragment from any other site, but still takes it out of the address', async () => {
    const s = memory();
    const replace = vi.fn();
    await runMoves(env({storage: s, href: fragment({'kokuzu.sim.host': 'evil.example'}), referrer: 'https://evil.example/', replace}));
    expect(s.getItem('koukuuzu.sim.host')).toBeNull();
    expect(replace).toHaveBeenCalledWith('/?plan=abc');
  });

  it('leaves an address without a hand-off alone, and copies the old keys once, dropping the old caches', async () => {
    const s = memory({'kokuzu.pins': '[]'});
    const replace = vi.fn();
    const dropOldCaches = vi.fn();
    await runMoves(env({storage: s, href: 'https://host/koukuuzu/#x', replace, dropOldCaches}));
    await runMoves(env({storage: s, href: 'https://host/koukuuzu/#x', replace, dropOldCaches}));
    expect(replace).not.toHaveBeenCalled();
    expect(s.getItem('koukuuzu.pins')).toBe('[]');
    expect(dropOldCaches).toHaveBeenCalledTimes(1);
  });

  it('in a tab the old site opened, asks for the data and takes it only from the old site', async () => {
    const s = memory();
    let handler: ((e: {origin: string; data: unknown}) => void) | undefined;
    const stop = vi.fn();
    const opener = {postMessage: vi.fn(() => {
      handler!({origin: 'https://evil.example', data: {type: 'koukuuzu-move', keys: {'kokuzu.theme': 'light'}}});
      handler!({origin: OLD_ORIGIN, data: {type: 'other'}});
      handler!({origin: OLD_ORIGIN, data: {type: 'koukuuzu-move', keys: {'kokuzu.ink': 'strokes'}}});
    })};
    const replace = vi.fn();
    await runMoves(env({storage: s, href: 'https://koukuuzu.pages.dev/?move=wait&plan=abc', replace, opener, listen: (h) => ((handler = h), stop), setTimeout: () => undefined}));
    expect(opener.postMessage).toHaveBeenCalledWith({type: 'koukuuzu-move-ready'}, OLD_ORIGIN);
    expect(s.getItem('koukuuzu.ink')).toBe('strokes');
    expect(s.getItem('koukuuzu.theme')).toBeNull();
    expect(stop).toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith('/?plan=abc');
  });

  it('starts without the data when it never comes', async () => {
    const s = memory();
    let fire: (() => void) | undefined;
    const done = runMoves(env({storage: s, href: 'https://koukuuzu.pages.dev/?move=wait', opener: {postMessage: () => undefined}, listen: () => () => undefined, setTimeout: (run, ms) => {
      expect(ms).toBe(MOVE_WAIT_MS);
      fire = run;
    }}));
    fire!();
    await expect(done).resolves.toBeUndefined();
  });
});

describe('the offer to bring the old data over', () => {
  it('shows on the new site only, until a hand-off has come (even an empty one) or it is dismissed', () => {
    const s = memory();
    expect(bringNoticeShown(s, NEW_ORIGIN)).toBe(true);
    expect(bringNoticeShown(s, 'http://localhost:5173')).toBe(false);
    expect(bringNoticeShown(s, 'https://host.example')).toBe(false);
    takeHandOff(s, {});
    expect(bringNoticeShown(s, NEW_ORIGIN)).toBe(false);
    const t = memory();
    dismissBringNotice(t);
    expect(bringNoticeShown(t, NEW_ORIGIN)).toBe(false);
  });

  it('links the old address for the same path and query', () => {
    expect(bringUrl({pathname: '/', search: '?plan=abc'})).toBe(`${OLD_ORIGIN}/?plan=abc`);
  });

  it('cannot be planted or cleared by a hand-off', () => {
    const s = memory();
    takeHandOff(s, {'kokuzu.moved.notice': '1', 'koukuuzu.moved.notice': '1'});
    expect(s.getItem('koukuuzu.moved.notice')).toBeNull();
  });
});
