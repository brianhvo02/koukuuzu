import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {forgetSimbriefId, loadSimbriefId, saveSimbriefId} from './simbrief-id.ts';

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('simbrief id', () => {
  it('is empty when nothing is saved', () => {
    expect(loadSimbriefId()).toBe('');
  });
  it('round-trips', () => {
    saveSimbriefId('681728');
    expect(loadSimbriefId()).toBe('681728');
  });
  it('forgets', () => {
    saveSimbriefId('681728');
    forgetSimbriefId();
    expect(loadSimbriefId()).toBe('');
  });
  it('survives storage that throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    });
    expect(loadSimbriefId()).toBe('');
    expect(() => saveSimbriefId('x')).not.toThrow();
    expect(() => forgetSimbriefId()).not.toThrow();
  });
});
