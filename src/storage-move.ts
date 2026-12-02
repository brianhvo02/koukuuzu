// Kōkūzu was called kokuzu until 0.8.1, and lived at kokuzu.pages.dev. What this browser remembers (settings, the
// plan, pins, notes, drawings) moves to the new names once:
// - on the same origin (Kakunōko served /kokuzu/ before /koukuuzu/), by copying each kokuzu.* key to koukuuzu.*;
// - from the old site, by the hand-off its redirect page sends: in the address's fragment (#move=…) when it fits,
//   or by postMessage to a tab it opened (?move=wait) when it doesn't.
// Only keys the new name doesn't have yet are written, and each move runs once, so a later visit never brings back
// something cleared since. Remembered folders can't move to another origin: those are picked again.

export const OLD_ORIGIN = 'https://kokuzu.pages.dev';
export const NEW_ORIGIN = 'https://koukuuzu.pages.dev';
const OLD_PREFIX = 'kokuzu.';
const NEW_PREFIX = 'koukuuzu.';
/** Set once the same-origin copy has run. */
const COPIED = 'koukuuzu.moved.local';
/** Set once a hand-off from the old site has been taken. */
const IMPORTED = 'koukuuzu.moved.site';
/** Set when the notice offering to bring the old site's data over is dismissed. */
const NOTICE_DISMISSED = 'koukuuzu.moved.notice';
/** How long a tab opened by the old site waits for its data before starting without it. */
export const MOVE_WAIT_MS = 10_000;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'key' | 'length'>;

/** The new name for a stored key: kokuzu.x → koukuuzu.x, koukuuzu.x as is; undefined for anything else (or the move's own markers). */
export function newKey(key: string): string | undefined {
  const name = key.startsWith(OLD_PREFIX) ? NEW_PREFIX + key.slice(OLD_PREFIX.length) : key.startsWith(NEW_PREFIX) ? key : undefined;
  return name === undefined || name.startsWith('koukuuzu.moved.') || name === NEW_PREFIX ? undefined : name;
}

/** Writes each entry under its new name unless that name is already set; the number written. */
export function importEntries(storage: Store, entries: unknown): number {
  if (typeof entries !== 'object' || entries === null || Array.isArray(entries)) return 0;
  let written = 0;
  for (const [key, value] of Object.entries(entries)) {
    const name = newKey(key);
    if (name === undefined || typeof value !== 'string' || storage.getItem(name) !== null) continue;
    try {
      storage.setItem(name, value);
      written++;
    } catch {
      // Full: the rest is skipped one by one, as each would be.
    }
  }
  return written;
}

/** The same-origin copy, once: kokuzu.* keys to koukuuzu.*. The old keys stay as they are. */
export function copyLegacyKeys(storage: Store): number {
  if (storage.getItem(COPIED) !== null) return 0;
  const entries: Record<string, string> = {};
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key === null || !key.startsWith(OLD_PREFIX)) continue;
    const value = storage.getItem(key);
    if (value !== null) entries[key] = value;
  }
  const written = importEntries(storage, entries);
  storage.setItem(COPIED, '1');
  return written;
}

