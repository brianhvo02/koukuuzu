// Whether this page is served by Kakunōko, the family's self-hosted home server (as opposed to koukuuzu.pages.dev or a dev
// server). Live-sim features that need no X-Plane folder are shown only then. The check is a
// same-origin request to the server's well-known path, relative to the app root.

/** What the app reads from Kakunōko's `/api/server` answer: which family apps it serves. */
export interface KakunoukoInfo {apps?: Partial<Record<'kouro' | 'koukuuzu' | 'kansei' | 'kouhou', {available?: boolean}>>}

let cached: Promise<KakunoukoInfo | undefined> | undefined;
// The answer once it has come: the info, or null when this page isn't served by Kakunōko.
let resolved: KakunoukoInfo | null | undefined;

async function probe(): Promise<KakunoukoInfo | undefined> {
  try {
    const res = await fetch('../kuukou/api/server');
    if (!res.ok) return undefined;
    const body: unknown = await res.json();
    if (typeof body !== 'object' || body === null || (body as {server?: unknown}).server !== 'kuukou') return undefined;
    const apps = (body as {apps?: unknown}).apps;
    return typeof apps === 'object' && apps !== null ? {apps: apps as KakunoukoInfo['apps']} : {};
  } catch {
    return undefined;
  }
}

/** Kakunōko's answer when this page is served by it (the home server; API paths keep "kuukou"), else undefined. Memoised. */
export function kakunoukoInfo(): Promise<KakunoukoInfo | undefined> {
  cached ??= probe().then((info) => {
    resolved = info ?? null;
    return info;
  });
  return cached;
}

/** The answer if it has already come (null: not served by Kakunōko), or undefined while it is on its way. */
export function kakunoukoInfoNow(): KakunoukoInfo | null | undefined {
  return resolved;
}

/** True when this page is served by Kakunōko. Every "served by Kakunōko" decision goes through this one function. */
export async function servedByKuukou(): Promise<boolean> {
  return (await kakunoukoInfo()) !== undefined;
}

/**
 * The family apps to leave out of <kk-family-bar unavailable> when served by Kakunōko, space-separated in the family's
 * order: those it reports unavailable, and Kōhō unless it reports serving it (Kakunōko doesn't serve Kōhō yet, and the
 * bar's home link would lead nowhere). On the public site (no info) nothing is left out.
 */
export function unavailableApps(info: KakunoukoInfo | undefined): string {
  if (!info) return '';
  const out = (['kouro', 'koukuuzu', 'kansei'] as const).filter((id) => info.apps?.[id]?.available === false);
  return [...out, ...(info.apps?.kouhou?.available === true ? [] : ['kouhou'])].join(' ');
}

/** Forgets the memoised answer, for tests. */
export function resetServedByKuukou(): void {
  cached = undefined;
  resolved = undefined;
}
