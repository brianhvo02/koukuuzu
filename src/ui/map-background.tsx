// What lies under the map, and the viewer's choice of it: the MORA shading, EOX's satellite
// imagery or Mapbox's maps (with the viewer's own token).

import {useEffect, useMemo, useRef, useState} from 'react';
import {TileCache, type TileLoader} from '../map/imagery.ts';
import {MAPBOX_STYLES, mapboxTileUrl} from '../map/mapbox.ts';

/**
 * What lies under the map: the MORA shading, satellite imagery (off until chosen, since its tiles
 * come from EOX's server), or Mapbox's maps (only with an access token). Remembered in this
 * browser; the earlier satellite switch carries over.
 */
export type Background = 'mora' | 'satellite' | 'mapbox-outdoors' | 'mapbox-satellite';
const BACKGROUNDS: readonly Background[] = ['mora', 'satellite', 'mapbox-outdoors', 'mapbox-satellite'];
const BACKGROUND_KEY = 'koukuuzu.map.background';
function storedBackground(): Background | undefined {
  try {
    const stored = localStorage.getItem(BACKGROUND_KEY);
    if (BACKGROUNDS.includes(stored as Background)) return stored as Background;
    return localStorage.getItem('koukuuzu.map.imagery') === 'on' ? 'satellite' : undefined;
  } catch {
    return undefined;
  }
}

