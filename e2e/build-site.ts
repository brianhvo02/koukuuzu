import {spawnSync} from 'node:child_process';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

/** Longest a fresh build may take; a spec's build hook sets its own timeout above this. */
export const BUILD_TIMEOUT_MS = 120_000;

/**
 * Builds the site into a new temporary directory and returns it. Never dist/: CI deploys dist/ after the
 * browser tests, built with its Mapbox token, and a spec must not replace it with a build that has none.
 * Throws with the build's own output when the build fails.
 */
export function buildSite(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const res = spawnSync('npx', ['vite', 'build', '--outDir', dir, '--emptyOutDir'], {encoding: 'utf8', timeout: BUILD_TIMEOUT_MS});
  if (res.status !== 0) throw new Error(`vite build failed (${res.error?.message ?? `exit ${res.status}`}):\n${res.stdout}\n${res.stderr}`);
  return dir;
}
