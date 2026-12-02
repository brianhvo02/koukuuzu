// Access to the owner's real Jeppesen data for opt-in tests.
// Set KOKUZU_DATA to the folder that contains Common/TerminalCharts.
import {existsSync, openAsBlob} from 'node:fs';
import {join} from 'node:path';

export const dataDir = process.env['KOKUZU_DATA'];
export const terminalCharts = dataDir ? join(dataDir, 'Common', 'TerminalCharts') : undefined;
export const hasLocalData = terminalCharts !== undefined && existsSync(join(terminalCharts, 'Charts.bin'));

export function localFile(name: string): Promise<Blob> {
  if (!terminalCharts) throw new Error('KOKUZU_DATA is not set');
  return openAsBlob(join(terminalCharts, name));
}
