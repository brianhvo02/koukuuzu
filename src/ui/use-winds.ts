// Owns the GFS reader for the winds-aloft layer. Opt-in: nothing touches the network until the layer
// is on. Whenever the layer, level or time changes the old field is dropped at once (never stale
// barbs), and a reply that is no longer the latest request is ignored. The fetch/clear/guard
// decision lives in a plain loader so it can be unit-tested without a React renderer.

import {useEffect, useRef, useState} from 'react';
import {createGfsFields, type GfsFields, type WindField} from 'kyouyuu/gfs/fields';
import type {GribField} from 'kyouyuu/gfs/grib2';
import {latestOnly} from './latest.ts';

export type WindsStatus = 'off' | 'loading' | 'ready' | 'unavailable';

export interface WindsState {
  field: WindField | undefined;
  status: WindsStatus;
  /** The pressure level (hPa) the published field was fetched at; the label and the barbs use this, never the picker's. */
  level?: number;
}

export interface UseWinds extends Omit<WindsState, 'level'> {
  on: boolean;
  setOn(on: boolean): void;
  /** The picker's level (what the next fetch will use). */
  level: number;
  /** The level the current field was fetched at; undefined until ready. */
  fetchedLevel: number | undefined;
  setLevel(hpa: number): void;
  time: number;
  setTime(validMs: number): void;
}

export interface WindsDeps {
  fetch?: typeof fetch;
  now?: () => Date;
  decode?: (bytes: Uint8Array) => GribField | undefined;
  /** Test seam: a GfsFields-like source used instead of building the real reader. Unset in production. */
  fields?: Pick<GfsFields, 'windField'>;
}

export const OFF_STATE: WindsState = {field: undefined, status: 'off'};

/** Each load() supersedes the previous one: off clears and fetches nothing; on clears, then fetches and publishes the result only if still the latest. */
export function createWindsLoader(gfs: Pick<GfsFields, 'windField'>, publish: (state: WindsState) => void): {load(on: boolean, level: number, time: number): void} {
  const windsRequest = latestOnly();
  return {
    load(on, level, time) {
      const current = windsRequest();
      if (!on) {
        publish(OFF_STATE);
        return;
      }
      publish({field: undefined, status: 'loading'});
      gfs
        .windField(level, time)
        .then((field) => {
          if (current()) publish(field ? {field, status: 'ready', level} : {field: undefined, status: 'unavailable'});
        })
        .catch(() => {
          if (current()) publish({field: undefined, status: 'unavailable'});
        });
    },
  };
}

export function useWinds(deps: WindsDeps = {}): UseWinds {
  const [on, setOn] = useState(false);
  const [level, setLevel] = useState(250);
  const [time, setTime] = useState(() => (deps.now?.() ?? new Date()).getTime());
  const [state, setState] = useState<WindsState>(OFF_STATE);
  const gfs = useRef<Pick<GfsFields, 'windField'> | null>(null);
  gfs.current ??= deps.fields ?? createGfsFields(deps.fetch ?? window.fetch.bind(window), deps.now ?? (() => new Date()), deps.decode);
  const loader = useRef<ReturnType<typeof createWindsLoader> | null>(null);
  loader.current ??= createWindsLoader(gfs.current, setState);

  useEffect(() => {
    loader.current?.load(on, level, time);
  }, [on, level, time]);

  return {on, setOn, level, setLevel, time, setTime, field: state.field, status: state.status, fetchedLevel: state.level};
}
