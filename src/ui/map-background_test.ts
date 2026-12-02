import {describe, expect, it} from 'vitest';
import {asksForToken, defaultBackground, type Background} from './map-background.tsx';

describe('defaultBackground', () => {
  it('is Mapbox outdoors when a token is in effect', () => {
    expect(defaultBackground('pk.x', undefined)).toBe('mapbox-outdoors');
  });
  it('is the MORA shading without a token', () => {
    expect(defaultBackground('', undefined)).toBe('mora');
  });
  it('keeps the viewer\'s remembered choice', () => {
    expect(defaultBackground('pk.x', 'satellite')).toBe('satellite');
    expect(defaultBackground('', 'mapbox-satellite')).toBe('mapbox-satellite');
  });
  it('ignores an unknown remembered value', () => {
    expect(defaultBackground('pk.x', 'bogus' as Background)).toBe('mapbox-outdoors');
    expect(defaultBackground('', 'bogus' as Background)).toBe('mora');
  });
  it('falls through a stale stored \'relief\' to the token-based default', () => {
    expect(defaultBackground('pk.x', 'relief' as Background)).toBe('mapbox-outdoors');
    expect(defaultBackground('', 'relief' as Background)).toBe('mora');
  });
});

describe('asksForToken', () => {
  it('asks only when neither a viewer token nor a built-in token is in effect', () => {
    expect(asksForToken('', false)).toBe(true);
    expect(asksForToken('', true)).toBe(false);
    expect(asksForToken('pk.x', false)).toBe(false);
    expect(asksForToken('pk.x', true)).toBe(false);
  });
});
