import {readdirSync} from 'node:fs';
import {join, relative} from 'node:path';
import {describe, expect, it} from 'vitest';
import {dataDir, hasLocalData} from '../../test/local-data.ts';
import {resolveDataFolder, type PickedFile} from './resolve.ts';

describe.skipIf(!hasLocalData)('resolveDataFolder (local data)', () => {
  it('resolves the real Jeppesen folder', () => {
    const files: PickedFile[] = readdirSync(join(dataDir!, 'Common'), {recursive: true, withFileTypes: true})
      .filter((e) => e.isFile())
      .map((e) => {
        const path = relative(dataDir!, join(e.parentPath, e.name)).split('\\').join('/');
        return {path, file: new File([], e.name)};
      });
    const folder = resolveDataFolder(files);
    expect(folder.chartsBin.name).toBe('Charts.bin');
    expect(folder.airportsDbf.name).toBe('Airports.dbf');
  });
});
