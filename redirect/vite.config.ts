// The redirect page that replaces the old site at kokuzu.pages.dev (Cloudflare Pages project "kokuzu").
// npm run build:redirect writes redirect/dist; it is deployed by hand, once.
import {defineConfig} from 'vite';
import {fileURLToPath} from 'node:url';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  // Its own files live under moved/: assets/ redirects to the new site (_redirects).
  build: {outDir: 'dist', emptyOutDir: true, assetsDir: 'moved'},
});
