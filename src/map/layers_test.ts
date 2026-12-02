import {describe, expect, it} from 'vitest';
import {detailAt} from './detail.ts';
import {effectiveShow, FLOORS, floorSuppressed} from './layers.ts';
import type {LayerOverrides} from './layers.ts';

const show = (px: number, o: LayerOverrides) => effectiveShow(detailAt(px), o, px);

describe('effectiveShow', () => {
  it('Auto leaves detailAt unchanged and shows FIRs', () => {
    for (const px of [0.05, 2, 5, 40]) {
      expect(show(px, {})).toEqual({...detailAt(px), firs: true, classA: false, sectors: false, msa: false});
      expect(show(px, {vors: 'auto', obstacles: 'auto'})).toEqual({...detailAt(px), firs: true, classA: false, sectors: false, msa: false});
    }
  });

  it('is the same either side of the procedure label zooms (6 and 20 px a mile), so crossing them reloads nothing', () => {
    expect(show(5.9, {})).toEqual(show(6, {}));
    expect(show(19.9, {})).toEqual(show(20, {}));
  });

  it('class A and ATC sectors are off in Auto and on only when asked', () => {
    expect(show(5, {}).classA).toBe(false);
    expect(show(5, {}).sectors).toBe(false);
    expect(show(5, {classA: 'on'}).classA).toBe(true);
    expect(show(5, {sectors: 'on'}).sectors).toBe(true);
    expect(show(5, {classA: 'off'}).classA).toBe(false);
  });

  it('Off hides and On shows a light layer', () => {
    expect(show(5, {vors: 'off'}).vors).toBe(false);
    expect(detailAt(2).airspace).toBe(false);
    expect(show(2, {airspace: 'on'}).airspace).toBe(true);
  });

  it('force-On of a heavy layer waits for its floor', () => {
    const floor = FLOORS.waypoints!;
    expect(detailAt(floor - 0.01).waypoints).toBe(false);
    expect(show(floor - 0.01, {waypoints: 'on'}).waypoints).toBe(false);
    expect(detailAt(floor + 0.5).waypoints).toBe(false);
    expect(show(floor + 0.5, {waypoints: 'on'}).waypoints).toBe(true);
    expect(show(floor - 0.01, {waypoints: 'off'}).waypoints).toBe(false);
  });

  it('airports and airways are floored too', () => {
    const below = Math.min(FLOORS.airports!, FLOORS.airways!) - 0.01;
    expect(show(below, {airports: 'on', airways: 'on'})).toMatchObject({allAirports: false, airways: false});
    const above = Math.max(FLOORS.airports!, FLOORS.airways!);
    expect(show(above, {airports: 'off', airways: 'off'})).toMatchObject({allAirports: false, airways: false});
  });

  it('obstacles: Off is Infinity, On is one band lower, floored', () => {
    expect(show(5, {obstacles: 'off'}).obstacleAgl).toBe(Infinity);
    expect(detailAt(5).obstacleAgl).toBe(400);
    expect(show(5, {obstacles: 'on'}).obstacleAgl).toBe(200);
    expect(show(40, {obstacles: 'on'}).obstacleAgl).toBe(100);
    expect(show(FLOORS.obstacles!, {obstacles: 'on'}).obstacleAgl).toBeLessThan(Infinity);
    expect(show(FLOORS.obstacles! - 0.01, {obstacles: 'on'}).obstacleAgl).toBe(Infinity);
  });

  it('MSA is off in Auto and on only when asked', () => {
    expect(show(5, {}).msa).toBe(false);
    expect(show(5, {msa: 'on'}).msa).toBe(true);
    expect(show(5, {msa: 'off'}).msa).toBe(false);
  });

  it('FIRs can be turned off', () => {
    expect(show(5, {firs: 'off'}).firs).toBe(false);
    expect(show(5, {firs: 'on'}).firs).toBe(true);
  });

  it('ignores the mora override', () => {
    expect(show(5, {mora: 'on'})).toEqual({...detailAt(5), firs: true, classA: false, sectors: false, msa: false});
    expect('mora' in show(5, {mora: 'on'})).toBe(false);
  });
});

describe('floorSuppressed', () => {
  it('is true below a floored layer\'s floor only', () => {
    expect(floorSuppressed('waypoints', FLOORS.waypoints! - 0.01)).toBe(true);
    expect(floorSuppressed('waypoints', FLOORS.waypoints!)).toBe(false);
    for (const px of [0.01, 5, 100]) expect(floorSuppressed('vors', px)).toBe(false);
  });
});
