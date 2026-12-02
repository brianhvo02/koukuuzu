// The flight plan's approach found among the destination's X-Plane procedures.

import type {ProcedureView} from '../worker/api.ts';
import type {ParsedPlan} from './fms.ts';

/** The plan's approach among the destination's procedures: the view and transition ("" for none), or why not. Null when the plan names no approach. */
export function planApproach(plan: ParsedPlan, destProcedures: readonly ProcedureView[]): {view: ProcedureView; transition: string} | {missing: string} | null {
  const named = plan.approach;
  if (!named) return null;
  const name = named.name.trim().toUpperCase();
  if (name === '') return null;
  const view = destProcedures.find((p) => p.kind === 'APPROACH' && p.name.toUpperCase() === name);
  if (!view) return {missing: `Approach ${name} isn't in your X-Plane data for ${plan.dest}`};
  const transition = (named.transition ?? '').trim().toUpperCase();
  if (transition === '') return {view, transition: ''};
  const found = view.routes.find((r) => r.part === 'transition' && r.transition.toUpperCase() === transition)?.transition;
  if (found === undefined) return {missing: `Transition ${transition} isn't in your X-Plane data for ${plan.dest}`};
  return {view, transition: found};
}

/** The note under the plan when its approach or transition is missing; none while the X-Plane folder's permission is lost, when the procedures could not be read at all. */
export function planApproachNote(found: ReturnType<typeof planApproach>, cifpPermissionLost: boolean): string | undefined {
  return found && 'missing' in found && !cifpPermissionLost ? found.missing : undefined;
}

/** Whether a procedure is the plan's approach (same kind and name): the map draws it once, as the plan's. */
export function isPlanApproach(procedure: ProcedureView | undefined, plan: {view: ProcedureView} | null | undefined): boolean {
  return !!procedure && !!plan && procedure.kind === plan.view.kind && procedure.name === plan.view.name;
}
