import {describe, expect, it} from 'vitest';
import {formatMeasuredNm, measureText} from './measure.ts';

describe('measureText', () => {
  it('gives the distance and the true bearing', () => {
    // One degree of latitude is 60 NM, due north.
    expect(measureText({from: {lat: 37, lon: -122}, to: {lat: 38, lon: -122}})).toBe('60.0 NM, 000° true');
    expect(measureText({from: {lat: 38, lon: -122}, to: {lat: 37, lon: -122}})).toBe('60.0 NM, 180° true');
  });
  it('reads east and west along the equator', () => {
    expect(measureText({from: {lat: 0, lon: 10}, to: {lat: 0, lon: 11}})).toBe('60.0 NM, 090° true');
    expect(measureText({from: {lat: 0, lon: 11}, to: {lat: 0, lon: 10}})).toBe('60.0 NM, 270° true');
  });
  it('reads an ocean crossing as its great-circle length', () => {
    expect(measureText({from: {lat: 40.6413, lon: -73.7781}, to: {lat: 51.47, lon: -0.4543}})).toMatch(/^299\d NM, 051° true$/);
  });
  it('has no bearing for no length', () => {
    expect(measureText({from: {lat: 37, lon: -122}, to: {lat: 37, lon: -122}})).toBe('0.0 NM');
  });
});

describe('formatMeasuredNm', () => {
  it('drops the tenth at 100 NM', () => {
    expect(formatMeasuredNm(4.26)).toBe('4.3');
    expect(formatMeasuredNm(99.94)).toBe('99.9');
    expect(formatMeasuredNm(99.96)).toBe('100');
    expect(formatMeasuredNm(1234.4)).toBe('1234');
  });
});
