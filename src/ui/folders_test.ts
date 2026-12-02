import {describe, expect, it} from 'vitest';
import {features, keptView, liveSim, shownView, type FolderState} from './folders.ts';

const state = (jeppesen: FolderState['jeppesen'], xplane: FolderState['xplane']): FolderState => ({jeppesen, xplane});

describe('features', () => {
  it('gives nothing with neither folder open', () => {
    expect(features(state('none', 'none'))).toEqual({charts: false, sim: false, map: false});
  });
  it('gives the charts and the map with the Jeppesen folder only', () => {
    expect(features(state('open', 'none'))).toEqual({charts: true, sim: false, map: true});
  });
  it('gives the sim and the map with the X-Plane folder only', () => {
    expect(features(state('none', 'open'))).toEqual({charts: false, sim: true, map: true});
  });
  it('gives everything with both folders open', () => {
    expect(features(state('open', 'open'))).toEqual({charts: true, sim: true, map: true});
  });
  it('counts a folder still opening as not open', () => {
    expect(features(state('opening', 'opening'))).toEqual({charts: false, sim: false, map: false});
  });
});

describe('liveSim', () => {
  it('needs the X-Plane folder, unless the page is served by a Kuukou server', () => {
    expect(liveSim(state('open', 'none'), false)).toBe(false);
    expect(liveSim(state('open', 'open'), false)).toBe(true);
    expect(liveSim(state('open', 'none'), true)).toBe(true);
    expect(liveSim(state('none', 'none'), true)).toBe(true);
  });
});

describe('shownView', () => {
  const only = (charts: boolean, sim: boolean) => ({charts, sim});
  it('shows the map in place of Charts without the Jeppesen folder, and of Brief without the X-Plane folder or a briefing', () => {
    expect(shownView('charts', only(false, true), false)).toBe('map');
    expect(shownView('brief', only(true, false), true)).toBe('map');
    expect(shownView('brief', only(true, true), false)).toBe('map');
    expect(shownView('brief', only(true, true), true)).toBe('brief');
    expect(shownView('charts', only(true, false), false)).toBe('charts');
  });
});

describe('keptView', () => {
  it('keeps the chosen view while the remembered folders are still opening, whichever opens first', () => {
    // X-Plane open, Jeppesen still opening: Map is shown, but Charts stays the choice.
    expect(keptView('charts', state('opening', 'open'), false, false)).toBe('charts');
    expect(keptView('charts', state('none', 'open'), false, false)).toBe('charts');
  });
  it('once started, makes the shown view the choice, so it stays when the folder comes back', () => {
    expect(keptView('charts', state('none', 'open'), false, true)).toBe('map');
    expect(keptView('charts', state('open', 'open'), false, true)).toBe('charts');
  });
  it('leaves the choice alone with no folder open (the start screen)', () => {
    expect(keptView('charts', state('none', 'none'), false, true)).toBe('charts');
  });
});
