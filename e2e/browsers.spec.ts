// The ship gate's browser check (plan Task 11, step 4), run against the owner's real data in
// every engine Playwright has. Skipped unless asked for:
//
//   KOKUZU_DATA=~/Downloads/Jeppesen npx playwright test -c playwright.browsers.config.ts
//
// It picks Jeppesen/Common through the folder input (the path Safari and Firefox always take),
// opens an airport diagram and an approach, zooms, pans and prints, then shows the map. Screenshots and, in
// Chromium, the printed PDF go to test-results/browsers/ for a look by eye.

import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {expect, test, type Page} from '@playwright/test';

const data = process.env['KOKUZU_DATA'];
const airport = process.env['KOKUZU_AIRPORT'] ?? 'LFBE';
const outDir = join('test-results', 'browsers');

/** A cheap fingerprint of what the chart canvas shows, and how much of it is inked. */
function canvasState(page: Page): Promise<{hash: number; inked: number}> {
  return page.getByTestId('chart-canvas').evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    const d = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    let hash = 0;
    let inked = 0;
    for (let i = 0; i < d.length; i += 4) {
      const dark = d[i + 3]! > 0 && (d[i]! < 200 || d[i + 1]! < 200 || d[i + 2]! < 200);
      if (dark) inked++;
      hash = (hash * 31 + (dark ? i : 0)) | 0;
    }
    return {hash, inked};
  });
}

async function openChart(page: Page, name: RegExp): Promise<void> {
  const button = page.getByRole('navigation', {name: `Charts for ${airport}`}).getByRole('button', {name}).first();
  const label = (await button.textContent())?.trim() ?? '';
  await button.click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByTestId('status-bar')).toContainText(label.split(' ')[0]!, {timeout: 30_000});
  await expect.poll(async () => (await canvasState(page)).inked, {timeout: 30_000}).toBeGreaterThan(1000);
}

test.describe('real data in this browser', () => {
  test.skip(!data, 'Set KOKUZU_DATA to the folder that contains Common/');
  test.setTimeout(240_000);

  test('pick folder, open an airport diagram and an approach, zoom, pan, print', async ({page, browserName}, info) => {
    const tag = info.project.name;
    mkdirSync(outDir, {recursive: true});
    await page.setViewportSize({width: 1400, height: 1000});
    await page.goto('/');
    await page.screenshot({path: join(outDir, `${tag}-start.png`)});
    await page.getByTestId('folder-input').setInputFiles(join(data!, 'Common'));
    const search = page.getByRole('searchbox', {name: 'Airport'});
    await search.fill(airport);
    await page.getByRole('button', {name: new RegExp(`^${airport}\\b`)}).first().click({timeout: 120_000});

    // Index numbers start 10- or, at some airports, 20-, 30- …: x0-9 is the airport diagram.
    await openChart(page, /^\d0-9\b/);
    await page.screenshot({path: join(outDir, `${tag}-airport.png`)});

    // Smoothness: the gaps between animation frames while dragging the zoomed-in airport
    // diagram, one of the densest kinds of chart. Long gaps mean dropped frames. (The
    // 'chart-draw' measure alone undercounts in Chromium, which rasterizes after the call.)
    const canvasBox = (await page.getByTestId('chart-canvas').boundingBox())!;
    for (let i = 0; i < 3; i++) await page.getByRole('button', {name: 'Zoom in'}).click();
    await page.evaluate(() => {
      const w = window as unknown as {frames_: number[]; framing: boolean};
      w.frames_ = [];
      w.framing = true;
      const tick = (t: number) => {
        w.frames_.push(t);
        if (w.framing) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const cx = canvasBox.x + canvasBox.width / 2;
    const cy = canvasBox.y + canvasBox.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= 40; i++) {
      await page.mouse.move(cx - 6 * i, cy - 4 * i);
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(done)));
    }
    await page.mouse.up();
    const frames = await page.evaluate(() => {
      const w = window as unknown as {frames_: number[]; framing: boolean};
      w.framing = false;
      return w.frames_;
    });
    const gaps = frames.slice(1).map((t, i) => t - frames[i]!).sort((x, y) => x - y);
    const p95 = gaps[Math.floor(gaps.length * 0.95)]!;
    console.log(`${tag} ${airport} frames ${frames.length}, median gap ${gaps[gaps.length >> 1]!.toFixed(1)} ms, 95th percentile ${p95.toFixed(1)} ms, slowest ${gaps.at(-1)!.toFixed(1)} ms`);
    // At least 20 frames a second for nearly every frame, and no stall over a tenth of a second.
    expect(p95).toBeLessThan(50);
    expect(gaps.at(-1)!).toBeLessThan(100);
    await page.getByRole('button', {name: 'Fit', exact: true}).click();
    await expect(page.getByTestId('status-bar')).not.toContainText('Chart fonts not found');

    // Approach charts are indexed x1-… to x8-….
    await openChart(page, /^\d[1-8]-\d/);
    await page.screenshot({path: join(outDir, `${tag}-approach.png`)});

    const before = await canvasState(page);
    await page.getByRole('button', {name: 'Zoom in'}).click();
    await expect.poll(async () => (await canvasState(page)).hash).not.toBe(before.hash);
    const zoomed = await canvasState(page);
    const box = (await page.getByTestId('chart-canvas').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 150, box.y + box.height / 2 + 100, {steps: 8});
    await page.mouse.up();
    await expect.poll(async () => (await canvasState(page)).hash).not.toBe(zoomed.hash);
    await page.screenshot({path: join(outDir, `${tag}-zoomed-panned.png`)});

    // Print: the page re-renders the chart for paper on beforeprint.
    await page.emulateMedia({media: 'print'});
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    await expect.poll(async () => (await canvasState(page)).inked).toBeGreaterThan(1000);
    await page.screenshot({path: join(outDir, `${tag}-print.png`), fullPage: true});
    if (browserName === 'chromium') {
      // The page's own @page size, as the print dialog uses it (orientation follows the chart).
      const pdf = await page.pdf({path: join(outDir, `${tag}-print.pdf`), preferCSSPageSize: true});
      // The whole chart on one sheet.
      expect(/\/Count (\d+)/.exec(pdf.toString('latin1'))?.[1]).toBe('1');
    }
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await page.emulateMedia({media: 'screen'});

    // The map around the airport, from the navigation database, then zoomed in on it.
    await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
    const map = page.getByRole('img', {name: `Map around ${airport}`});
    const inkedMap = () =>
      map.evaluate((el) => {
        const canvas = el as HTMLCanvasElement;
        const d = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
        let n = 0;
        // Painted pixels only: a canvas not drawn on yet is transparent black.
        for (let i = 0; i < d.length; i += 4) if (d[i + 3]! > 0 && (d[i]! < 200 || d[i + 1]! < 200 || d[i + 2]! < 200)) n++;
        return n;
      });
    await expect.poll(inkedMap, {timeout: 60_000}).toBeGreaterThan(1000);
    await page.screenshot({path: join(outDir, `${tag}-map.png`)});
    for (let i = 0; i < 4; i++) await page.getByRole('button', {name: 'Zoom in'}).click();
    await page.screenshot({path: join(outDir, `${tag}-map-zoomed.png`)});
    await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Charts'}).click();
    await expect(page.getByTestId('chart-canvas')).toBeVisible();
  });
});
