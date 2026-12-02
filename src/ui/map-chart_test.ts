import {afterEach, describe, expect, it, vi} from 'vitest';
import {loadChart, saveChart} from './map-chart.ts';

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k), clear: () => m.clear(), key: () => null, get length() { return m.size; }};
}

describe('the remembered enroute chart', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('is Auto with nothing stored, and what was saved after', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    expect(loadChart()).toBe('auto');
    saveChart('ifr-low');
    expect(loadChart()).toBe('ifr-low');
    localStorage.setItem('koukuuzu.map.chart', 'nonsense');
    expect(loadChart()).toBe('auto');
  });
  it('is Auto when storage can\'t be read, and a save that fails is ignored', () => {
    vi.stubGlobal('localStorage', {getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }});
    expect(loadChart()).toBe('auto');
    expect(() => saveChart('vfr')).not.toThrow();
  });
});
