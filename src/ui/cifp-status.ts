// Reading an airport's procedures, and what that says about the X-Plane folder's permission.

import type {ChartApi, ProcedureView} from '../worker/api.ts';

/** The airport's procedures; whether the folder's permission has lapsed is reported after the read, whether it worked or failed (a failure is passed on). */
export async function readProcedures(api: Pick<ChartApi, 'procedures' | 'cifpPermissionLost'>, icao: string, report: (lost: boolean) => void): Promise<ProcedureView[]> {
  try {
    return await api.procedures(icao);
  } finally {
    report(await api.cifpPermissionLost().catch(() => false));
  }
}
