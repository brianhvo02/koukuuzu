/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_MAPBOX_TOKEN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** The app's version from package.json, set at build time (vite.config.ts `define`). */
declare const __APP_VERSION__: string;