/** The redirect page's hand-off text: base64url of {"v":1,"keys":{…}}. */
export function encodeMove(keys: Record<string, string>): string {
  const bytes = new TextEncoder().encode(JSON.stringify({v: 1, keys}));
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The keys in a hand-off text; undefined when it isn't one. Never throws. */
export function decodeMove(text: string): Record<string, unknown> | undefined {
  try {
    const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    const data: unknown = JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0))));
    if (typeof data !== 'object' || data === null || (data as {v?: unknown}).v !== 1) return undefined;
    const keys = (data as {keys?: unknown}).keys;
    return typeof keys === 'object' && keys !== null && !Array.isArray(keys) ? (keys as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** Takes a hand-off from the old site once; the number of keys written. */
export function takeHandOff(storage: Store, keys: unknown): number {
  if (storage.getItem(IMPORTED) !== null) return 0;
  const written = importEntries(storage, keys);
  storage.setItem(IMPORTED, '1');
  return written;
}

function originOf(url: string): string | undefined {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

export interface MoveEnv {
  storage: Store;
  /** The page's address. */
  href: string;
  /** document.referrer: the fragment's hand-off is taken only when the old site sent it. */
  referrer: string;
  /** history.replaceState with a new address (the hand-off is taken out of it). */
  replace: (url: string) => void;
  /** window.opener, when the old site opened this tab. */
  opener?: {postMessage: (message: unknown, targetOrigin: string) => void} | null;
  /** Listens for one message; returns the stop function. */
  listen?: (handler: (event: {origin: string; data: unknown}) => void) => () => void;
  setTimeout?: (run: () => void, ms: number) => unknown;
  /** Called once, with the same-origin copy: drops the old name's caches (the airport index, VATSpy). */
  dropOldCaches?: () => void;
}

/**
 * Runs every move that applies, before the app reads anything: the hand-off in the fragment (taken only from the old
 * site; always removed from the address), the same-origin copy, and, in a tab the old site opened with ?move=wait,
 * the data it posts (waits at most MOVE_WAIT_MS). Resolves when the app may start.
 */
export async function runMoves(env: MoveEnv): Promise<void> {
  const url = new URL(env.href);
  const fragment = url.hash.startsWith('#move=') ? url.hash.slice('#move='.length) : undefined;
  const waiting = url.searchParams.get('move') === 'wait';
  if (fragment !== undefined || waiting) {
    url.hash = fragment !== undefined ? '' : url.hash;
    url.searchParams.delete('move');
    env.replace(url.pathname + url.search + url.hash);
  }
  try {
    if (fragment !== undefined && originOf(env.referrer) === OLD_ORIGIN) {
      const keys = decodeMove(fragment);
      if (keys !== undefined) takeHandOff(env.storage, keys);
    }
    const first = env.storage.getItem(COPIED) === null;
    copyLegacyKeys(env.storage);
    if (first) env.dropOldCaches?.();
  } catch {
    // Storage blocked: the app starts with nothing remembered, as it would anyway.
  }
  if (waiting && env.opener && env.listen) await receivePosted(env);
}

function receivePosted(env: MoveEnv): Promise<void> {
  return new Promise((resolve) => {
    let stop = (): void => undefined;
    const finish = (): void => {
      stop();
      resolve();
    };
    stop = env.listen!((event) => {
      if (event.origin !== OLD_ORIGIN) return;
      const data = event.data as {type?: unknown; keys?: unknown} | null;
      if (data?.type !== 'koukuuzu-move') return;
      try {
        takeHandOff(env.storage, data.keys);
      } catch {
        // Storage blocked: start without it.
      }
      finish();
    });
    env.opener!.postMessage({type: 'koukuuzu-move-ready'}, OLD_ORIGIN);
    (env.setTimeout ?? setTimeout)(finish, MOVE_WAIT_MS);
  });
}

/**
 * Whether the new site offers to bring the old site's data over: on the new site only, until a hand-off has come
 * (even an empty one: the old page always sends one) or the offer is dismissed. A device that only ever opens the
 * new address would otherwise leave its data behind at the old one.
 */
export function bringNoticeShown(storage: Pick<Storage, 'getItem'>, origin: string): boolean {
  return origin === NEW_ORIGIN && storage.getItem(IMPORTED) === null && storage.getItem(NOTICE_DISMISSED) === null;
}

export function dismissBringNotice(storage: Pick<Storage, 'setItem'>): void {
  storage.setItem(NOTICE_DISMISSED, '1');
}

/** The old address for this page (same path and query), which sends its data straight back here. */
export function bringUrl(loc: {pathname: string; search: string}): string {
  return OLD_ORIGIN + loc.pathname + loc.search;
}