/** The viewer's Mapbox access token: kept only in this browser, sent only to Mapbox with its tiles. */
const MAPBOX_TOKEN_KEY = 'koukuuzu.mapbox.token';
function storedToken(): string {
  try {
    return localStorage.getItem(MAPBOX_TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

/** The owner's built-in Mapbox token (inlined at build time; empty when none was supplied). */
const BUILT_IN_TOKEN: string = import.meta.env.VITE_MAPBOX_TOKEN ?? '';

/** The token in use: the viewer's own when they pasted one, else the built-in one (when it may be used). */
function effectiveToken(viewerToken: string, builtIn: string): string {
  return viewerToken !== '' ? viewerToken : builtIn;
}

/** The background to start with: the viewer's remembered choice, else Mapbox's outdoors map when a token is in effect, else the MORA shading. */
export function defaultBackground(token: string, stored: Background | undefined): Background {
  if (stored !== undefined && BACKGROUNDS.includes(stored)) return stored;
  return token !== '' ? 'mapbox-outdoors' : 'mora';
}

/** Loads imagery tiles as images; cancelling clears the image's source, which stops its download. */
export const imageLoader: TileLoader<HTMLImageElement> = {
  start(url, loaded, failed) {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => loaded(image);
    image.onerror = () => failed();
    image.src = url;
    return () => {
      image.onload = image.onerror = null;
      image.src = '';
    };
  },
};

/**
 * The background in use (the MORA shading by default), the choice, remembered in this browser,
 * and Mapbox's tiles when chosen with a token. `tileArrived` is called as each Mapbox tile comes,
 * to redraw.
 */
export function useBackground(tileArrived: () => void, dark = false, ownTokenOnly = false) {
  // The built-in token works only on the site it was made for; served from elsewhere, the viewer's own is needed.
  const builtIn = ownTokenOnly ? '' : BUILT_IN_TOKEN;
  const arrived = useRef(tileArrived);
  useEffect(() => {
    arrived.current = tileArrived;
  }, [tileArrived]);
  const [mapboxToken, setMapboxToken] = useState(storedToken);
  const token = effectiveToken(mapboxToken, builtIn);
  const [chosen, setChosen] = useState(() => defaultBackground(effectiveToken(storedToken(), builtIn), storedBackground()));
  const online = chosen === 'satellite' || chosen === 'mapbox-outdoors' || chosen === 'mapbox-satellite';
  const background: Background = online ? chosen : 'mora';
  const mapboxStyle = background === 'mapbox-outdoors' ? (dark ? MAPBOX_STYLES.dark : MAPBOX_STYLES.outdoors) : background === 'mapbox-satellite' ? MAPBOX_STYLES.satellite : undefined;
  const saveToken = (value: string) => {
    setMapboxToken(value);
    try {
      if (value) localStorage.setItem(MAPBOX_TOKEN_KEY, value);
      else localStorage.removeItem(MAPBOX_TOKEN_KEY);
    } catch {
      // Not remembered; it still applies now.
    }
  };
  // Mapbox's tiles for the chosen style and token; none (and no requests) without a token in effect.
  const mapboxCache = useMemo(
    () => (mapboxStyle && token ? new TileCache(imageLoader, () => arrived.current(), undefined, 400, mapboxTileUrl(mapboxStyle, token)) : undefined),
    [mapboxStyle, token],
  );
  useEffect(
    () => () => {
      // Two settles with nothing asked for cancel every load still going.
      mapboxCache?.settle();
      mapboxCache?.settle();
    },
    [mapboxCache],
  );
  const chooseBackground = (b: Background) => {
    setChosen(b);
    try {
      localStorage.setItem(BACKGROUND_KEY, b);
    } catch {
      // Not remembered; it still applies now.
    }
  };
  return {background, chooseBackground, mapboxStyle, mapboxToken, hasBuiltInToken: builtIn !== '', saveToken, mapboxCache};
}

export function BackgroundPicker({background, onChoose, dark = false}: {background: Background; onChoose: (b: Background) => void; dark?: boolean}) {
  return (
    <label className="imagery-switch">
      Background{' '}
      <select value={background} onChange={(e) => onChoose(e.target.value as Background)}>
        <option value="mora">MORA shading</option>
        <option value="satellite">Satellite</option>
        <option value="mapbox-outdoors">{dark ? 'Mapbox dark' : 'Mapbox outdoors'}</option>
        <option value="mapbox-satellite">Mapbox satellite</option>
      </select>
    </label>
  );
}

/** Whether the token field starts open: only when no token is in effect (the viewer's own, or the built-in one). */
export function asksForToken(viewerToken: string, hasBuiltInToken: boolean): boolean {
  return viewerToken === '' && !hasBuiltInToken;
}

/**
 * The viewer's Mapbox token: asked for only when no token is in effect; with the built-in one, an
 * optional way to use their own; once given, kept in this browser with a way to change or forget it.
 */
export function MapboxToken({token, hasBuiltInToken, onSave, why}: {token: string; hasBuiltInToken: boolean; onSave: (token: string) => void; /** Said beside the field while it asks for a token. */ why?: string}) {
  const [editing, setEditing] = useState(asksForToken(token, hasBuiltInToken));
  const [draft, setDraft] = useState('');
  if (!token && hasBuiltInToken && !editing) {
    return (
      <span className="mapbox-token">
        Mapbox tiles use a shared token.{' '}
        <button type="button" onClick={() => setEditing(true)}>
          Use your own Mapbox token
        </button>
      </span>
    );
  }
  if (token && !editing) {
    return (
      <span className="mapbox-token">
        Your Mapbox token is saved in this browser.{' '}
        <button type="button" onClick={() => setEditing(true)}>
          Change
        </button>
      </span>
    );
  }
  return (
    <form
      className="mapbox-token"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(draft.trim());
        setDraft('');
        setEditing(false);
      }}
    >
      {why && !token && <span className="mapbox-token-why">{why}</span>}
      <input type="password" autoComplete="off" spellCheck={false} placeholder="Mapbox access token (pk.…)" aria-label="Mapbox access token" value={draft} onChange={(e) => setDraft(e.target.value)} />
      <button type="submit" disabled={!draft.trim()}>
        Save
      </button>
      {(token || hasBuiltInToken) && (
        <button type="button" onClick={() => setEditing(false)}>
          Cancel
        </button>
      )}
      {token && (
        <button
          type="button"
          onClick={() => {
            onSave('');
            setEditing(!hasBuiltInToken);
          }}
        >
          Forget
        </button>
      )}
    </form>
  );
}
