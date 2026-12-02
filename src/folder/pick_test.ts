import 'fake-indexeddb/auto';
import {describe, expect, it} from 'vitest';
import {filesFromFileList, idbHandleStore, idbHandleStoreFor, pickFolderWithHandle, reopenSavedFolderWithHandle, walkDirectory, type DirHandle, type FileHandle, type HandleStore} from './pick.ts';

/** The files of the folder reopened, or null, as the app reads them. */
const reopenFiles = async (options: Parameters<typeof reopenSavedFolderWithHandle>[0]) => (await reopenSavedFolderWithHandle(options))?.files ?? null;

function fileHandle(name: string): FileHandle {
  return {kind: 'file', name, getFile: async () => new File(['x'], name)};
}

function dir(name: string, children: (DirHandle | FileHandle)[], permission: PermissionState = 'granted'): DirHandle & {requested: number} {
  const handle = {
    kind: 'directory' as const,
    name,
    requested: 0,
    async *values() {
      yield* children;
    },
    queryPermission: async () => permission,
    requestPermission: async () => {
      handle.requested++;
      return permission;
    },
  };
  return handle;
}

const jeppesen = () =>
  dir('Jeppesen', [
    dir('FliteDeck3', [dir('EnrouteData', [fileHandle('airport.dat')])]),
    dir('Common', [
      dir('TerminalCharts', [fileHandle('Charts.bin'), fileHandle('charts.dbf')]),
      dir('Fonts', [fileHandle('FONT11.JTF')]),
      dir('Text', [fileHandle('notes.txt')]),
    ]),
  ]);

const memoryStore = (handle?: DirHandle): HandleStore & {saved?: DirHandle} => {
  const store: HandleStore & {saved?: DirHandle} = {
    saved: handle,
    get: async () => store.saved,
    set: async (h) => {
      store.saved = h;
    },
    clear: async () => {
      store.saved = undefined;
    },
  };
  return store;
};

describe('walkDirectory', () => {
  it('collects relative paths, descending only into Common, TerminalCharts and Fonts', async () => {
    const files = await walkDirectory(jeppesen());
    expect(files.map((f) => f.path).sort()).toEqual(['Common/Fonts/FONT11.JTF', 'Common/TerminalCharts/Charts.bin', 'Common/TerminalCharts/charts.dbf']);
  });
});

describe('walkDirectory and the navigation database', () => {
  it('also descends into the navigation-database folders (C2E4/DataN/J3N, J3N4), and still skips the rest', async () => {
    const root = dir('Jeppesen', [
      dir('Common', [
        dir('C2E4', [dir('Data1', [dir('J3N', [fileHandle('Airport.J3N')])])]),
        dir('J3N4', [fileHandle('J3N.xml')]),
        dir('Text', [fileHandle('big.dat')]),
      ]),
      dir('FliteDeck3', [fileHandle('enroute.dat')]),
    ]);
    expect((await walkDirectory(root)).map((f) => f.path).sort()).toEqual(['Common/C2E4/Data1/J3N/Airport.J3N', 'Common/J3N4/J3N.xml']);
  });
});

describe('walkDirectory for an X-Plane folder', () => {
  it('descends into the data folders but not CIFP', async () => {
    const root = dir('Custom Data', [
      fileHandle('earth_nav.dat'),
      dir('CIFP', [fileHandle('KSFO.dat')]),
      dir('airspaces', [fileHandle('airspace.txt')]),
    ]);
    expect((await walkDirectory(root, 'xplane')).map((f) => f.path).sort()).toEqual(['airspaces/airspace.txt', 'earth_nav.dat']);
  });

  it('reaches the default data and ATC folders', async () => {
    const root = dir('X-Plane', [
      dir('Resources', [dir('default data', [fileHandle('earth_nav.dat')]), dir('Other', [fileHandle('x.dat')])]),
      dir('1200 atc data', [dir('Earth nav data', [fileHandle('atc.dat')])]),
      dir('Common', [fileHandle('no.bin')]),
    ]);
    expect((await walkDirectory(root, 'xplane')).map((f) => f.path).sort()).toEqual(['1200 atc data/Earth nav data/atc.dat', 'Resources/default data/earth_nav.dat']);
  });
});

describe('walkDirectory finds apt.dat by its path', () => {
  it('lists apt.dat and enters nothing else under Global Scenery', async () => {
    const root = dir('X-Plane 12', [
      dir('Custom Data', [fileHandle('earth_nav.dat')]),
      dir('Global Scenery', [
        dir('Global Airports', [dir('Earth nav data', [fileHandle('apt.dat')]), dir('Other', [fileHandle('x.dat')])]),
        dir('X-Plane 12 Global Scenery', [dir('Earth nav data', [dir('+30-120', [fileHandle('x.dsf')]), fileHandle('y.dat')])]),
      ]),
    ]);
    expect((await walkDirectory(root, 'xplane')).map((f) => f.path).sort()).toEqual(['Custom Data/earth_nav.dat', 'Global Scenery/Global Airports/Earth nav data/apt.dat']);
  });
});

