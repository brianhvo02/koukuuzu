// Setting the aircraft's radios and altimeter from the Info tab: which radio set the frequencies go to
// (remembered in this browser), the call that sets one, and a line saying how the last one went.

import {useCallback, useRef, useState} from 'react';
import {tuneLabel, type RadioSet, type Tune} from '../sim/tuning.ts';
import {LockHeldError, type LockHolder} from '../sim/xplane.ts';
import type {SimControl} from './use-xplane.ts';

const RADIO_KEY = 'koukuuzu.sim.radio';

export function parseRadio(raw: string | null): RadioSet {
  return raw === '2' ? 2 : 1;
}

function loadRadio(): RadioSet {
  try {
    return parseRadio(localStorage.getItem(RADIO_KEY));
  } catch {
    return 1;
  }
}

export interface TuneNote {
  /** Where it is shown: by the frequencies, or by the weather. */
  about: 'radio' | 'altimeter';
  text: string;
  ok: boolean;
}

/** The line that says how a tune went. */
export function tuneNote(tune: Tune, error?: string): TuneNote {
  const label = tuneLabel(tune);
  const about = tune.kind === 'altimeter' ? 'altimeter' : 'radio';
  if (error === undefined) return {about, ok: true, text: `Set ${label}.`};
  return {about, ok: false, text: `Couldn't set ${label}. ${error}`};
}

/** The tune bar's line about the Kuukou server's sim control; null when there is nothing to say. */
export function controlLine(control: SimControl): {text: string; caution: boolean} | null {
  if (control === null) return null;
  if (control.state === 'held') return {text: 'You have sim control', caution: false};
  return {text: control.to ? 'Another device is tuning' : 'Sim control timed out', caution: true};
}

/** The question asked before taking sim control from another device. */
export function takeoverText(holder: LockHolder | undefined): string {
  if (!holder) return 'Another device has sim control. Take it?';
  const app = holder.app.charAt(0).toUpperCase() + holder.app.slice(1);
  return `${app} on ${holder.device} has sim control. Take it?`;
}

/** A tune waiting for the user's yes to take sim control from another device. */
export interface Takeover {
  about: TuneNote['about'];
  text: string;
}

/** Sim control on the Kuukou server: its state, and taking it over. Absent on the public site and with a direct sim. */
export interface SimLock {
  control: SimControl;
  take(): Promise<boolean>;
}

export interface Tuning {
  radio: RadioSet;
  setRadio(radio: RadioSet): void;
  tune(tune: Tune): void;
  note: TuneNote | null;
  /** Set only behind a Kuukou server. */
  control: {text: string; caution: boolean} | null;
  /** Set when a tap found another device in control: the question, until it is answered by taking control or by the next tune. */
  takeover: Takeover | null;
  /** The user said yes: take control, then make the tune that was waiting. */
  takeControl(): void;
}

/** Null unless the sim is connected: there is then nothing to tune. */
export function useTuning(send: (tune: Tune) => Promise<void>, connected: boolean, lock?: SimLock): Tuning | null {
  const [radio, setRadioState] = useState<RadioSet>(loadRadio);
  const [note, setNote] = useState<TuneNote | null>(null);
  const [waiting, setWaiting] = useState<(Takeover & {tune: Tune}) | null>(null);
  const latest = useRef(0);

  const setRadio = useCallback((next: RadioSet) => {
    setRadioState(next);
    try {
      localStorage.setItem(RADIO_KEY, String(next));
    } catch {
      // Not remembered; it still applies now.
    }
  }, []);

  const tune = useCallback(
    (t: Tune) => {
      const mine = ++latest.current;
      setWaiting(null);
      // Only the latest tune's outcome is shown.
      const show = (n: TuneNote) => {
        if (latest.current === mine) setNote(n);
      };
      send(t).then(
        () => show(tuneNote(t)),
        (e: unknown) => {
          if (e instanceof LockHeldError) {
            if (latest.current === mine) {
              setNote(null);
              setWaiting({about: tuneNote(t).about, text: takeoverText(e.holder), tune: t});
            }
            return;
          }
          show(tuneNote(t, e instanceof Error ? e.message : 'The sim could not be reached.'));
        },
      );
    },
    [send],
  );

  const take = lock?.take;
  const takeControl = useCallback(() => {
    if (!waiting || !take) return;
    const t = waiting.tune;
    const mine = ++latest.current;
    setWaiting(null);
    take().then(
      (held) => {
        if (latest.current !== mine) return;
        if (held) tune(t);
        else setNote(tuneNote(t, 'Sim control was not given.'));
      },
      (e: unknown) => {
        if (latest.current === mine) setNote(tuneNote(t, e instanceof Error ? e.message : 'The sim could not be reached.'));
      },
    );
  }, [waiting, take, tune]);

  // A new connection starts without the last one's outcome (adjusted during render, as state derived from a changed prop).
  const [was, setWas] = useState(connected);
  if (was !== connected) {
    setWas(connected);
    setNote(null);
    setWaiting(null);
  }

  return connected ? {radio, setRadio, tune, note, control: controlLine(lock?.control ?? null), takeover: waiting && {about: waiting.about, text: waiting.text}, takeControl} : null;
}
