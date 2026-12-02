import {describe, expect, it} from 'vitest';
import {coverName, parseSimWeather, type SimWxIds} from './sim-weather.ts';

const ids: SimWxIds = {windDir: 1, windMs: 2, agl: 3, visibility: 4, temp: 5, dew: 6, qnh: 7, cloudCover: 8, cloudBase: 9, layerWindDir: 10, layerWindKt: 11, layerTemp: 12};

describe('parseSimWeather', () => {
  it('on the ground with no surface layer: the wind at the aircraft (m/s to kt) and everything in its own units', () => {
    const wx = parseSimWeather({1: 280, 2: 9.26, 3: 0, 4: 40, 5: 12.5, 6: [8, 6, 4], 7: 101325, 8: [0.2, 0.7, 0], 9: [914.4, 2438.4, 7315.2], 10: [0, 0], 11: [-1, -1]}, ids)!;
    expect(wx.wind!.dirDeg).toBe(280);
    expect(wx.wind!.kt).toBeCloseTo(18, 1);
    expect(wx.aglFt).toBe(0);
    expect(wx.visibilitySm).toBe(40);
    expect(wx.tempC).toBe(12.5);
    // The dewpoint arrives per altitude layer; the first is the surface.
    expect(wx.dewC).toBe(8);
    expect(wx.qnhHpa).toBeCloseTo(1013.25);
    expect(wx.clouds).toEqual([
      {cover: 'FEW', baseFtMsl: 3000},
      {cover: 'BKN', baseFtMsl: 8000},
    ]);
  });

  it("at any height, the surface layer's wind and temperature are used when the sim fills them in", () => {
    // 5,000 m up, the wind at the aircraft is 60 m/s from 250°, but the surface layer says 190° at 12 kt and 15 °C.
    const wx = parseSimWeather({1: 250, 2: 60, 3: 5000, 5: -20, 10: [190, 220, 250], 11: [12, 30, 90], 12: [15, 8, -20]}, ids)!;
    expect(wx.wind).toEqual({dirDeg: 190, kt: 12});
    expect(wx.tempC).toBe(15);
  });

  it('high up with no surface layer there is no surface wind or temperature to give: the wind aloft is not passed off as one', () => {
    const wx = parseSimWeather({1: 250, 2: 60, 3: 5000, 5: -20, 7: 101325, 10: [0], 11: [-1]}, ids)!;
    expect(wx.wind).toBeUndefined();
    expect(wx.tempC).toBeUndefined();
    expect(wx.qnhHpa).toBeCloseTo(1013.25);
  });

  it('just below 1,000 ft the wind at the aircraft still stands in; just above it does not', () => {
    expect(parseSimWeather({1: 90, 2: 5, 3: 300}, ids)!.wind).toBeDefined();
    expect(parseSimWeather({1: 90, 2: 5, 3: 310}, ids)!.wind).toBeUndefined();
  });

  it("is null until the aircraft's height is known", () => {
    expect(parseSimWeather({}, ids)).toBeNull();
    expect(parseSimWeather({1: 280, 2: 5}, ids)).toBeNull();
    expect(parseSimWeather({1: 280, 2: 5, 3: 10}, {windDir: 1, windMs: 2})).toBeNull();
  });

  it('ignores values that are not numbers', () => {
    expect(parseSimWeather({3: 'x'}, ids)).toBeNull();
    expect(parseSimWeather({1: 'x', 2: 5, 3: 0, 4: null, 7: 0, 8: ['a'], 9: [100]}, ids)).toEqual({aglFt: 0, clouds: []});
  });
});

describe('coverName', () => {
  it('names a layer as a METAR would, from a fraction or a percentage', () => {
    expect(coverName(0)).toBeUndefined();
    expect(coverName(0.2)).toBe('FEW');
    expect(coverName(0.45)).toBe('SCT');
    expect(coverName(0.75)).toBe('BKN');
    expect(coverName(1)).toBe('OVC');
    expect(coverName(45)).toBe('SCT');
    expect(coverName(100)).toBe('OVC');
  });
});
