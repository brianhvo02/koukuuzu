import {describe, expect, it} from 'vitest';
import {actsAtOnce, formatMhz, isSquawk, isQnh, hpaToInHg, isComFrequency, isNavFrequency, setPayload, tuneLabel, tuneWrites} from './tuning.ts';

const RADIOS = 'sim/cockpit2/radios/actuators';

describe('tuneWrites', () => {
  it('sets a COM standby in kHz', () => {
    expect(tuneWrites({kind: 'com', radio: 1, mhz: 119.1})).toEqual({standard: [{name: `${RADIOS}/com1_standby_frequency_hz_833`, value: 119100}]});
    expect(tuneWrites({kind: 'com', radio: 2, mhz: 128.725})).toEqual({standard: [{name: `${RADIOS}/com2_standby_frequency_hz_833`, value: 128725}]});
  });
  it('sets a NAV standby in tens of kHz, and nothing else', () => {
    expect(tuneWrites({kind: 'nav', radio: 1, mhz: 110.3})).toEqual({standard: [{name: `${RADIOS}/nav1_standby_frequency_hz`, value: 11030}]});
  });
  it('sets a course on its own under both its names, keeping 360 as 0', () => {
    expect(tuneWrites({kind: 'course', radio: 1, courseDeg: 283.6}).standard).toEqual([
      {name: `${RADIOS}/nav1_course_deg_mag_pilot`, value: 284},
      {name: `${RADIOS}/nav1_obs_deg_mag_pilot`, value: 284},
    ]);
    expect(tuneWrites({kind: 'course', radio: 2, courseDeg: 359.7}).standard.map((w) => w.value)).toEqual([0, 0]);
  });
  it('knows which tunes act at once: a course and the altimeter, never a frequency', () => {
    expect(actsAtOnce({kind: 'com', radio: 1, mhz: 119.1})).toBe(false);
    expect(actsAtOnce({kind: 'nav', radio: 1, mhz: 110.3})).toBe(false);
    expect(actsAtOnce({kind: 'course', radio: 1, courseDeg: 100})).toBe(true);
    expect(actsAtOnce({kind: 'altimeter', hpa: 1013})).toBe(true);
  });
  it('sets the altimeter on both sides in inHg, to the hundredth', () => {
    const {standard} = tuneWrites({kind: 'altimeter', hpa: 1013.25});
    expect(standard.map((w) => w.name)).toEqual(['sim/cockpit2/gauges/actuators/barometer_setting_in_hg_pilot', 'sim/cockpit2/gauges/actuators/barometer_setting_in_hg_copilot']);
    expect(standard.map((w) => w.value)).toEqual([29.92, 29.92]);
  });
  it("names the Falcon's own altimeter values, in inHg too", () => {
    expect(tuneWrites({kind: 'altimeter', hpa: 1013.25}).own).toEqual([
      {name: 'aerobask/baro/1/presel', value: 29.92},
      {name: 'aerobask/baro/2/presel', value: 29.92},
    ]);
  });
  it('writes nothing for a pressure that is not a QNH', () => {
    for (const hpa of [29.92, 0, 2000, Number.NaN]) expect(tuneWrites({kind: 'altimeter', hpa})).toEqual({standard: []});
    expect(isQnh(1013)).toBe(true);
    expect(isQnh(849)).toBe(false);
  });
});

describe('squawk', () => {
  it('takes four digits, each 0 to 7', () => {
    for (const ok of ['1200', '7000', '0421', '7777', '0000']) expect(isSquawk(ok)).toBe(true);
    for (const bad of ['', '120', '12000', '1280', '129a', ' 1200', '-123']) expect(isSquawk(bad)).toBe(false);
  });
  it('writes the code as the number its digits spell', () => {
    expect(tuneWrites({kind: 'squawk', code: '4521'})).toEqual({standard: [{name: `${RADIOS}/transponder_code`, value: 4521}]});
    expect(tuneWrites({kind: 'squawk', code: '0421'}).standard[0]!.value).toBe(421);
  });
  it('writes nothing for a code that is not one', () => {
    expect(tuneWrites({kind: 'squawk', code: '1289'})).toEqual({standard: []});
  });
  it('is labelled with its digits and acts at once', () => {
    expect(tuneLabel({kind: 'squawk', code: '0421'})).toBe('squawk 0421');
    expect(actsAtOnce({kind: 'squawk', code: '0421'})).toBe(true);
  });
});

describe('tuneLabel', () => {
  it('names the radio, the side and the value', () => {
    expect(tuneLabel({kind: 'com', radio: 1, mhz: 119.1})).toBe('COM1 standby 119.1');
    expect(tuneLabel({kind: 'nav', radio: 2, mhz: 108.15})).toBe('NAV2 standby 108.15');
    expect(tuneLabel({kind: 'course', radio: 2, courseDeg: 42})).toBe('NAV2 course 042°');
    expect(tuneLabel({kind: 'altimeter', hpa: 1013.25})).toBe('altimeter 1013 hPa (29.92 inHg)');
  });
});

describe('bands', () => {
  it('offers only what a COM radio tunes', () => {
    expect(isComFrequency(118)).toBe(true);
    expect(isComFrequency(136.975)).toBe(true);
    expect(isComFrequency(257.8)).toBe(false);
    expect(isComFrequency(8.891)).toBe(false);
  });
  it('offers only what a NAV radio tunes', () => {
    expect(isNavFrequency(108.1)).toBe(true);
    expect(isNavFrequency(117.95)).toBe(true);
    expect(isNavFrequency(118)).toBe(false);
  });
});

describe('formatMhz', () => {
  it('writes a frequency as charts do', () => {
    expect([119.1, 128.725, 108.15].map(formatMhz)).toEqual(['119.1', '128.725', '108.15']);
  });
});

describe('hpaToInHg', () => {
  it('converts the standard pressure', () => {
    expect(hpaToInHg(1013.25)).toBeCloseTo(29.92, 2);
  });
});

describe('setPayload', () => {
  it('builds a dataref_set_values message', () => {
    expect(setPayload(7, [{id: 31, value: 119100}])).toEqual({req_id: 7, type: 'dataref_set_values', params: {datarefs: [{id: 31, value: 119100}]}});
  });
});
