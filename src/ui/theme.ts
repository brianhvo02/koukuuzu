// Light and dark. The viewer's choice is Auto (follow the computer), Light or Dark, remembered in this
// browser; the resolved theme is written to <html data-theme> so the stylesheet's tokens follow it.

import {useEffect, useLayoutEffect, useState} from 'react';

export type ThemeChoice = 'auto' | 'light' | 'dark';
export type Theme = 'light' | 'dark';

const KEY = 'koukuuzu.theme';
const CHOICES: readonly ThemeChoice[] = ['auto', 'light', 'dark'];

/** A stored value as a choice; anything unknown is Auto. */
export function parseChoice(stored: string | null | undefined): ThemeChoice {
  return CHOICES.includes(stored as ThemeChoice) ? (stored as ThemeChoice) : 'auto';
}

/** The theme a choice comes to, given whether the computer is set dark. */
export function resolveTheme(choice: ThemeChoice, systemDark: boolean): Theme {
  if (choice === 'auto') return systemDark ? 'dark' : 'light';
  return choice;
}

function storedChoice(): ThemeChoice {
  try {
    return parseChoice(localStorage.getItem(KEY));
  } catch {
    return 'auto';
  }
}

const systemQuery = (): MediaQueryList | undefined => (typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : undefined);

/** The viewer's theme choice, the theme it resolves to (tracking the computer's setting under Auto), and a setter that remembers. */
export function useTheme(): {choice: ThemeChoice; theme: Theme; setChoice: (c: ThemeChoice) => void} {
  const [choice, setChoiceState] = useState<ThemeChoice>(storedChoice);
  const [systemDark, setSystemDark] = useState(() => systemQuery()?.matches ?? false);
  useEffect(() => {
    const q = systemQuery();
    if (!q) return;
    const onChange = () => setSystemDark(q.matches);
    q.addEventListener('change', onChange);
    return () => q.removeEventListener('change', onChange);
  }, []);
  const theme = resolveTheme(choice, systemDark);
  // A layout effect, so the tokens have changed before any canvas redraws from them in a passive effect.
  useLayoutEffect(() => {
    document.documentElement.dataset['theme'] = theme;
  }, [theme]);
  const setChoice = (c: ThemeChoice) => {
    setChoiceState(c);
    try {
      if (c === 'auto') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, c);
    } catch {
      // Not remembered; it still applies now.
    }
  };
  return {choice, theme, setChoice};
}
