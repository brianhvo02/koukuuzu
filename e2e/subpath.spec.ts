import {createReadStream, existsSync, mkdtempSync, statSync} from 'node:fs';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import {extname, join, sep} from 'node:path';
import {expect, test} from '@playwright/test';
import {buildFixtureFolder} from '../test/fixtures/build.ts';
import {BUILD_TIMEOUT_MS, buildSite} from './build-site.ts';

// The built site is relative-URL only, so it works from any origin and path. This serves a fresh build
// under /apps/koukuuzu/ with a small static server, as a self-hosted server would.
const PREFIX = '/apps/koukuuzu/';
const TYPES: Record<string, string> = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.wasm': 'application/wasm'};

let server: http.Server;
let origin: string;
let jeppesen: string;
let dist: string;

test.beforeAll(async () => {
  test.setTimeout(BUILD_TIMEOUT_MS + 30_000);
  // The build is what is under test, so it is made here rather than assumed to exist, in its own
  // directory: dist/ is what CI deploys, built with the Mapbox token this build lacks.
  dist = buildSite('koukuuzu-e2e-sub-dist-');
  jeppesen = buildFixtureFolder(mkdtempSync(join(tmpdir(), 'koukuuzu-e2e-sub-')));
  server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    const rel = pathname.startsWith(PREFIX) ? pathname.slice(PREFIX.length) : null;
    const file = rel === null ? null : join(dist, rel || 'index.html');
    if (!file || !file.startsWith(dist + sep) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404).end('Not found');
      return;
    }
    res.writeHead(200, {'content-type': TYPES[extname(file)] ?? 'application/octet-stream'});
    createReadStream(file).pipe(res);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.afterAll(() => void server.close());

test('the built site works from a sub-path', async ({page}) => {
  const failed: string[] = [];
  const basemaps: string[] = [];
  page.on('response', (res) => {
    // The app asks whether a Kuukou server serves it; this plain static server says no with a 404, as any other host does.
    if (res.status() >= 400 && !res.url().endsWith('/apps/kuukou/api/server')) failed.push(`${res.status()} ${res.url()}`);
    if (res.url().includes('basemap')) basemaps.push(res.url());
  });
  await page.goto(`${origin}${PREFIX}`);
  await page.getByTestId('folder-input').setInputFiles(jeppesen);
  await page.getByRole('searchbox', {name: 'Airport'}).fill('KTST');
  await page.getByRole('button', {name: /KTST/}).click();
  await page.getByRole('button', {name: /AIRPORT/}).click();
  await expect
    .poll(() =>
      page.getByTestId('chart-canvas').evaluate((el) => {
        const canvas = el as HTMLCanvasElement;
        const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
        for (let i = 0; i < data.length; i += 4) if (data[i + 3]! > 0 && (data[i]! < 200 || data[i + 1]! < 200 || data[i + 2]! < 200)) return true;
        return false;
      }),
    )
    .toBe(true);
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  await expect.poll(() => basemaps.length).toBeGreaterThan(0);
  expect(basemaps[0]).toContain(`${PREFIX}basemap`);
  expect(failed).toEqual([]);
});

test('the build lists its files for a Kuukou server', async ({request}) => {
  const res = await request.get(`${origin}${PREFIX}kuukou-files.json`);
  const {version, files} = (await res.json()) as {version: string; files: string[]};
  expect(version).toMatch(/^\d+\.\d+\.\d+\+[0-9a-f]+$|\+unknown$/);
  expect(files).toContain('index.html');
  expect(files).toContain('basemap.json');
  expect(files).not.toContain('kuukou-files.json');
  expect(files.filter((f) => f.startsWith('assets/')).length).toBeGreaterThan(0);
  for (const f of files) expect(existsSync(join(dist, f))).toBe(true);
});
