// kokuzu.pages.dev's last page: sends the visitor to koukuuzu.pages.dev, same path and query (old ?plan= links
// keep working), with what this browser remembered for Kōkūzu (every kokuzu.* key). Small enough, it rides in the
// new address's fragment, which never reaches a server; too big for an address, a button opens the new site in a
// tab and hands it over by postMessage. The new site takes either only from this origin (src/storage-move.ts).
import {encodeMove} from '../src/storage-move.ts';
import './redirect.css';

const NEW_ORIGIN = 'https://koukuuzu.pages.dev';
/** Longest hand-off sent in the address; beyond it, the button. Browsers take a few MB, but not all. */
const FRAGMENT_MAX = 1_500_000;
/** How long the page shows before moving on by itself. */
const PAUSE_MS = 1200;

const status = document.getElementById('status')!;
const go = document.getElementById('go') as HTMLButtonElement;
const target = new URL(location.pathname + location.search, NEW_ORIGIN);
(document.getElementById('new-address') as HTMLAnchorElement).href = target.href;

/** Every kokuzu.* key; undefined when storage can't be read. */
function remembered(): Record<string, string> | undefined {
  const keys: Record<string, string> = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key === null || !key.startsWith('kokuzu.')) continue;
      const value = localStorage.getItem(key);
      if (value !== null) keys[key] = value;
    }
  } catch {
    // Storage blocked: nothing to bring.
    return undefined;
  }
  return keys;
}

const keys = remembered() ?? {};
const count = Object.keys(keys).length;
// Sent even when empty: the new site then stops offering to bring the data over (src/storage-move.ts).
const hand = remembered() !== undefined ? encodeMove(keys) : '';

if (hand.length <= FRAGMENT_MAX) {
  const next = hand ? `${target.href}#move=${hand}` : target.href;
  status.textContent = count > 0 ? 'Taking you there with your settings…' : 'Taking you there…';
  setTimeout(() => location.replace(next), PAUSE_MS);
} else {
  // Too big for an address (mostly drawings): the new site, opened by this page, asks for it.
  status.textContent = 'Your drawings are too big to bring along by address. Open the new address from here and they come too.';
  go.hidden = false;
  go.addEventListener('click', () => {
    const opened = new URL(target.href);
    opened.searchParams.set('move', 'wait');
    const tab = window.open(opened.href, '_blank');
    if (!tab) {
      status.textContent = 'The new tab was blocked. Allow pop-ups for this page, then press the button again.';
      return;
    }
    const onMessage = (event: MessageEvent): void => {
      if (event.origin !== NEW_ORIGIN || event.source !== tab || (event.data as {type?: unknown} | null)?.type !== 'koukuuzu-move-ready') return;
      window.removeEventListener('message', onMessage);
      tab.postMessage({type: 'koukuuzu-move', keys}, NEW_ORIGIN);
      status.textContent = 'Done: everything went to the new tab. You can close this one.';
      go.hidden = true;
    };
    window.addEventListener('message', onMessage);
    status.textContent = 'Opening the new address…';
  });
}
