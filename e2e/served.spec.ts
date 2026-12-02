import {createReadStream, existsSync, readdirSync, readFileSync, statSync} from 'node:fs';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import {extname, join, relative, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {expect, test, type Locator} from '@playwright/test';
import {fakeKuukouHandler, type FakeFolders} from 'kyouyuu/kuukou/fake-server';
import {buildFixtureFiles} from '../test/fixtures/build.ts';
import {BUILD_TIMEOUT_MS, buildSite} from './build-site.ts';

// Served by Kakunōko: kyouyuu's stand-in answers /kuukou/api/… with the synthetic folders, and a
// fresh build of the site is served beside it under /koukuuzu/, as the real server serves it.
const PREFIX = '/koukuuzu/';
const XPLANE = fileURLToPath(new URL('./fixtures/xplane/Custom Data', import.meta.url));
const APT_DAT = fileURLToPath(new URL('./fixtures/xplane/Global Scenery/Global Airports/Earth nav data/apt.dat', import.meta.url));
const TYPES: Record<string, string> = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.wasm': 'application/wasm'};

let server: http.Server;
let origin: string;

function filesUnder(dir: string): string[] {
  return readdirSync(dir, {withFileTypes: true}).flatMap((e) => (e.isDirectory() ? filesUnder(join(dir, e.name)) : [join(dir, e.name)]));
}

test.beforeAll(async () => {
  test.setTimeout(BUILD_TIMEOUT_MS + 30_000);
  // Its own build directory, never dist/ (what CI deploys).
  const dist = buildSite('koukuuzu-e2e-served-');
  const folders: FakeFolders = {
    jeppesen: Object.fromEntries(buildFixtureFiles().map(({path, bytes}) => [path.replace(/^Jeppesen\//, ''), bytes])),
    'xplane-airports': {'apt.dat': readFileSync(APT_DAT, 'utf8')},
    xplane: Object.fromEntries(filesUnder(XPLANE).map((f) => [relative(XPLANE, f).split(sep).join('/'), readFileSync(f, 'utf8')])),
  };
  const kuukou = fakeKuukouHandler(folders);
  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname.startsWith('/kuukou/')) {
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      void kuukou(new Request(url, {method: req.method, headers})).then(async (r) => {
        res.writeHead(r.status, Object.fromEntries(r.headers));
        res.end(Buffer.from(await r.arrayBuffer()));
      });
      return;
    }
    const pathname = decodeURIComponent(url.pathname);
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

/** Class D blue pixels (CTRs are drawn like class D) in a square band round the map's centre, in chart units (the map first shows 25 either side). */
function bluePixelsAround(map: Locator, inner: number, outer: number): Promise<number> {
  return map.evaluate(
    (el, {inner, outer}) => {
      const canvas = el as HTMLCanvasElement;
      const d = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      const perUnit = Math.min(canvas.width, canvas.height) / 50;
      let n = 0;
      for (let py = 0; py < canvas.height; py++) {
        for (let px = 0; px < canvas.width; px++) {
          const r = Math.max(Math.abs((px - canvas.width / 2) / perUnit), Math.abs((canvas.height / 2 - py) / perUnit));
          if (r < inner || r > outer) continue;
          const i = (py * canvas.width + px) * 4;
          const [R, G, B] = [d[i]!, d[i + 1]!, d[i + 2]!];
          if (B > R + 50 && G > R + 20 && B > G + 25) n++;
        }
      }
      return n;
    },
    {inner, outer},
  );
}

test('served by Kakunōko: both folders open with no picker, the X-Plane CTR is drawn and a Jeppesen chart opens', async ({page}) => {
  const failed: string[] = [];
  page.on('response', (res) => {
    // An airport without a CIFP file answers 404, which is an ordinary outcome (the app then has no CIFP procedures for it).
    if (res.status() >= 400 && !res.url().includes('/xplane/CIFP/')) failed.push(`${res.status()} ${res.url()}`);
  });
  await page.goto(`${origin}${PREFIX}`);
  const status = page.getByTestId('status-bar');
  await expect(status).toContainText('X-Plane 2611');
  // The server holds the folders: no picker, no Change folder, no licence lines here.
  await expect(page.getByRole('button', {name: /^Choose .* folder…$/})).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Change folder'})).toHaveCount(0);
  await expect(page.getByText(/needs your own valid/)).toHaveCount(0);

  // KXPL is X-Plane's alone; its CTR is drawn round it.
  await page.getByRole('searchbox', {name: 'Airport'}).fill('KXPL');
  await page.getByRole('button', {name: /KXPL/}).click();
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  const map = page.getByRole('img', {name: 'Map around KXPL'});
  await expect(map).toBeVisible();
  // The CTR is 8' of longitude by 6' of latitude: about 3.2 by 3.8 chart units either side.
  await expect.poll(() => bluePixelsAround(map, 2.5, 5)).toBeGreaterThan(50);

  // The live-sim group shows, reached through the server: Connect, with no Host to set.
  await expect(page.getByRole('button', {name: 'Connect to X-Plane'})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Host'})).toHaveCount(0);
  // The site's built-in Mapbox token doesn't work here: Mapbox asks for the viewer's own.
  await page.getByLabel('Background').selectOption('mapbox-outdoors');
  await expect(page.getByText('Served from your Kakunōko, the Mapbox map needs your own Mapbox token.')).toBeVisible();

  // A Jeppesen chart, read from the server with range requests.
  await page.getByRole('searchbox', {name: 'Airport'}).fill('KTST');
  await page.getByRole('button', {name: /KTST/}).click();
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Charts'}).click();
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
  // Not connected to the sim, so nothing to tune on the Info tab (connected, the buttons take the server's sim control).
  await page.getByRole('navigation', {name: 'Charts for KTST'}).getByRole('tab', {name: 'Info'}).click();
  await expect(page.locator('.tune, .tune-bar')).toHaveCount(0);
  expect(failed).toEqual([]);
});

test('served by Kakunōko with apt.dat: the index path runs with no missing-file or read error', async ({page}) => {
  const aptDatResponses: number[] = [];
  page.on('response', (res) => {
    if (res.url().includes('/kuukou/api/files/xplane-airports/apt.dat')) aptDatResponses.push(res.status());
  });
  await page.goto(`${origin}${PREFIX}`);
  const status = page.getByTestId('status-bar');
  await expect(status).toContainText('X-Plane 2611');
  await page.getByRole('searchbox', {name: 'Airport'}).fill('KTST');
  await page.getByRole('button', {name: /KTST/}).click();
  // The worker reads apt.dat from the server in the background; wait for that request to land.
  await expect.poll(() => aptDatResponses.length).toBeGreaterThan(0);
  await expect(status).not.toContainText("apt.dat isn't available from Kakunōko yet");
  await expect(status).not.toContainText("Couldn't read");
  expect(aptDatResponses.filter((code) => code >= 400)).toEqual([]);
  // The index completed: KXPL, which only X-Plane has, shows the global airports' name and runway.
  await page.getByRole('searchbox', {name: 'Airport'}).fill('KXPL');
  await page.getByRole('button', {name: /KXPL/}).click();
  await expect(page.getByText('Xplane Field').first()).toBeVisible();
  await expect(page.getByRole('list', {name: 'Runways'})).toContainText('09/27');
});

test('family bar: served by Kakunōko it links home, and leaves out the apps Kakunōko reports unavailable, and Kōhō unless it serves it', async ({page}) => {
  await page.goto(`${origin}${PREFIX}`);
  const bar = page.locator('.app-header kk-family-bar');
  await expect(bar).toHaveAttribute('mode', 'home');
  // Kyōyū's stand-in reports no apps: only Kōhō, which Kakunōko doesn't serve unless it says so, is left out.
  await expect(bar).toHaveAttribute('unavailable', 'kouhou');
  await page.route('**/kuukou/api/server', async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    await route.fulfill({response: res, json: {...body, apps: {kouro: {available: true}, koukuuzu: {available: true}, kansei: {available: false}}}});
  });
  await page.reload();
  await expect(page.locator('.app-header kk-family-bar')).toHaveAttribute('unavailable', 'kansei kouhou');
  await page.unroute('**/kuukou/api/server');
  await page.route('**/kuukou/api/server', async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    await route.fulfill({response: res, json: {...body, apps: {kansei: {available: false}, kouhou: {available: true}}}});
  });
  await page.reload();
  await expect(page.locator('.app-header kk-family-bar')).toHaveAttribute('unavailable', 'kansei');
});

test('family bar: served by Kakunōko it is drawn in home mode from the start, never public first', async ({page}) => {
  await page.addInitScript(() => {
    const modes: string[] = [];
    (window as unknown as {barModes: string[]}).barModes = modes;
    new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) if (n instanceof Element) for (const bar of [n, ...n.querySelectorAll('kk-family-bar')]) if (bar.localName === 'kk-family-bar') modes.push(bar.getAttribute('mode') ?? '');
      for (const r of records) if (r.type === 'attributes' && (r.target as Element).localName === 'kk-family-bar') modes.push((r.target as Element).getAttribute('mode') ?? '');
    }).observe(document, {subtree: true, childList: true, attributes: true, attributeFilter: ['mode']});
  });
  await page.goto(`${origin}${PREFIX}`);
  await expect(page.locator('.app-header kk-family-bar')).toHaveAttribute('mode', 'home');
  expect(await page.evaluate(() => (window as unknown as {barModes: string[]}).barModes.filter((m) => m !== 'home'))).toEqual([]);
});
