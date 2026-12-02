import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {loadLayerOverrides, saveLayerOverrides} from './map-layers.ts';

// A minimal in-memory localStorage, since the tests run under node.
class FakeStorage {
  private store = new Map<string, string>();
  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
}

const KEY = 'koukuuzu.map.layers';
let storage: FakeStorage;
const original = (globalThis as {localStorage?: unknown}).localStorage;

beforeEach(() => {
  storage = new FakeStorage();
  (globalThis as {localStorage?: unknown}).localStorage = storage;
});
afterEach(() => {
  (globalThis as {localStorage?: unknown}).localStorage = original;
});

describe('loadLayerOverrides', () => {
  it('returns all-Auto when nothing is stored', () => {
    expect(loadLayerOverrides()).toEqual({});
  });

  it('reads back valid overrides', () => {
    storage.setItem(KEY, JSON.stringify({vors: 'off', airspace: 'on'}));
    expect(loadLayerOverrides()).toEqual({vors: 'off', airspace: 'on'});
  });

  it('reads back the class A and sector choices', () => {
    storage.setItem(KEY, JSON.stringify({sectors: 'on', classA: 'off'}));
    expect(loadLayerOverrides()).toEqual({sectors: 'on', classA: 'off'});
  });

  it('drops unknown keys and invalid values, and treats auto as unset', () => {
    storage.setItem(KEY, JSON.stringify({vors: 'maybe', bogus: 'on', mora: 'off', airports: 'auto'}));
    expect(loadLayerOverrides()).toEqual({mora: 'off'});
  });

  it('falls back to all-Auto on malformed JSON or a non-object', () => {
    storage.setItem(KEY, 'not json');
    expect(loadLayerOverrides()).toEqual({});
    storage.setItem(KEY, JSON.stringify('a string'));
    expect(loadLayerOverrides()).toEqual({});
    storage.setItem(KEY, JSON.stringify(null));
    expect(loadLayerOverrides()).toEqual({});
  });

  it('falls back to all-Auto when the store throws', () => {
    (globalThis as {localStorage?: unknown}).localStorage = {
      getItem() {
        throw new Error('blocked');
      },
    };
    expect(loadLayerOverrides()).toEqual({});
  });
});

describe('saveLayerOverrides', () => {
  it('round-trips through load', () => {
    saveLayerOverrides({ndbs: 'off', waypoints: 'on'});
    expect(loadLayerOverrides()).toEqual({ndbs: 'off', waypoints: 'on'});
  });

  it('ignores a store that throws', () => {
    (globalThis as {localStorage?: unknown}).localStorage = {
      setItem() {
        throw new Error('full');
      },
    };
    expect(() => saveLayerOverrides({vors: 'off'})).not.toThrow();
  });
});
