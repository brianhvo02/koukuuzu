import {describe, expect, it} from 'vitest';
import type {ProcedureFix, ProcedureView} from '../worker/api.ts';
import {profileOf} from './profile.ts';

// A synthetic approach on the equator, due east to a threshold at the origin: 1 NM is 1/60 degree of longitude.
const nm = (n: number) => -n / 60;
const fix = (ident: string, at: number, extra: Partial<ProcedureFix> = {}): ProcedureFix => ({ident, lat: 0, lon: nm(at), role: null, flyOver: false, toThresholdNm: at, ...extra});
const piece = (...ats: number[]) => ({points: ats.map((a) => ({lat: 0, lon: nm(a)})), dashed: false, missed: false});
const iaf = fix('ZAXAA', 15, {role: 'IAF', alt: {kind: 'at-or-above', ft: 4000}});
const faf = fix('ZAXFA', 5, {role: 'FAF', alt: {kind: 'at', ft: 2000}, glideSlopeFt: 1700});
const rw = fix('RW28', 0);
const route = (part: 'transition' | 'final' | 'missed', transition: string, points: ProcedureFix[], pieces: ReturnType<typeof piece>[], gap = false) => ({transition, runwayTransition: '', part, points, pieces, holds: [], gap}) as unknown as ProcedureView['routes'][number];
const view = (over: Partial<ProcedureView> = {}, routes = [route('transition', 'ZAXAA', [iaf, faf], [piece(15, 5)]), route('final', '', [faf, rw], [piece(5, 0)]), route('missed', '', [fix('MISS', -3)], [{...piece(0, -3), missed: true}])]) => ({kind: 'APPROACH', name: 'I28', routes, final: {verticalAngleDeg: 3, threshold: {lat: 0, lon: 0, elevationFt: 100}}, source: 'cifp', ...over}) as unknown as ProcedureView;

describe('profileOf', () => {
  it('lists the chosen transition and the final by distance to the threshold, each fix once', () => {
    expect(profileOf(view(), 'ZAXAA').fixes).toEqual([
      {ident: 'ZAXAA', nm: 15, alt: {kind: 'at-or-above', ft: 4000}},
      {ident: 'ZAXFA', nm: 5, alt: {kind: 'at', ft: 2000}},
      {ident: 'RW28', nm: 0},
    ]);
  });

  it('plots only the final when no transition is chosen', () => {
    expect(profileOf(view(), '').fixes.map((f) => f.ident)).toEqual(['ZAXFA', 'RW28']);
  });

  it('draws the glide path from the FAF to the threshold at its angle', () => {
    expect(profileOf(view(), '').glidePath).toEqual({fromNm: 5, fromFt: 1700, toFt: 100, angleDeg: 3});
  });

  it("works the glide path's start out from the angle when the fix has no glide slope altitude", () => {
    const bare = {...faf, glideSlopeFt: undefined};
    const g = profileOf(view({}, [route('final', '', [bare, rw], [piece(5, 0)])]), '').glidePath!;
    // 5 NM at 3 degrees is about 1,592 ft over the threshold's 100.
    expect(g.fromFt).toBeCloseTo(100 + 5 * 6076.12 * Math.tan((3 * Math.PI) / 180), 6);
    expect(g.toFt).toBe(100);
  });

  it('has no glide path without an angle', () => {
    expect(profileOf(view({final: {threshold: {lat: 0, lon: 0}}}), '').glidePath).toBeUndefined();
  });

  it('places the aircraft by projecting it onto the route', () => {
    // 8 NM out on the transition, 1 NM north of the line, at 3,000 ft.
    const p = profileOf(view(), 'ZAXAA', {lat: 1 / 60, lon: nm(8), altitudeFt: 3000});
    expect(p.ownship!.nm).toBeCloseTo(8, 6);
    expect(p.ownship!.ft).toBe(3000);
    // On the final.
    expect(profileOf(view(), '', {lat: 0, lon: nm(2), altitudeFt: 800}).ownship!.nm).toBeCloseTo(2, 6);
  });

  it('leaves the aircraft out when it is too far off the route, or too far out', () => {
    expect(profileOf(view(), '', {lat: 4 / 60, lon: nm(2), altitudeFt: 800}).ownship).toBeUndefined();
    expect(profileOf(view(), 'ZAXAA', {lat: 0, lon: nm(40), altitudeFt: 800}).ownship).toBeUndefined();
    expect(profileOf(view(), '').ownship).toBeUndefined();
  });

  it('does not follow the missed approach', () => {
    expect(profileOf(view(), '', {lat: 0, lon: nm(-2), altitudeFt: 800}).ownship?.nm ?? 0).toBeLessThan(0.0001);
  });

  it('says when part of the approach could not be placed', () => {
    expect(profileOf(view(), '').gap).toBe(false);
    expect(profileOf(view({}, [route('final', '', [faf], [piece(5, 3)], true)]), '').gap).toBe(true);
  });
});
