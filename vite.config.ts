import {execSync} from 'node:child_process';
import {readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join, relative, resolve, sep} from 'node:path';
import react from '@vitejs/plugin-react';
import {projectJsonPlugin} from 'kyouyuu/project';
import {defineConfig, type Connect, type Plugin} from 'vite';
import {HAZARDS_PATH, relayHazards, relayWx, WX_PATH} from 'kyouyuu/wx/upstream';

/** Serves the weather relays (/wx and /wx/hazards) from the dev and preview servers, as the Pages Functions do when deployed. */
function wxRelay(): Plugin {
  const handle: Connect.NextHandleFunction = (req, res, next) => {
    const url = new URL(req.url ?? '', 'http://localhost');
    const relay = url.pathname === WX_PATH ? relayWx : url.pathname === HAZARDS_PATH ? relayHazards : undefined;
    if (!relay || req.method !== 'GET') return next();
    void relay(url.search).then(({status, body}) => {
      res.writeHead(status, {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'});
      res.end(body);
    });
  };
  return {
    name: 'koukuuzu-wx-relay',
    configureServer: (server) => void server.middlewares.use(handle),
    configurePreviewServer: (server) => void server.middlewares.use(handle),
  };
}

/** `<package.json version>+<git short sha>`, or `+unknown` when git is unavailable. */
function buildVersion(): string {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as {version: string};
  let sha = 'unknown';
  try {
    sha = execSync('git rev-parse --short HEAD', {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim() || 'unknown';
  } catch {
    // No git (or not a checkout): the version still says which package version it is.
  }
  return `${pkg.version}+${sha}`;
}

function listFiles(dir: string): string[] {
  return readdirSync(dir, {withFileTypes: true}).flatMap((e) => (e.isDirectory() ? listFiles(join(dir, e.name)) : [join(dir, e.name)]));
}

/** Writes dist/kuukou-files.json, the list a self-hosted Kuukou server uses to download and cache the built site. */
function kuukouFiles(): Plugin {
  let outDir = 'dist';
  return {
    name: 'koukuuzu-kuukou-files',
    apply: 'build',
    configResolved: (config) => void (outDir = resolve(config.root, config.build.outDir)),
    closeBundle() {
      const files = listFiles(outDir)
        .map((f) => relative(outDir, f).split(sep).join('/'))
        .filter((f) => f !== 'kuukou-files.json')
        .sort();
      writeFileSync(join(outDir, 'kuukou-files.json'), `${JSON.stringify({version: buildVersion(), files}, null, 2)}\n`);
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  // Relative URLs, so the built site works from any origin and path (koukuuzu.pages.dev, or a Kuukou server's sub-path).
  base: './',
  // The app's version, shown in the status bar (vX.Y.Z, from package.json at build time).
  define: {__APP_VERSION__: JSON.stringify((JSON.parse(readFileSync('package.json', 'utf8')) as {version: string}).version)},
  plugins: [
    react(),
    wxRelay(),
    // project.json for the Kuukou dashboard, from package.json, CHANGELOG.md, ROADMAP.md and the README's Features.
    projectJsonPlugin({id: 'koukuuzu', name: 'Kōkūzu (航空図)', summary: 'A browser chart viewer and moving map for your own Jeppesen charts and X-Plane navigation data, with an X-Plane 12 companion.', url: 'https://koukuuzu.pages.dev'}),
    kuukouFiles(),
  ],
  worker: {format: 'es'},
});
