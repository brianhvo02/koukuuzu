import {describe, expect, it} from 'vitest';
import type {ProcedureView} from '../worker/api.ts';
import {readProcedures} from './cifp-status.ts';

const list = [{kind: 'SID', name: 'A1'}] as unknown as ProcedureView[];

describe('readProcedures', () => {
  it('gives the procedures and reports the permission as it stands after the read', async () => {
    const seen: boolean[] = [];
    expect(await readProcedures({procedures: async () => list, cifpPermissionLost: async () => true}, 'KTST', (l) => seen.push(l))).toBe(list);
    expect(await readProcedures({procedures: async () => list, cifpPermissionLost: async () => false}, 'KTST', (l) => seen.push(l))).toBe(list);
    expect(seen).toEqual([true, false]);
  });

  it('reports the permission when the read fails, and passes the failure on', async () => {
    const seen: boolean[] = [];
    const api = {procedures: async (): Promise<ProcedureView[]> => Promise.reject(new Error('read failed')), cifpPermissionLost: async () => true};
    await expect(readProcedures(api, 'KTST', (l) => seen.push(l))).rejects.toThrow('read failed');
    expect(seen).toEqual([true]);
  });

  it('reports not lost when the permission itself cannot be asked', async () => {
    const seen: boolean[] = [];
    await readProcedures({procedures: async () => list, cifpPermissionLost: async () => Promise.reject(new Error('gone'))}, 'KTST', (l) => seen.push(l));
    expect(seen).toEqual([false]);
  });
});
