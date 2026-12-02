import {describe, expect, it} from 'vitest';
import {chooseCycle, parseCycleXml} from './cycle.ts';

describe('parseCycleXml', () => {
  it('reads the effective and expiry dates and the cycle number', () => {
    const xml = '<?xml version="1.0"?>\r\n<J3N>\r\n  <Effective>20261029</Effective>\r\n  <Expiration>20261125</Expiration>\r\n  <DataCycle>11</DataCycle>\r\n  <DataCycleYear>2026</DataCycleYear>\r\n</J3N>';
    expect(parseCycleXml(xml)).toEqual({effective: '2026-10-29', expires: '2026-11-25', cycle: '2611'});
  });

  it('is undefined for something else', () => {
    expect(parseCycleXml('<html/>')).toBeUndefined();
  });
});

describe('chooseCycle', () => {
  const oct = {effective: '2026-10-01', expires: '2026-10-28', cycle: '2610'};
  const nov = {effective: '2026-10-29', expires: '2026-11-25', cycle: '2611'};
  const apr = {effective: '2026-04-16', expires: '2026-05-13', cycle: '2604'};

  it('takes the cycle in effect today', () => {
    expect(chooseCycle([oct, nov, apr], '2026-11-15')).toBe(nov);
    expect(chooseCycle([oct, nov, apr], '2026-10-10')).toBe(oct);
  });

  it('when none is in effect, the newest one that has started; else the newest', () => {
    expect(chooseCycle([oct, nov, apr], '2027-01-01')).toBe(nov);
    expect(chooseCycle([oct, nov], '2026-01-01')).toBe(nov);
  });

  it('nothing to choose from is undefined', () => {
    expect(chooseCycle([], '2026-11-15')).toBeUndefined();
  });
});
