import {describe, expect, it} from 'vitest';
import {defaultTab, INFO_TAB, orderCategories, tabLabel} from './chart-tabs.ts';

describe('chart tabs', () => {
  it('gives the usual categories their abbreviations', () => {
    expect(tabLabel('APPROACH')).toBe('APP');
    expect(tabLabel('ARRIVAL')).toBe('STAR');
    expect(tabLabel('DEPARTURE')).toBe('SID');
    expect(tabLabel('AIRPORT')).toBe('APT');
    expect(tabLabel('AIRSPACE')).toBe('ASP');
    expect(tabLabel('VFR')).toBe('VFR');
  });

  it('shows an unknown category by its own name, in sentence case', () => {
    expect(tabLabel('NOISE ABATEMENT')).toBe('Noise abatement');
    expect(tabLabel('Other')).toBe('Other');
  });

  it("opens on the open chart's category when the airport has it", () => {
    expect(defaultTab(['AIRSPACE', 'ARRIVAL', 'AIRPORT', 'APPROACH'], 'APPROACH')).toBe('APPROACH');
  });

  it("otherwise opens on the airport's own charts, not whichever category comes first", () => {
    expect(defaultTab(['AIRSPACE', 'ARRIVAL', 'AIRPORT', 'APPROACH'])).toBe('AIRPORT');
    expect(defaultTab(['AIRSPACE', 'ARRIVAL', 'AIRPORT', 'APPROACH'], 'DEPARTURE')).toBe('AIRPORT');
  });

  it('falls back to the first category, then to Info when there are no charts', () => {
    expect(defaultTab(['ARRIVAL', 'APPROACH'])).toBe('ARRIVAL');
    expect(defaultTab([])).toBe(INFO_TAB);
  });
});

describe('chart tab order', () => {
  it('follows the flight: airspace, airport, SID, STAR, approach, then VFR and the rest', () => {
    expect(orderCategories(['APPROACH', 'NOISE ABATEMENT', 'VFR', 'ARRIVAL', 'AIRPORT', 'DEPARTURE', 'AIRSPACE'])).toEqual(['AIRSPACE', 'AIRPORT', 'DEPARTURE', 'ARRIVAL', 'APPROACH', 'VFR', 'NOISE ABATEMENT']);
  });

  it('orders only the tabs that exist, and keeps unknown categories in their given order', () => {
    expect(orderCategories(['APPROACH', 'ZED', 'AIRPORT', 'ALPHA'])).toEqual(['AIRPORT', 'APPROACH', 'ZED', 'ALPHA']);
    expect(orderCategories([])).toEqual([]);
  });
});
