import {describe, expect, it} from 'vitest';
import type {ProcedureView} from '../worker/api.ts';
import type {ParsedPlan} from './fms.ts';
import {isPlanApproach, planApproach, planApproachNote} from './plan-approach.ts';

const route = (part: 'transition' | 'final' | 'missed', transition: string) => ({transition, runwayTransition: '', part, points: [], pieces: [], holds: []}) as unknown as ProcedureView['routes'][number];
const ils = {kind: 'APPROACH', name: 'I28L', routes: [route('final', '')], source: 'cifp'} as unknown as ProcedureView;
const rnav = {kind: 'APPROACH', name: 'R28', routes: [route('transition', 'ZETAA'), route('final', '')], source: 'cifp'} as unknown as ProcedureView;
const sid = {kind: 'SID', name: 'I28L', routes: [], source: 'cifp'} as unknown as ProcedureView;
const plan = (approach?: {name: string; transition?: string}) => ({dest: 'KTST', ...(approach && {approach})}) as unknown as ParsedPlan;

describe('planApproach', () => {
  it('finds the approach and its transition', () => {
    expect(planApproach(plan({name: 'R28', transition: 'ZETAA'}), [sid, ils, rnav])).toEqual({view: rnav, transition: 'ZETAA'});
    expect(planApproach(plan({name: 'I28L'}), [sid, ils, rnav])).toEqual({view: ils, transition: ''});
  });

  it('ignores case and spaces', () => {
    expect(planApproach(plan({name: ' i28l '}), [ils])).toEqual({view: ils, transition: ''});
    expect(planApproach(plan({name: 'r28', transition: ' zetaa '}), [rnav])).toEqual({view: rnav, transition: 'ZETAA'});
  });

  it('says when the approach is not there', () => {
    expect(planApproach(plan({name: 'X99'}), [ils, sid])).toEqual({missing: "Approach X99 isn't in your X-Plane data for KTST"});
    expect(planApproach(plan({name: 'x99'}), [])).toEqual({missing: "Approach X99 isn't in your X-Plane data for KTST"});
  });

  it('says when the transition is not there', () => {
    expect(planApproach(plan({name: 'R28', transition: 'nope'}), [rnav])).toEqual({missing: "Transition NOPE isn't in your X-Plane data for KTST"});
    expect(planApproach(plan({name: 'I28L', transition: 'ZETAA'}), [ils])).toEqual({missing: "Transition ZETAA isn't in your X-Plane data for KTST"});
  });

  it('is null when the plan names no approach', () => {
    expect(planApproach(plan(), [ils])).toBeNull();
    expect(planApproach(plan({name: '  '}), [ils])).toBeNull();
  });
});

describe('planApproachNote', () => {
  it("names what is missing, but says nothing while the folder's permission is lost (the procedures could not be read)", () => {
    const missing = planApproach(plan({name: 'X99'}), []);
    expect(planApproachNote(missing, false)).toBe("Approach X99 isn't in your X-Plane data for KTST");
    expect(planApproachNote(missing, true)).toBeUndefined();
    expect(planApproachNote(planApproach(plan({name: 'I28L'}), [ils]), false)).toBeUndefined();
    expect(planApproachNote(null, false)).toBeUndefined();
  });
});

describe('isPlanApproach', () => {
  it("is true for a procedure that is the plan's approach (same kind and name), so it is drawn once, in the plan's colour", () => {
    expect(isPlanApproach(ils, {view: ils})).toBe(true);
    expect(isPlanApproach({...ils} as ProcedureView, {view: ils})).toBe(true);
    expect(isPlanApproach(rnav, {view: ils})).toBe(false);
    expect(isPlanApproach(sid, {view: ils})).toBe(false);
    expect(isPlanApproach(ils, null)).toBe(false);
    expect(isPlanApproach(undefined, {view: ils})).toBe(false);
  });
});
