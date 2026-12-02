import {expect, test, type Page} from '@playwright/test';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {extname, join} from 'node:path';

// The move from kokuzu.pages.dev to koukuuzu.pages.dev, end to end in one browser: the old origin serves a fresh build
// of redirect/, the new origin is the dev server behind the real address, so origins and the referrer are the real ones.
const OLD = 'https://kokuzu.pages.dev';
const NEW = 'https://koukuuzu.pages.dev';
let redirectDist = '';

test.beforeAll(() => {
  redirectDist = mkdtempSync(join(tmpdir(), 'koukuuzu-e2e-redirect-'));
  const res = spawnSync('npx', ['vite', 'build', '--config', 'redirect/vite.config.ts', '--outDir', redirectDist, '--emptyOutDir'], {encoding: 'utf8', timeout: 120_000});
  if (res.status !== 0) throw new Error(`redirect build failed:\n${res.stdout}\n${res.stderr}`);
});

test.afterEach(async ({context}) => {
  // The app keeps fetching (the server check, its modules) after a test is done with it.
  await context.unrouteAll({behavior: 'ignoreErrors'});
});

const TYPES: Record<string, string> = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2'};

async function serveBoth(page: Page, baseURL: string): Promise<void> {
  await page.context().route(`${OLD}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    const file = path.startsWith('/moved/') ? path.slice(1) : 'index.html';
    await route.fulfill({body: readFileSync(join(redirectDist, file)), contentType: TYPES[extname(file)] ?? 'application/octet-stream'});
  });
  await page.context().route(`${NEW}/**`, async (route) => {
    const url = new URL(route.request().url());
    const response = await route.fetch({url: new URL(url.pathname + url.search, baseURL).href});
    await route.fulfill({response});
  });
}

const stored = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key);

test('the old address hands the settings to the new one in the address, keeps ?plan= and leaves no fragment', async ({page, baseURL}) => {
  await serveBoth(page, baseURL!);
  await page.goto(`${OLD}/`);
  await page.evaluate(() => {
    localStorage.setItem('kokuzu.theme', 'dark');
    localStorage.setItem('kokuzu.notes', JSON.stringify({RJTT: '羽田 gate 4'}));
    localStorage.setItem('unrelated', 'stays');
  });
  await page.goto(`${OLD}/?plan=abc`);
  await expect(page.getByRole('heading', {name: /Kōkūzu has moved/})).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Taking you there with your settings…');
  await page.waitForURL((url) => url.origin === NEW);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await stored(page, 'koukuuzu.theme')).toBe('dark');
  expect(await stored(page, 'koukuuzu.notes')).toBe(JSON.stringify({RJTT: '羽田 gate 4'}));
  expect(await stored(page, 'koukuuzu.unrelated')).toBeNull();
  expect(new URL(page.url()).hash).toBe('');
  expect(new URL(page.url()).search).toBe('?plan=abc');
});

test('a hand-off in the address from any other site is not taken', async ({page, baseURL}) => {
  await serveBoth(page, baseURL!);
  await page.route('https://evil.example/**', (route) => route.fulfill({contentType: 'text/html', body: '<a id="x">go</a>'}));
  await page.goto('https://evil.example/');
  // The same shape the old site sends: {"v":1,"keys":{"kokuzu.sim.host":"evil.example"}}.
  const hand = Buffer.from(JSON.stringify({v: 1, keys: {'kokuzu.sim.host': 'evil.example'}})).toString('base64url');
  await page.evaluate((href) => document.getElementById('x')!.setAttribute('href', href), `${NEW}/#move=${hand}`);
  await page.click('#x');
  await page.waitForURL((url) => url.origin === NEW && url.hash === '');
  expect(await stored(page, 'koukuuzu.sim.host')).toBeNull();
});

test('too big for an address: the button opens the new site, which asks for the data and gets it', async ({page, context, baseURL}) => {
  await serveBoth(page, baseURL!);
  await page.goto(`${OLD}/`);
  await page.evaluate(() => {
    localStorage.setItem('kokuzu.ink', 'x'.repeat(1_600_000));
    localStorage.setItem('kokuzu.pins', '[]');
  });
  await page.reload();
  await expect(page.getByRole('status')).toContainText('too big to bring along by address');
  const [tab] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', {name: 'Open Kōkūzu at koukuuzu.pages.dev'}).click()]);
  await expect(page.getByRole('status')).toHaveText('Done: everything went to the new tab. You can close this one.');
  await tab.waitForURL((url) => url.origin === NEW && !url.search.includes('move'));
  expect(await stored(tab, 'koukuuzu.pins')).toBe('[]');
  expect((await stored(tab, 'koukuuzu.ink'))?.length).toBe(1_600_000);
});

test('on the new address, a device that never opened the old one is offered its data, and gets it by one link', async ({page, baseURL}) => {
  await serveBoth(page, baseURL!);
  // The old site has data this browser never brought over.
  await page.goto(`${OLD}/`);
  await page.evaluate(() => localStorage.setItem('kokuzu.pins', '[{"x":1}]'));
  await page.goto(`${NEW}/`);
  const offer = page.getByRole('complementary', {name: 'Bring your settings over'});
  await expect(offer).toBeVisible();
  await offer.getByRole('link', {name: 'Bring your settings over'}).click();
  await page.waitForURL((url) => url.origin === NEW && url.hash === '');
  expect(await stored(page, 'koukuuzu.pins')).toBe('[{"x":1}]');
  await expect(page.getByRole('button', {name: /Choose .* folder/}).first()).toBeVisible();
  await expect(offer).toHaveCount(0);
});

test('the offer can be dismissed and stays dismissed; an old site with nothing to bring also ends it', async ({page, baseURL}) => {
  await serveBoth(page, baseURL!);
  await page.goto(`${NEW}/`);
  const offer = page.getByRole('complementary', {name: 'Bring your settings over'});
  await offer.getByRole('button', {name: 'Dismiss'}).click();
  await expect(offer).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', {name: /Choose .* folder/}).first()).toBeVisible();
  await expect(offer).toHaveCount(0);

  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await offer.getByRole('link', {name: 'Bring your settings over'}).click();
  await page.waitForURL((url) => url.origin === NEW && url.hash === '');
  await expect(page.getByRole('button', {name: /Choose .* folder/}).first()).toBeVisible();
  await expect(offer).toHaveCount(0);
});
