// Where one airport's CIFP file comes from. The folder walk never reads CIFP (about 17,000 files),
// so a file is fetched when an airport is asked for: from the picked list when it holds the file,
// else from the base folder's directory handle, else (server mode) from the Kuukou server.

import type {XplaneFolder} from '../folder/xplane.ts';

let lost = false;

/** Set when a handle lookup failed with NotAllowedError: the folder needs reopening (a user gesture) before CIFP can be read. */
export function permissionLost(): boolean {
  return lost;
}

function isNotAllowed(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as {name?: unknown}).name === 'NotAllowedError';
}

/** CIFP/<ICAO>.dat from whichever source the X-Plane folder has: the picked list's cifp map, the base directory handle, or (server mode) the Kuukou server. Undefined when absent or unreadable; never throws. */
export function cifpSource(folder: XplaneFolder, remote?: {appRoot: string}): (icao: string) => Promise<Blob | undefined> {
  lost = false;
  return async (icao) => {
    const key = icao.toUpperCase();
    try {
      const listed = folder.cifp.get(key);
      if (listed) return listed;
      const dir = folder.baseDir;
      if (dir?.getDirectoryHandle) {
        const cifp = await dir.getDirectoryHandle('CIFP');
        if (!cifp.getFileHandle) return undefined;
        return await (await cifp.getFileHandle(`${key}.dat`)).getFile();
      }
      if (remote) {
        const res = await fetch(new URL(`../kuukou/api/files/xplane/CIFP/${encodeURIComponent(key)}.dat`, remote.appRoot).href);
        return res.ok ? await res.blob() : undefined;
      }
    } catch (e) {
      if (isNotAllowed(e)) lost = true;
    }
    return undefined;
  };
}
