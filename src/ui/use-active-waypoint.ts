import {useRef} from 'react';
import type {ParsedPlan} from '../flightplan/fms.ts';
import {nextWaypointIndex} from '../flightplan/next-waypoint.ts';

/**
 * The index of the route point the aircraft is flying to, or null without both a plan and an ownship.
 * It only ever advances (and resets when the plan changes); advancing it during render is idempotent.
 * Held above the map so the readout and the written route agree, and so switching views doesn't restart it.
 */
export function useActiveWaypoint(plan: ParsedPlan | null, ownship: {lat: number; lon: number} | null | undefined): number | null {
  const indexRef = useRef(0);
  const planIdRef = useRef('');
  const planId = plan ? `${plan.origin}->${plan.dest}#${plan.points.map((p) => p.ident).join(',')}` : '';
  if (planIdRef.current !== planId) {
    planIdRef.current = planId;
    indexRef.current = 0;
  }
  if (!plan || !ownship || !plan.points.length) return null;
  indexRef.current = nextWaypointIndex(plan.points, ownship, indexRef.current);
  return indexRef.current;
}
