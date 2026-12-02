// The family bar (kyouyuu's <kk-family-bar>): Kōkūzu's location sign and the signs to the other apps. Served by
// Kakunōko it links to the apps beside it there and leaves out those it reports unavailable.

import {useEffect, useState} from 'react';
import {defineFamilyBar} from 'kyouyuu/family-bar';
import {kakunoukoInfo, kakunoukoInfoNow, unavailableApps, type KakunoukoInfo} from '../serve-mode.ts';

declare module 'react' {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      'kk-family-bar': {current: string; mode: 'public' | 'home'; unavailable?: string; compact?: ''};
    }
  }
}

defineFamilyBar();

/** `compact` where a toolbar hosts it (the app header); plain along the top of a screen without one. */
export function FamilyBar({compact = false}: {compact?: boolean}) {
  // undefined: not known yet, so nothing is drawn (no public links that turn into home ones); null: not served by Kakunōko.
  const [info, setInfo] = useState<KakunoukoInfo | null | undefined>(kakunoukoInfoNow);
  useEffect(() => {
    let live = true;
    void kakunoukoInfo().then((i) => live && setInfo(i ?? null));
    return () => {
      live = false;
    };
  }, []);
  if (info === undefined) return <div className={compact ? 'family-bar-pending compact' : 'family-bar-pending'} aria-hidden="true" />;
  const unavailable = unavailableApps(info ?? undefined);
  return <kk-family-bar current="koukuuzu" mode={info ? 'home' : 'public'} unavailable={unavailable || undefined} compact={compact ? '' : undefined} />;
}
