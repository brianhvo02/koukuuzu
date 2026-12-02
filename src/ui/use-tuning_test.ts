import {describe, expect, it} from 'vitest';
import {controlLine, parseRadio, takeoverText, tuneNote} from './use-tuning.ts';

describe('parseRadio', () => {
  it('reads the remembered radio set, defaulting to the first', () => {
    expect(parseRadio('2')).toBe(2);
    expect(parseRadio('1')).toBe(1);
    expect(parseRadio(null)).toBe(1);
    expect(parseRadio('3')).toBe(1);
  });
});

describe('tuneNote', () => {
  it('confirms what was set', () => {
    expect(tuneNote({kind: 'com', radio: 1, mhz: 119.1})).toEqual({about: 'radio', ok: true, text: 'Set COM1 standby 119.1.'});
    expect(tuneNote({kind: 'altimeter', hpa: 1013.25})).toEqual({about: 'altimeter', ok: true, text: 'Set altimeter 1013 hPa (29.92 inHg).'});
  });
  it('says what could not be set, and why', () => {
    expect(tuneNote({kind: 'nav', radio: 2, mhz: 110.3}, 'The sim did not answer.')).toEqual({about: 'radio', ok: false, text: "Couldn't set NAV2 standby 110.3. The sim did not answer."});
  });
});

describe('controlLine', () => {
  it('says nothing without news, and what happened otherwise', () => {
    expect(controlLine(null)).toBeNull();
    expect(controlLine({state: 'held'})).toEqual({text: 'You have sim control', caution: false});
    expect(controlLine({state: 'lost', to: {app: 'kouro', device: 'Laptop'}})).toEqual({text: 'Another device is tuning', caution: true});
    expect(controlLine({state: 'lost', to: null})).toEqual({text: 'Sim control timed out', caution: true});
  });
});

describe('takeoverText', () => {
  it('names the holder', () => {
    expect(takeoverText({app: 'kouro', device: 'Laptop'})).toBe('Kouro on Laptop has sim control. Take it?');
    expect(takeoverText(undefined)).toBe('Another device has sim control. Take it?');
  });
});
