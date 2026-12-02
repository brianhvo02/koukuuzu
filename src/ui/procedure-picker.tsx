// The selected airport's SIDs, STARs and approaches, loaded as it changes, and the one chosen to draw.

import {useEffect, useState} from 'react';
import type {ProcedureView} from '../worker/api.ts';

/** What is picked: a procedure by kind and name ("" for none) and, for an approach, one of its transitions ("" for all of them). */
export interface Picked {
  chosen: string;
  transition: string;
}

const NONE: Picked = {chosen: '', transition: ''};

/** Choosing another procedure forgets the transition. */
export function pickProcedure(state: Picked, value: string): Picked {
  return value === state.chosen ? state : {chosen: value, transition: ''};
}

/** The approach's name for its option: "RNAV 28R Y", or the CIFP name when its type isn't one of the usual. */
export function procedureLabel(p: ProcedureView): string {
  if (p.kind !== 'APPROACH' || !p.approachType || p.approachType === 'other' || !p.runway) return p.name;
  return `${p.approachType} ${p.runway}${p.variant ? ' ' + p.variant : ''}`;
}

const GROUPS = [
  {kind: 'SID', label: 'Departures (SIDs)'},
  {kind: 'STAR', label: 'Arrivals (STARs)'},
  {kind: 'APPROACH', label: 'Approaches'},
] as const;

/** The picker's groups, in order, leaving out a kind with none; each option's value is its kind and CIFP name. */
export function procedureGroups(list: readonly ProcedureView[]): {kind: ProcedureView['kind']; label: string; options: {value: string; label: string}[]}[] {
  return GROUPS.flatMap(({kind, label}) => {
    const options = list.filter((p) => p.kind === kind).map((p) => ({value: `${kind} ${p.name}`, label: procedureLabel(p)}));
    return options.length === 0 ? [] : [{kind, label, options}];
  });
}

/** The names of an approach's transitions, in order and each once; none for a SID, a STAR or an approach without any. */
export function transitionNames(procedure: ProcedureView | undefined): string[] {
  if (procedure?.kind !== 'APPROACH') return [];
  return [...new Set(procedure.routes.filter((r) => r.part === 'transition').map((r) => r.transition))];
}

/** The airport's procedures and the one chosen (by kind and name; none at first, and again for each new airport), with the approach transition. */
export function useProcedures(icao: string | undefined, load?: (icao: string) => Promise<ProcedureView[]>) {
  const [loaded, setLoaded] = useState<{icao: string; list: ProcedureView[]} | null>(null);
  const [picked, setPicked] = useState<Picked>(NONE);
  useEffect(() => {
    setPicked(NONE);
    if (!icao || !load) return;
    let live = true;
    void load(icao).then((list) => live && setLoaded({icao, list}), () => live && setLoaded({icao, list: []}));
    return () => {
      live = false;
    };
  }, [icao, load]);
  const list = loaded && loaded.icao === icao ? loaded.list : [];
  const {chosen, transition} = picked;
  const procedure = list.find((p) => `${p.kind} ${p.name}` === chosen);
  const choose = (value: string) => setPicked((s) => pickProcedure(s, value));
  const chooseTransition = (value: string) => setPicked((s) => ({...s, transition: value}));
  return {list, procedure, chosen, choose, transition, chooseTransition};
}

/** The picker above the map: none, then the departures, the arrivals and the approaches. Hidden when there are none. An approach with transitions adds a second select for them; the two sit as a pair, the label dropped to keep the toolbar on one row. */
export function ProcedurePicker({list, chosen, onChoose, transitions = [], transition = '', onChooseTransition}: {list: readonly ProcedureView[]; chosen: string; onChoose: (value: string) => void; transitions?: readonly string[]; transition?: string; onChooseTransition?: (value: string) => void}) {
  if (list.length === 0) return null;
  const paired = transitions.length > 0 && onChooseTransition !== undefined;
  const chosenLabel = procedureGroups(list).flatMap((g) => g.options).find((o) => o.value === chosen)?.label;
  return (
    <span className="procedure-picker">
      <label className="procedure-choice">
        <span className={paired ? 'visually-hidden' : 'procedure-word'}>Procedure</span>
        <select value={chosen} title={chosenLabel} onChange={(e) => onChoose(e.target.value)}>
          <option value="">None</option>
          {procedureGroups(list).map((g) => (
            <optgroup key={g.kind} label={g.label}>
              {g.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      {paired && (
        <label className="transition-picker">
          <span className="visually-hidden">Transition</span>
          <select value={transition} title={transition || 'All transitions'} onChange={(e) => onChooseTransition(e.target.value)}>
            <option value="">All</option>
            {transitions.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
      )}
    </span>
  );
}
