import {describe, expect, it} from 'vitest';
import type {ProcedureView} from '../worker/api.ts';
import {pickProcedure, procedureGroups, procedureLabel, transitionNames} from './procedure-picker.tsx';

const route = (part: 'transition' | 'final' | 'missed' | 'route', transition: string) => ({transition, runwayTransition: '', part, points: [], pieces: [], holds: []}) as unknown as ProcedureView['routes'][number];
const proc = (p: Partial<ProcedureView> & Pick<ProcedureView, 'kind' | 'name'>): ProcedureView => ({routes: [], ...p}) as ProcedureView;

const sid = proc({kind: 'SID', name: 'ALPHA1'});
const star = proc({kind: 'STAR', name: 'BRAVO2'});
const rnav = proc({kind: 'APPROACH', name: 'R28RY', approachType: 'RNAV', runway: '28R', variant: 'Y', routes: [route('transition', 'ZETAA'), route('transition', 'ZETAB'), route('transition', 'ZETAA'), route('final', ''), route('missed', '')]});
const ils = proc({kind: 'APPROACH', name: 'I28L', approachType: 'ILS', runway: '28L', routes: [route('final', '')]});
const odd = proc({kind: 'APPROACH', name: 'S10', approachType: 'other', runway: '10'});

describe('procedure picker', () => {
  it('labels an approach by type, runway and variant, and falls back to the CIFP name', () => {
    expect(procedureLabel(rnav)).toBe('RNAV 28R Y');
    expect(procedureLabel(ils)).toBe('ILS 28L');
    expect(procedureLabel(odd)).toBe('S10');
    expect(procedureLabel(sid)).toBe('ALPHA1');
  });

  it('groups into departures, arrivals and approaches, valued by kind and CIFP name', () => {
    const groups = procedureGroups([rnav, star, sid, ils]);
    expect(groups.map((g) => g.label)).toEqual(['Departures (SIDs)', 'Arrivals (STARs)', 'Approaches']);
    expect(groups[2]!.options).toEqual([{value: 'APPROACH R28RY', label: 'RNAV 28R Y'}, {value: 'APPROACH I28L', label: 'ILS 28L'}]);
  });

  it('shows exactly two groups when there are no approaches', () => {
    expect(procedureGroups([sid, star]).map((g) => g.label)).toEqual(['Departures (SIDs)', 'Arrivals (STARs)']);
  });

  it('lists an approach\'s transitions once each, and none for other kinds', () => {
    expect(transitionNames(rnav)).toEqual(['ZETAA', 'ZETAB']);
    expect(transitionNames(ils)).toEqual([]);
    expect(transitionNames(sid)).toEqual([]);
    expect(transitionNames(undefined)).toEqual([]);
  });

  it('resets the transition when another procedure is chosen, not when the same one is', () => {
    const picked = {chosen: 'APPROACH R28RY', transition: 'ZETAB'};
    expect(pickProcedure(picked, 'APPROACH I28L')).toEqual({chosen: 'APPROACH I28L', transition: ''});
    expect(pickProcedure(picked, '')).toEqual({chosen: '', transition: ''});
    expect(pickProcedure(picked, 'APPROACH R28RY')).toBe(picked);
  });
});