describe('filesFromFileList', () => {
  it('drops the picked folder name from webkitRelativePath', () => {
    const f = new File(['x'], 'Charts.bin');
    Object.defineProperty(f, 'webkitRelativePath', {value: 'Jeppesen/Common/TerminalCharts/Charts.bin'});
    expect(filesFromFileList([f]).map((p) => p.path)).toEqual(['Common/TerminalCharts/Charts.bin']);
  });
});

describe('reopenSavedFolderWithHandle: the files', () => {
  it('returns null when no handle is stored', async () => {
    expect(await reopenFiles({store: memoryStore()})).toBeNull();
  });

  it('walks the saved folder when permission is already granted', async () => {
    const files = await reopenFiles({store: memoryStore(jeppesen())});
    expect(files?.length).toBe(3);
  });

  it('returns null when permission is denied', async () => {
    const handle = dir('Jeppesen', [], 'denied');
    expect(await reopenFiles({store: memoryStore(handle), prompt: true})).toBeNull();
  });

  it('asks for permission only when prompting is allowed', async () => {
    const handle = dir('Jeppesen', [], 'prompt');
    expect(await reopenFiles({store: memoryStore(handle)})).toBeNull();
    expect(handle.requested).toBe(0);
    await reopenFiles({store: memoryStore(handle), prompt: true});
    expect(handle.requested).toBe(1);
  });

  it('returns null when the saved folder can no longer be read', async () => {
    const broken: DirHandle = {
      kind: 'directory',
      name: 'gone',
      values: () => ({
        [Symbol.asyncIterator]: () => ({next: () => Promise.reject(new DOMException('gone', 'NotFoundError'))}),
      }),
      queryPermission: async () => 'granted',
    };
    expect(await reopenFiles({store: memoryStore(broken)})).toBeNull();
  });
});

describe('idbHandleStore', () => {
  it('round-trips a stored value through IndexedDB', async () => {
    const value = {kind: 'directory', name: 'Jeppesen'} as unknown as DirHandle;
    await idbHandleStore.set(value);
    expect(await idbHandleStore.get()).toEqual(value);
  });
});

describe('the two remembered folders', () => {
  const handleNamed = (name: string) => ({kind: 'directory', name}) as unknown as DirHandle;

  it('keeps the two folders apart', async () => {
    const jep = idbHandleStoreFor('jeppesen');
    const xp = idbHandleStoreFor('xplane');
    await jep.clear();
    await xp.clear();
    await jep.set(handleNamed('Jeppesen'));
    await xp.set(handleNamed('X-Plane'));
    expect((await jep.get())?.name).toBe('Jeppesen');
    expect((await xp.get())?.name).toBe('X-Plane');
    await xp.clear();
    expect(await xp.get()).toBeUndefined();
    expect((await jep.get())?.name).toBe('Jeppesen');
  });

  it('uses the original key for the Jeppesen folder', async () => {
    await idbHandleStore.set(handleNamed('Old'));
    expect((await idbHandleStoreFor('jeppesen').get())?.name).toBe('Old');
  });

  it('reopening one folder that fails leaves the other', async () => {
    const jep = memoryStore(dir('Jeppesen', [], 'denied'));
    const xp = memoryStore(dir('Custom Data', [fileHandle('earth_nav.dat')], 'granted'));
    expect(await reopenFiles({store: jep, prompt: false})).toBeNull();
    const files = await reopenFiles({store: xp, prompt: false, kind: 'xplane'});
    expect(files?.map((f) => f.path)).toEqual(['earth_nav.dat']);
  });
});

describe('pickFolderWithHandle', () => {
  it('uses a separate picker id per kind and walks with that kind', async () => {
    const ids: (string | undefined)[] = [];
    const root = dir('Custom Data', [fileHandle('earth_nav.dat'), dir('CIFP', [fileHandle('KSFO.dat')])]);
    (globalThis as {showDirectoryPicker?: unknown}).showDirectoryPicker = async (o?: {id?: string}) => {
      ids.push(o?.id);
      return root;
    };
    try {
      const xp = memoryStore();
      const {files} = await pickFolderWithHandle(xp, 'xplane');
      expect(files.map((f) => f.path)).toEqual(['earth_nav.dat']);
      expect(xp.saved).toBe(root);
      await pickFolderWithHandle(memoryStore());
      expect(ids).toEqual(['koukuuzu-xplane', 'koukuuzu-jeppesen']);
    } finally {
      delete (globalThis as {showDirectoryPicker?: unknown}).showDirectoryPicker;
    }
  });
});

describe('reopenSavedFolderWithHandle', () => {
  it('hands back the saved handle with its files', async () => {
    const handle = dir('X-Plane 12', [fileHandle('earth_nav.dat')]);
    const result = await reopenSavedFolderWithHandle({store: memoryStore(handle), kind: 'xplane'});
    expect(result?.handle).toBe(handle);
    expect(result?.files.map((f) => f.path)).toEqual(['earth_nav.dat']);
  });

  it('is null without permission', async () => {
    expect(await reopenSavedFolderWithHandle({store: memoryStore(dir('X', [], 'denied'))})).toBeNull();
  });
});
