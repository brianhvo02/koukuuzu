import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {App} from './ui/app.tsx';
import {runMoves} from './storage-move.ts';
import './ui/app.css';
import './print.css';

const root = document.getElementById('root');
if (root === null) throw new Error('Missing #root element');

// What the browser remembered under the old name (or on the old site) moves first, so the app reads it.
let storage: Storage | undefined;
try {
  storage = localStorage;
} catch {
  storage = undefined;
}
const moved = storage
  ? runMoves({
      storage,
      href: location.href,
      referrer: document.referrer,
      replace: (url) => history.replaceState(history.state, '', url),
      opener: window.opener as Window | null,
      listen: (handler) => {
        const onMessage = (event: MessageEvent): void => handler(event);
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
      },
      dropOldCaches: () => {
        try {
          indexedDB.deleteDatabase('kokuzu-airports');
          void caches?.delete('kokuzu-vatspy').catch(() => undefined);
        } catch {
          // Nothing to drop, or not allowed: harmless either way.
        }
      },
    })
  : Promise.resolve();

void moved.then(() => {
  // The theme set before the first paint may have come before a moved choice.
  const theme = storage?.getItem('koukuuzu.theme');
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
