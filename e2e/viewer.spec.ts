import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {expect, test, type Locator, type Page} from '@playwright/test';
import {buildFixtureFiles, buildFixtureFolder, FIXTURE} from '../test/fixtures/build.ts';

// A valid v1100 .fms over the fixture's airports (KTST → KNOC) with a far enroute fix (ENRUT, ~80 NM NE):
// the route spans WELL beyond the single-airport FIT_NM (±25 NM), so "whole-route framed" is distinct from "origin-framed".
const PLAN_FMS = fileURLToPath(new URL('./fixtures/plan.fms', import.meta.url));

// A synthetic X-Plane folder, written by hand: KTST and an X-Plane-only KXPL, a CTR, a D, a class A box and a centre sector.
const XPLANE = fileURLToPath(new URL('./fixtures/xplane', import.meta.url));

let jeppesen: string;

test.beforeAll(() => {
  jeppesen = buildFixtureFolder(mkdtempSync(join(tmpdir(), 'koukuuzu-e2e-')));
});

/** Opens the fixture Jeppesen folder and KTST; with `xplane`, the synthetic X-Plane folder too, which the sim, flight plan and weather features need. */
async function openFixture(page: Page, options: {xplane?: boolean} = {}): Promise<void> {
  await page.goto('/');
  await page.getByTestId('folder-input').setInputFiles(jeppesen);
  if (options.xplane) await addXplane(page);
  await page.getByRole('searchbox', {name: 'Airport'}).fill('KTST');
  await page.getByRole('button', {name: /KTST/}).click();
}

/** Adds the synthetic X-Plane folder from the header, once the app is open, and waits for it to open. */
async function addXplane(page: Page): Promise<void> {
  await expect(page.getByRole('searchbox', {name: 'Airport'})).toBeVisible();
  await page.getByTestId('xplane-folder-input').setInputFiles(XPLANE);
  await expect(page.getByTestId('status-bar')).toContainText('X-Plane 2611');
}

/** Counts pixels darker than the table colour round the chart (any channel under 200): what the chart draws. */
function inkedPixels(page: Page): Promise<number> {
  return page.getByTestId('chart-canvas').evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    let n = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i + 3]! > 0 && (data[i]! < 200 || data[i + 1]! < 200 || data[i + 2]! < 200)) n++;
    return n;
  });
}

test('pick folder, search, open chart, canvas is non-blank', async ({page}) => {
  await openFixture(page);
  await page.getByRole('button', {name: /AIRPORT/}).click();
  await expect(page.getByTestId('status-bar')).toContainText('10-9');
  await expect(page.getByTestId('status-bar')).toContainText('Chart fonts not found');
  await expect.poll(() => inkedPixels(page)).toBeGreaterThan(0);
});

test('the chart rendered for printing survives the page re-laying out for print', async ({page}) => {
  await openFixture(page);
  await page.getByRole('button', {name: /AIRPORT/}).click();
  await expect.poll(() => inkedPixels(page)).toBeGreaterThan(0);
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  const printed = await inkedPixels(page);
  expect(printed).toBeGreaterThan(0);
  // Print layout resizes the canvas element; that must not wipe the print render.
  await page.emulateMedia({media: 'print'});
  await page.setViewportSize({width: 700, height: 500});
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  expect(await inkedPixels(page)).toBe(printed);
  // And the printed page shows it: nothing collapses or clips the canvas in print layout.
  const shot = (await page.screenshot({fullPage: true})).toString('base64');
  const dark = await page.evaluate(async (b64) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i]! < 128 && d[i + 1]! < 128 && d[i + 2]! < 128) n++;
    return n;
  }, shot);
  expect(dark).toBeGreaterThan(100);
});

test('status bar warns when the line styles and symbol pictures are missing', async ({page}) => {
  const bare = buildFixtureFolder(mkdtempSync(join(tmpdir(), 'koukuuzu-e2e-bare-')));
  rmSync(join(bare, 'Common', 'TerminalCharts', 'jeppesen.tls'));
  rmSync(join(bare, 'Common', 'TerminalCharts', 'lssdef.tcl'));
  await page.goto('/');
  await page.getByTestId('folder-input').setInputFiles(bare);
  await page.getByRole('searchbox', {name: 'Airport'}).fill('KTST');
  await page.getByRole('button', {name: /KTST/}).click();
  await page.getByRole('button', {name: /AIRPORT/}).click();
  await expect(page.getByTestId('status-bar')).toContainText('Line styles not found');
  await expect(page.getByTestId('status-bar')).toContainText('Line symbols not found');
});

test('status bar has no line-style warning when the files are there', async ({page}) => {
  await openFixture(page);
  await page.getByRole('button', {name: /AIRPORT/}).click();
  await expect(page.getByTestId('status-bar')).toContainText('10-9');
  await expect(page.getByTestId('status-bar')).not.toContainText('Line symbols not found');
  await expect(page.getByTestId('status-bar')).not.toContainText('Line styles not found');
});

test('toggling hidden text keeps the zoom and pan', async ({page}) => {
  await openFixture(page);
  await page.getByRole('button', {name: /DASHED/}).click();
  await expect.poll(() => inkedPixels(page)).toBeGreaterThan(0);
  await page.getByRole('button', {name: 'Zoom in'}).click();
  await page.getByRole('button', {name: 'Zoom in'}).click();
  const fingerprint = () =>
    page.getByTestId('chart-canvas').evaluate((el) => {
      const c = el as HTMLCanvasElement;
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let h = 0;
      for (let i = 0; i < d.length; i += 4) h = (h * 31 + (d[i]! < 200 ? i : 0)) | 0;
      return h;
    });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const zoomed = await fingerprint();
  const toggle = page.getByRole('checkbox', {name: 'Show hidden text'});
  await toggle.check();
  await toggle.uncheck();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  expect(await fingerprint()).toBe(zoomed);
});

test('the folder can be changed after one is open', async ({page}) => {
  await openFixture(page);
  await page.getByRole('button', {name: 'Change folder'}).click();
  await expect(page.getByRole('menuitem', {name: 'Jeppesen folder…'})).toBeVisible();
  await page.getByTestId('folder-input').setInputFiles(jeppesen);
  await page.getByRole('searchbox', {name: 'Airport'}).fill('KTST');
  await page.getByRole('button', {name: /KTST/}).click();
  await page.getByRole('button', {name: /AIRPORT/}).click();
  await expect.poll(() => inkedPixels(page)).toBeGreaterThan(0);
});

test('printing asks for landscape paper for a wide chart and portrait for a tall one', async ({page}) => {
  await openFixture(page);
  const printedPage = async (chart: RegExp) => {
    await page.getByRole('button', {name: chart}).click();
    await expect.poll(() => inkedPixels(page)).toBeGreaterThan(0);
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    // preferCSSPageSize: use the page's own @page size, as the browser's print dialog does.
    const pdf = (await page.pdf({preferCSSPageSize: true})).toString('latin1');
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    const box = /\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/.exec(pdf)!;
    return Number(box[1]) > Number(box[2]) ? 'landscape' : 'portrait';
  };
  expect(await printedPage(/AIRPORT/)).toBe('portrait');
  expect(await printedPage(/DASHED/)).toBe('landscape');
});

test('while a chart opens the view says which one, not the search prompt', async ({page}) => {
  await openFixture(page);
  // Record every text the placeholder shows from the click on, however briefly.
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as {seen: string[]}).seen = seen;
    const view = document.querySelector('.chart-view')!;
    new MutationObserver(() => {
      const p = view.querySelector('.placeholder');
      if (p?.textContent) seen.push(p.textContent);
    }).observe(view, {childList: true, subtree: true, characterData: true});
  });
  await page.getByRole('button', {name: /AIRPORT/}).click();
  await expect.poll(() => inkedPixels(page)).toBeGreaterThan(0);
  const seen = await page.evaluate(() => (window as unknown as {seen: string[]}).seen);
  expect(seen).toContain('Opening KTST 10-9 AIRPORT…');
  expect(seen.some((t) => t.startsWith('Search for'))).toBe(false);
});

test('the folder screen says the charts need your own licence and stay on this computer', async ({page}) => {
  await page.goto('/');
  await expect(page.getByText('Reads Jeppesen terminal charts from your own copy on this computer, which needs your own valid Jeppesen licence. Nothing is uploaded.')).toBeVisible();
  await expect(page.getByText('Reads the navigation data from your own X-Plane folder, which needs your own valid licence for that data. Nothing is uploaded.')).toBeVisible();
});

test('the status bar shows the app version', async ({page}) => {
  await openFixture(page);
  await expect(page.getByTestId('status-bar').getByTitle('Kōkūzu version')).toHaveText(/^v\d+\.\d+\.\d+$/);
});

test('a folder dialog that fails says so instead of doing nothing', async ({page}) => {
  await page.addInitScript(() => {
    (window as unknown as {showDirectoryPicker: () => Promise<never>}).showDirectoryPicker = () =>
      Promise.reject(new DOMException('The folder could not be read.', 'NotReadableError'));
  });
  await page.goto('/');
  await page.getByRole('button', {name: 'Choose Jeppesen folder…'}).click();
  await expect(page.getByRole('alert')).toContainText("Couldn't open the folder: The folder could not be read.");
});

test('cancelling the folder dialog shows no error', async ({page}) => {
  await page.addInitScript(() => {
    (window as unknown as {showDirectoryPicker: () => Promise<never>}).showDirectoryPicker = () => Promise.reject(new DOMException('cancelled', 'AbortError'));
  });
  await page.goto('/');
  await page.getByRole('button', {name: 'Choose Jeppesen folder…'}).click();
  await page.waitForTimeout(200);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('the zoom buttons sit beside the chart, never over it', async ({page}) => {
  await openFixture(page);
  await page.getByRole('button', {name: /AIRPORT/}).click();
  await expect.poll(() => inkedPixels(page)).toBeGreaterThan(0);
  const canvas = (await page.getByTestId('chart-canvas').boundingBox())!;
  for (const name of ['Zoom in', 'Zoom out', 'Fit']) {
    const b = (await page.getByRole('button', {name, exact: true}).boundingBox())!;
    const overlaps = b.x < canvas.x + canvas.width && b.x + b.width > canvas.x && b.y < canvas.y + canvas.height && b.y + b.height > canvas.y;
    expect(overlaps, name).toBe(false);
  }
});

test('each redraw is timed as a chart-draw performance measure', async ({page}) => {
  await openFixture(page);
  await page.getByRole('button', {name: /AIRPORT/}).click();
  await expect.poll(() => inkedPixels(page)).toBeGreaterThan(0);
  const before = await page.evaluate(() => performance.getEntriesByName('chart-draw').length);
  expect(before).toBeGreaterThan(0);
  await page.getByRole('button', {name: 'Zoom in'}).click();
  await expect.poll(() => page.evaluate(() => performance.getEntriesByName('chart-draw').length)).toBeGreaterThan(before);
});

test('a VFR-only airfield can be found and its VFR chart opens', async ({page}) => {
  await page.goto('/');
  await page.getByTestId('folder-input').setInputFiles(jeppesen);
  await page.getByRole('searchbox', {name: 'Airport'}).fill('fieldtown');
  await page.getByRole('button', {name: /KVFR/}).click();
  const list = page.getByRole('navigation', {name: 'Charts for KVFR'});
  await expect(list.getByRole('heading', {name: 'VFR', exact: true})).toBeVisible();
  await list.getByRole('button', {name: /19-1 VFR AERODROME CHART/}).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByTestId('status-bar')).toContainText('KVFR 19-1');
  await expect.poll(() => inkedPixels(page)).toBeGreaterThan(1000);
});

test('the airport panel shows the navigation database: elevation, variation, position and runways', async ({page}) => {
  await openFixture(page);
  // The airport's details are on the Info tab.
  await page.getByRole('tab', {name: 'Info'}).click();
  const panel = page.getByRole('region', {name: 'Airport details'});
  await expect(panel).toContainText('Elevation 412 ft');
  await expect(panel).toContainText('Variation 13.5° E');
  await expect(panel).toContainText('37°30.0′ N 122°15.0′ W');
  await expect(panel.getByRole('list', {name: 'Runways'}).getByRole('listitem')).toHaveText(['10/28 7,001 × 150 ft']);
  await expect(panel.getByRole('list', {name: 'Frequencies'}).getByRole('listitem')).toHaveText(['ATIS 127.65', 'Test Ground 121.8', 'Test Tower 118.3, 120.1']);
  await expect(panel.getByRole('list', {name: 'ILS'}).getByRole('listitem')).toHaveText(['10 ITST 109.5, course 100°, glideslope 3.00°']);
  await expect(panel).toContainText('Navigation data cycle 2611');
});

test('the chart list has a tab for airport information and one for each category of chart', async ({page}) => {
  await openFixture(page);
  const charts = page.getByRole('navigation', {name: 'Charts for KTST'});
  const tabs = charts.getByRole('tablist', {name: 'Chart categories'});
  // Info first, then the folder's categories under their short names, in flight order (the fixture's
  // catalog lists its STAR chart first; the tab goes after APT all the same).
  await expect(tabs.getByRole('tab')).toHaveText(['Info', 'APT', 'STAR', 'APP']);
  // It opens on the airport's own charts, and shows only those.
  await expect(tabs.getByRole('tab', {name: 'APT'})).toHaveAttribute('aria-selected', 'true');
  await expect(charts.getByRole('button', {name: /10-9 AIRPORT/})).toBeVisible();
  await expect(charts.getByRole('button', {name: /ILS RWY 10/})).toHaveCount(0);
  // Another tab shows that category instead.
  await tabs.getByRole('tab', {name: 'APP'}).click();
  await expect(charts.getByRole('button', {name: /ILS RWY 10/})).toBeVisible();
  await expect(charts.getByRole('button', {name: /10-9 AIRPORT/})).toHaveCount(0);
  // Arrow keys move along the bar, in the tabs' order.
  await page.keyboard.press('ArrowLeft');
  await expect(tabs.getByRole('tab', {name: 'STAR'})).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(tabs.getByRole('tab', {name: 'APT'})).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(tabs.getByRole('tab', {name: 'Info'})).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('region', {name: 'Airport details'})).toBeVisible();
});

test("a chart opened from elsewhere brings its tab forward: a destination approach from the flight strip", async ({page}) => {
  await openFixture(page, {xplane: true});
  const charts = page.getByRole('navigation', {name: 'Charts for KTST'});
  await expect(charts.getByRole('tab', {name: 'APT'})).toHaveAttribute('aria-selected', 'true');
  await flightPlanInput(page).setInputFiles({name: 'toktst.fms', mimeType: 'text/plain', buffer: Buffer.from(PLAN_TO_KTST)});
  // Loading the plan shows its origin (KNOC); pick the destination so the list is KTST's again, on its default tab.
  await page.locator('.load-flightplan-route').getByRole('button', {name: 'KTST'}).click();
  await expect(charts.getByRole('tab', {name: 'APT'})).toHaveAttribute('aria-selected', 'true');
  const approaches = page.locator('.load-flightplan-approaches');
  await approaches.locator('summary').click();
  await approaches.getByRole('button').filter({hasText: 'ILS RWY 10'}).click();
  const ktst = page.getByRole('navigation', {name: 'Charts for KTST'});
  await expect(ktst.getByRole('tab', {name: 'APP'})).toHaveAttribute('aria-selected', 'true');
  await expect(ktst.getByRole('button', {name: /ILS RWY 10/})).toHaveAttribute('aria-current', 'true');
});

test('search finds an airport with no charts, says so, and still shows its details', async ({page}) => {
  await openFixture(page);
  await page.getByRole('searchbox', {name: 'Airport'}).fill('quietville');
  const result = page.getByRole('button', {name: /KNOC/});
  await expect(result).toContainText('no charts');
  await result.click();
  const list = page.getByRole('navigation', {name: 'Charts for KNOC'});
  await expect(list).toContainText('No charts for this airport.');
  await expect(page.getByRole('region', {name: 'Airport details'})).toContainText('Elevation 50 ft');
});

test('the map shows the airport and what is around it; clicking another airport selects it', async ({page}) => {
  await openFixture(page);
  const switcher = page.getByRole('group', {name: 'View'});
  await switcher.getByRole('button', {name: 'Map'}).click();
  await expect(switcher.getByRole('button', {name: 'Map'})).toHaveAttribute('aria-pressed', 'true');
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect(map).toBeVisible();
  await expect
    .poll(() =>
      map.evaluate((el) => {
        const canvas = el as HTMLCanvasElement;
        const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
        let n = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i]! < 200 || data[i + 1]! < 200 || data[i + 2]! < 200) n++;
        return n;
      }),
    )
    .toBeGreaterThan(200);

  // The airport's procedure list arrives after the map and can change the toolbar above it, moving the map:
  // wait for it before measuring where KNOC is.
  await expect(page.getByRole('combobox', {name: 'Procedure'})).toBeVisible();
  // The map first shows 25 chart units either side of KTST. KNOC is 0.25° east and 0.1° north:
  // under Mercator x is 60 chart units a degree, and 0.1° north is 7.57 chart units up at this latitude.
  const box = (await map.boundingBox())!;
  const perUnit = Math.min(box.width, box.height) / 50;
  await map.click({position: {x: box.width / 2 + 0.25 * 60 * perUnit, y: box.height / 2 - 7.57 * perUnit}});
  await expect(page.getByRole('navigation', {name: 'Charts for KNOC'})).toBeVisible();
  await expect(page.getByRole('img', {name: 'Map around KNOC'})).toBeVisible();

  // Back to the charts: KNOC has none.
  await switcher.getByRole('button', {name: 'Charts'}).click();
  await expect(page.getByTestId('map-canvas')).toHaveCount(0);
  await expect(page.locator('.placeholder')).toContainText('Search for an airport and pick a chart.');
});

// These tests count blue pixels for something else (airspace, the trail): the ILS feather is blue too, so it is turned off for them.
async function withoutApproaches(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('koukuuzu.map.layers', JSON.stringify({approaches: 'off'})));
}

test('the map draws airspace: the class D ring around KTST and the restricted area north-west of it', async ({page}) => {
  await withoutApproaches(page);
  await openFixture(page);
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect(map).toBeVisible();
  // Pixels of a colour within a ring or box around KTST, in Mercator chart units (x east, y north).
  const count = (color: 'blue' | 'violet', area: {rMin?: number; rMax?: number; x?: [number, number]; y?: [number, number]}) =>
    map.evaluate(
      (el, {color, area}) => {
        const canvas = el as HTMLCanvasElement;
        const d = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
        // The map first shows 25 chart units either side of KTST, centred.
        const perUnit = Math.min(canvas.width, canvas.height) / 50;
        let n = 0;
        for (let py = 0; py < canvas.height; py++) {
          for (let px = 0; px < canvas.width; px++) {
            const x = (px - canvas.width / 2) / perUnit;
            const y = (canvas.height / 2 - py) / perUnit;
            const r = Math.hypot(x, y);
            if (area.rMin !== undefined && (r < area.rMin || r > area.rMax!)) continue;
            if (area.x && (x < area.x[0] || x > area.x[1] || y < area.y![0] || y > area.y![1])) continue;
            const i = (py * canvas.width + px) * 4;
            const [R, G, B] = [d[i]!, d[i + 1]!, d[i + 2]!];
            // Class D blue (#2b5d9b) and special use violet (#6a4c93), drawn faint or full.
            if (color === 'blue' ? B > R + 50 && G > R + 20 && B > G + 25 : B > G + 20 && R > G + 5 && B > R + 10) n++;
          }
        }
        return n;
      },
      {color, area},
    );
  // The 4.3 NM class D ring is 4.3/cos(37.5) ≈ 5.4 chart units out under Mercator.
  await expect.poll(() => count('blue', {rMin: 4.9, rMax: 5.9})).toBeGreaterThan(50);
  // The restricted area spans 0.1° by 0.1°, 0.1° to 0.2° north and 0.05° to 0.15° west of KTST:
  // 7.6 to 15.1 chart units north, 3 to 9 chart units west.
  await expect.poll(() => count('violet', {x: [-9.5, -2.5], y: [6.9, 16]})).toBeGreaterThan(50);
  // Nothing violet away from it.
  expect(await count('violet', {x: [2, 20], y: [-20, -2]})).toBe(0);

  // The class D ring is a geodetic circle; the projection is conformal, so it is drawn as a circle,
  // not stretched. Over the ring's blue pixels (radius 3–7 chart units from the centre, which keeps
  // out the VOR and its label further out) its east-west reach matches its north-south reach.
  const radii = await map.evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    const d = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    const perUnit = Math.min(canvas.width, canvas.height) / 50;
    let [horizontal, vertical] = [0, 0];
    for (let py = 0; py < canvas.height; py++) {
      for (let px = 0; px < canvas.width; px++) {
        const i = (py * canvas.width + px) * 4;
        const [R, G, B] = [d[i]!, d[i + 1]!, d[i + 2]!];
        if (!(B > R + 50 && G > R + 20 && B > G + 25)) continue;
        const x = (px - canvas.width / 2) / perUnit;
        const y = (canvas.height / 2 - py) / perUnit;
        if (Math.hypot(x, y) > 7) continue;
        horizontal = Math.max(horizontal, Math.abs(x));
        vertical = Math.max(vertical, Math.abs(y));
      }
    }
    return {horizontal, vertical};
  });
  expect(radii.horizontal / radii.vertical).toBeGreaterThan(0.85);
  expect(radii.horizontal / radii.vertical).toBeLessThan(1.15);
});

test("an open georeferenced chart is drawn in place on the map, and can be turned off; one without a georeference says so", async ({page}) => {
  await openFixture(page);
  await page.getByRole('button', {name: /10-9 AIRPORT/}).click();
  await expect(page.getByTestId('status-bar')).toContainText('10-9');
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect(map).toBeVisible();
  const toggle = page.getByRole('checkbox', {name: 'KTST 10-9 on the map'});
  await expect(toggle).toBeChecked();
  await expect(page.getByRole('slider', {name: 'Chart opacity'})).toBeVisible();
  // The chart's diagonal line runs from the plan view's top left to its bottom right, through
  // the top left quarter of the map: dark pixels there, with the chart on and off at the same
  // view (the switch doesn't move the map). Nothing under the chart is as dark (borders and MORA
  // figures are lighter); anti-aliasing differs between systems, so compare rather than count.
  const dark = () =>
    map.evaluate((el) => {
      const canvas = el as HTMLCanvasElement;
      const d = canvas.getContext('2d')!.getImageData(0, 0, canvas.width / 2, canvas.height / 2).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i]! < 120 && d[i + 1]! < 120 && d[i + 2]! < 120) n++;
      return n;
    });
  await expect.poll(dark).toBeGreaterThan(100);
  const on = await dark();
  await toggle.uncheck();
  await expect.poll(dark).toBeLessThan(on / 4);

  await page.getByRole('button', {name: /DASHED/}).click();
  await expect(page.getByText("KTST 10-9C can't be placed on the map: it has no georeference.")).toBeVisible();
});

test("'map through white' lets the map show through the chart's white page while the linework stays", async ({page}) => {
  await openFixture(page);
  await page.getByRole('button', {name: /10-9 AIRPORT/}).click();
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect(map).toBeVisible();
  await expect(page.getByRole('checkbox', {name: 'KTST 10-9 on the map'})).toBeChecked();
  // Count near-white pixels (the chart's page) and dark pixels (its linework) over the plan view's quarter.
  const counts = () =>
    map.evaluate((el) => {
      const canvas = el as HTMLCanvasElement;
      const d = canvas.getContext('2d')!.getImageData(0, 0, canvas.width / 2, canvas.height / 2).data;
      let white = 0;
      let dark = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i]! > 230 && d[i + 1]! > 230 && d[i + 2]! > 230) white++;
        if (d[i]! < 120 && d[i + 1]! < 120 && d[i + 2]! < 120) dark++;
      }
      return {white, dark};
    });
  const whiteThrough = page.getByRole('checkbox', {name: 'map through white'});
  await expect(whiteThrough).not.toBeChecked();
  await expect.poll(async () => (await counts()).white).toBeGreaterThan(100);
  const before = await counts();
  await whiteThrough.check();
  // The white page gives way to the map (far fewer near-white pixels); the dark linework survives.
  await expect.poll(async () => (await counts()).white).toBeLessThan(before.white / 2);
  expect((await counts()).dark).toBeGreaterThan(before.dark / 2);
});

test("the 'show insets' control is offered for a georeferenced chart on the map and defaults on", async ({page}) => {
  await openFixture(page);
  await page.getByRole('button', {name: /10-9 AIRPORT/}).click();
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  await expect(page.getByRole('img', {name: 'Map around KTST'})).toBeVisible();
  await expect(page.getByRole('checkbox', {name: 'KTST 10-9 on the map'})).toBeChecked();
  const showInsets = page.getByRole('checkbox', {name: 'show insets'});
  // On by default so a chart's not-to-scale insets are drawn in place; toggling it off leaves the chart on the map.
  await expect(showInsets).toBeChecked();
  await showInsets.uncheck();
  await expect(showInsets).not.toBeChecked();
  await expect(page.getByRole('img', {name: 'Map around KTST'})).toBeVisible();
});

test('with no airport selected the map shows the world: land and sea', async ({page}) => {
  await page.goto('/');
  await page.getByTestId('folder-input').setInputFiles(jeppesen);
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  const map = page.getByRole('img', {name: 'World map'});
  await expect(map).toBeVisible();
  // With no Mapbox token the default is the MORA shading (the fixture's grid has two squares): the land is the plain land colour.
  await expect(page.getByRole('combobox', {name: 'Background'})).toHaveValue('mora');
  // Land (#f4f0e4) and sea (#dde8f0), each a good share of the canvas.
  const shares = () =>
    map.evaluate((el) => {
      const canvas = el as HTMLCanvasElement;
      const d = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      let [land, sea] = [0, 0];
      for (let i = 0; i < d.length; i += 4) {
        if (Math.abs(d[i]! - 0xf4) < 4 && Math.abs(d[i + 1]! - 0xf0) < 4 && Math.abs(d[i + 2]! - 0xe4) < 4) land++;
        if (Math.abs(d[i]! - 0xdd) < 4 && Math.abs(d[i + 1]! - 0xe8) < 4 && Math.abs(d[i + 2]! - 0xf0) < 4) sea++;
      }
      return {land: land / (d.length / 4), sea: sea / (d.length / 4)};
    });
  await expect.poll(async () => (await shares()).land).toBeGreaterThan(0.1);
  expect((await shares()).sea).toBeGreaterThan(0.3);
});

test("chart NOTAMs: marked on the chart they name, listed with when they're in force, opening that chart; and the country-wide ones", async ({page}) => {
  await openFixture(page);
  const charts = page.getByRole('navigation', {name: 'Charts for KTST'});
  // The 10-9 chart is marked; the NOTAM that ended in 2020 isn't shown anywhere.
  await expect(charts.getByRole('button', {name: /10-9 AIRPORT/})).toContainText('NOTAM');
  await expect(charts.getByRole('button', {name: /10-9C DASHED/})).not.toContainText('NOTAM');
  // The NOTAMs themselves are on the Info tab, which is marked when the airport has any.
  await expect(charts.getByRole('tab', {name: 'Info'}).locator('.tab-mark')).toHaveCount(1);
  await charts.getByRole('tab', {name: 'Info'}).click();
  const notams = page.getByRole('region', {name: 'NOTAMs'});
  await notams.getByText('NOTAMs (1)').click();
  await expect(notams).toContainText('(10-9) TWY B CLSD for resurfacing.');
  await expect(notams).toContainText('From 28 Jun 2026, until further notice. Temporary.');
  await expect(notams).not.toContainText('Old work');
  // Its chart reference opens the chart.
  await notams.getByRole('button', {name: 'Open 10-9'}).click();
  await expect(page.getByTestId('status-bar')).toContainText('KTST 10-9');
  // With that chart open, its NOTAM is marked as being on it.
  await expect(notams.locator('.on-open-chart')).toContainText('TWY B CLSD');
  // The country-wide ones, folded away under the country's name.
  await notams.getByText('United States, country-wide (1)').click();
  await expect(notams).toContainText('FIS frequencies changed across the country.');
  await expect(notams).toContainText('With immediate effect.');
});

test('satellite imagery is off until switched on; then EOX tiles are drawn under the map, credited, and the choice is remembered', async ({page}) => {
  // EOX's tile server, answered here with a solid green tile.
  const green = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAE0lEQVR4nGNkeMaAFTBhFx6sEgC47AD2ONBoegAAAABJRU5ErkJggg==', 'base64');
  const asked: string[] = [];
  await page.route('https://tiles.maps.eox.at/**', (route) => {
    asked.push(route.request().url());
    return route.fulfill({status: 200, contentType: 'image/png', headers: {'access-control-allow-origin': '*'}, body: green});
  });
  await openFixture(page);
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect(map).toBeVisible();
  const background = page.getByRole('combobox', {name: 'Background'});
  await expect(background).not.toHaveValue('satellite');
  await page.waitForTimeout(500);
  expect(asked).toEqual([]);
  await expect(page.getByText(/Sentinel-2 cloudless/)).toHaveCount(0);

  const greenShare = () =>
    map.evaluate((el) => {
      const canvas = el as HTMLCanvasElement;
      const d = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 1]! > 200 && d[i]! < 80 && d[i + 2]! < 80) n++;
      return n / (d.length / 4);
    });
  await background.selectOption('satellite');
  await expect.poll(greenShare).toBeGreaterThan(0.5);
  expect(asked.every((u) => /\/wmts\/1\.0\.0\/s2cloudless-2025\/default\/WGS84\/\d+\/\d+\/\d+\.jpg$/.test(u))).toBe(true);
  await expect(page.getByText(/Sentinel-2 cloudless – s2maps\.eu by EOX IT Services GmbH/)).toBeVisible();

  await page.reload();
  await page.getByTestId('folder-input').setInputFiles(jeppesen);
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  await expect(page.getByRole('combobox', {name: 'Background'})).toHaveValue('satellite');
});

test("Mapbox asks for the viewer's token and loads nothing without it; with one, its tiles are drawn, credited, and the token is kept in the browser", async ({page}) => {
  // Mapbox's tile server, answered here with a solid green tile.
  const green = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAE0lEQVR4nGNkeMaAFTBhFx6sEgC47AD2ONBoegAAAABJRU5ErkJggg==', 'base64');
  const asked: string[] = [];
  await page.route('https://api.mapbox.com/**', (route) => {
    asked.push(route.request().url());
    return route.fulfill({status: 200, contentType: 'image/png', headers: {'access-control-allow-origin': '*'}, body: green});
  });
  await openFixture(page);
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect(map).toBeVisible();
  // With no token in effect the background starts as the MORA shading; picking Mapbox asks for a token.
  await expect(page.getByRole('combobox', {name: 'Background'})).toHaveValue('mora');
  await page.getByRole('combobox', {name: 'Background'}).selectOption('mapbox-outdoors');
  const token = page.getByRole('textbox', {name: 'Mapbox access token'});
  await expect(token).toBeVisible();
  await page.waitForTimeout(500);
  expect(asked).toEqual([]);
  await expect(page.getByText(/© Mapbox/)).toHaveCount(0);

  const greenShare = () =>
    map.evaluate((el) => {
      const canvas = el as HTMLCanvasElement;
      const d = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 1]! > 200 && d[i]! < 80 && d[i + 2]! < 80) n++;
      return n / (d.length / 4);
    });
  await token.fill('pk.test-token');
  await page.getByRole('button', {name: 'Save'}).click();
  await expect.poll(greenShare).toBeGreaterThan(0.5);
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.every((u) => /^https:\/\/api\.mapbox\.com\/styles\/v1\/mapbox\/outdoors-v12\/tiles\/256\/\d+\/\d+\/\d+@2x\?access_token=pk\.test-token$/.test(u))).toBe(true);
  await expect(page.getByText('© Mapbox © OpenStreetMap')).toBeVisible();
  await expect(page.getByText('Your Mapbox token is saved in this browser.')).toBeVisible();

  await page.reload();
  await page.getByTestId('folder-input').setInputFiles(jeppesen);
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  await expect(page.getByRole('combobox', {name: 'Background'})).toHaveValue('mapbox-outdoors');
  await expect(page.getByText('Your Mapbox token is saved in this browser.')).toBeVisible();
});

test("the map offers the airport's SIDs and STARs and draws the chosen one fix to fix", async ({page}) => {
  await openFixture(page);
  await page.addStyleTag({content: '.map-view canvas { --procedure: rgb(0, 160, 255); }'});
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect(map).toBeVisible();
  const picker = page.getByRole('combobox', {name: 'Procedure'});
  await expect(picker).toHaveValue('');
  await expect(picker.getByRole('option')).toHaveText(['None', 'TEST1']);
  const blue = () =>
    map.evaluate((el) => {
      const canvas = el as HTMLCanvasElement;
      const d = canvas.getContext('2d')!.getImageData(canvas.width / 2, 0, canvas.width / 2, canvas.height / 2).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i]! < 60 && Math.abs(d[i + 1]! - 160) < 50 && d[i + 2]! > 200) n++;
      return n;
    });
  expect(await blue()).toBe(0);
  await picker.selectOption('SID TEST1');
  // The route out to ENRUT, north-east of the airport.
  await expect.poll(blue).toBeGreaterThan(100);
});

test("the map's key opens from the bar above it, shows each symbol drawn, and closes", async ({page}) => {
  await openFixture(page);
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  await expect(page.getByRole('img', {name: 'Map around KTST'})).toBeVisible();
  const button = page.getByRole('button', {name: 'Key'});
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await button.click();
  const key = page.getByRole('complementary', {name: 'Map key'});
  await expect(key).toBeVisible();
  for (const label of ['Airport with charts in the folder', 'VORTAC', 'Class B', 'Obstacle, lit', 'Holding pattern']) await expect(key.getByText(label, {exact: true})).toBeVisible();
  // Every symbol has ink on it: something besides the paper.
  const blank = await key.locator('canvas').evaluateAll((canvases) =>
    canvases.filter((c) => {
      const canvas = c as HTMLCanvasElement;
      const d = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 0; i < d.length; i += 4) if (d[i]! < 235 || d[i + 1]! < 235 || d[i + 2]! < 235) return false;
      return true;
    }).length,
  );
  expect(blank).toBe(0);
  await key.getByRole('button', {name: 'Close'}).click();
  await expect(key).toHaveCount(0);
  await expect(button).toHaveAttribute('aria-expanded', 'false');
});

test('the map draws holding patterns: the racetrack south-east of KTST', async ({page}) => {
  await openFixture(page);
  await page.addStyleTag({content: '.map-view canvas { --hold: rgb(0, 160, 255); }'});
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect(map).toBeVisible();
  const count = (half: 'south-east' | 'north') =>
    map.evaluate((el, half) => {
      const canvas = el as HTMLCanvasElement;
      const [w, h] = [canvas.width, canvas.height];
      const [x0, y0, x1, y1] = half === 'south-east' ? [w / 2, h / 2, w, h] : [0, 0, w, h / 2];
      const d = canvas.getContext('2d')!.getImageData(x0, y0, x1 - x0, y1 - y0).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i]! < 60 && Math.abs(d[i + 1]! - 160) < 50 && d[i + 2]! > 200) n++;
      return n;
    }, half);
  await expect.poll(() => count('south-east')).toBeGreaterThan(40);
  expect(await count('north')).toBe(0);
});

test('the map draws obstacles with their tops above sea level: the mast north-east of KTST', async ({page}) => {
  await openFixture(page);
  await page.addStyleTag({content: '.map-view canvas { --obstacle: rgb(0, 160, 255); }'});
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect(map).toBeVisible();
  // Pixels of the obstacle colour in each half: the mast and its label are right of the middle and above it.
  const count = (half: 'north-east' | 'west') =>
    map.evaluate((el, half) => {
      const canvas = el as HTMLCanvasElement;
      const [w, h] = [canvas.width, canvas.height];
      const [x0, y0, x1, y1] = half === 'north-east' ? [w / 2, 0, w, h / 2] : [0, 0, w / 2, h];
      const d = canvas.getContext('2d')!.getImageData(x0, y0, x1 - x0, y1 - y0).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i]! < 60 && Math.abs(d[i + 1]! - 160) < 50 && d[i + 2]! > 200) n++;
      return n;
    }, half);
  await expect.poll(() => count('north-east')).toBeGreaterThan(15);
  expect(await count('west')).toBe(0);
});

test('search finds an airport by its IATA code', async ({page}) => {
  await openFixture(page);
  await page.getByRole('searchbox', {name: 'Airport'}).fill('TST');
  await expect(page.locator('.airport-results button').first()).toContainText('KTST');
});

test('status bar counts undecoded records', async ({page}) => {
  // The fixture's good chart is fully decoded, so there is nothing to report.
  await openFixture(page);
  await page.getByRole('button', {name: /AIRPORT/}).click();
  await expect(page.getByTestId('status-bar')).toContainText('10-9');
  await expect(page.getByTestId('status-bar')).not.toContainText('unrecognised');
});

test('unavailable chart shows message', async ({page}) => {
  await openFixture(page);
  const parking = page.getByRole('button', {name: /PARKING/});
  await expect(parking).toContainText('not in Charts.bin');
  await parking.click();
  await expect(page.getByRole('alert')).toContainText(`${FIXTURE.missingChart} is not in Charts.bin`);
});

test('truncated chart shows error panel, next chart opens', async ({page}) => {
  await openFixture(page);
  await page.getByRole('button', {name: /TRUNCATED/}).click();
  await expect(page.getByRole('alert')).toContainText(`Couldn't read ${FIXTURE.truncatedChart} at byte ${FIXTURE.truncatedOffset}`);
  await page.getByRole('button', {name: /AIRPORT/}).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect.poll(() => inkedPixels(page)).toBeGreaterThan(0);
});

test('a multi-picture file offers its other pictures', async ({page}) => {
  await openFixture(page, {xplane: true});
  await page.getByRole('button', {name: /MULTI/}).click();
  const picker = page.getByRole('combobox', {name: 'Picture'});
  await expect(picker).toHaveValue('1');
  await expect(picker.locator('option')).toHaveText(['Picture 1 of 2', 'Picture 2 of 2']);
  await picker.selectOption('2');
  await expect(picker).toHaveValue('2');
  await expect.poll(() => inkedPixels(page)).toBeGreaterThan(0);
  // A single-picture chart has no picker.
  await page.getByRole('button', {name: /AIRPORT/}).click();
  await expect(page.getByRole('combobox', {name: 'Picture'})).toHaveCount(0);
});

// A local X-Plane stand-in: the REST probe (capabilities + per-dataref id) is answered from here,
// and window.WebSocket is replaced with a fake that opens synchronously-ish and exposes
// window.__xplaneEmit(sample) to push a dataref_update_values frame. Nothing leaves the page: the
// fake never opens a real socket, and non-X-Plane sockets (Vite's HMR) fall through to the real one.
const DATAREF_IDS: readonly [string, number][] = [
  ['latitude', 1],
  ['longitude', 2],
  ['true_psi', 3],
  ['groundspeed', 4],
  ['onground_any', 5],
  // Read-only: the aircraft's height above mean sea level, in metres.
  ['position/elevation', 6],
  // The sim's weather under the aircraft (see src/sim/sim-weather.ts); only sent when a test emits it.
  ['wind_now_direction_degt', 11],
  ['wind_now_speed_msc', 12],
  ['y_agl', 13],
  ['visibility_reported_sm', 14],
  ['temperature_ambient_deg_c', 15],
  ['dewpoint_deg_c', 16],
  ['qnh_pas', 17],
  ['cloud_coverage_percent', 18],
  ['cloud_base_msl_m', 19],
  ['aircraft/wind_direction_degt', 20],
  ['aircraft/wind_speed_kts', 21],
  ['temperatures_aloft_deg_c', 22],
  // Written when a frequency or the altimeter is set from the Info tab (see src/sim/tuning.ts).
  ['com1_standby_frequency_hz_833', 31],
  ['com2_standby_frequency_hz_833', 32],
  ['nav1_standby_frequency_hz', 33],
  ['nav1_course_deg_mag_pilot', 34],
  ['barometer_setting_in_hg_pilot', 35],
  ['barometer_setting_in_hg_copilot', 36],
  ['nav1_obs_deg_mag_pilot', 37],
  ['transponder_code', 38],
];

interface EmitSample {
  lat: number;
  lon: number;
  heading?: number;
  /** Groundspeed in m/s (as X-Plane reports it); defaults to a cruise speed. */
  groundspeed?: number;
  onGround?: boolean;
  /** Feet above mean sea level (the stub sends metres, as the sim does); defaults to sea level. */
  altitudeFt?: number;
}

async function installXplaneStub(page: Page): Promise<void> {
  await page.route('**/api/capabilities', (route) => route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify({api: {versions: ['v1', 'v2', 'v3']}})}));
  // A written value reads back as written, unless the test has the aircraft undo it (window.__xplaneUndo).
  await page.route('**/api/v3/datarefs/*/value', async (route) => {
    const id = Number(/datarefs\/(\d+)\/value/.exec(route.request().url())?.[1]);
    const value = await page.evaluate((i) => (window as unknown as {__xplaneValues?: Record<number, number>}).__xplaneValues?.[i] ?? 0, id);
    return route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify({data: value})});
  });
  await page.route('**/api/v3/datarefs?**', (route) => {
    const name = new URL(route.request().url()).searchParams.get('filter[name]') ?? '';
    const found = DATAREF_IDS.find(([key]) => name.includes(key));
    return route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify({data: found ? [{id: found[1], name, value_type: 'double'}] : []})});
  });
  await page.addInitScript(() => {
    const Real = window.WebSocket;
    let socket: {onopen: ((e: Event) => void) | null; onmessage: ((e: {data: string}) => void) | null; onclose: ((e: Event) => void) | null} | null = null;
    const register = (ws: typeof socket): void => {
      socket = ws;
    };
    class FakeWS {
      url = '';
      readyState = 0;
      onopen: ((e: Event) => void) | null = null;
      onmessage: ((e: {data: string}) => void) | null = null;
      onerror: ((e: Event) => void) | null = null;
      onclose: ((e: Event) => void) | null = null;
      constructor(url: string) {
        // Only the X-Plane socket (port 8086) is faked; anything else is the real thing (Vite HMR).
        if (!String(url).includes('8086')) return new Real(url) as unknown as FakeWS;
        this.url = String(url);
        register(this);
        // Open on a later task, after the client has set its onopen/onmessage handlers.
        setTimeout(() => {
          if (socket !== this) return;
          this.readyState = 1;
          this.onopen?.(new Event('open'));
        }, 0);
      }
      // Writes are kept for the test to read and answered as the sim does; window.__xplaneRefuse makes it refuse them.
      send(raw: string): void {
        const msg = JSON.parse(raw) as {type?: string; req_id?: number; params?: {datarefs?: unknown}};
        if (msg.type !== 'dataref_set_values') return;
        const w = window as unknown as {__xplaneWrites?: unknown[]; __xplaneRefuse?: boolean; __xplaneUndo?: boolean; __xplaneValues?: Record<number, number>};
        (w.__xplaneWrites ??= []).push(msg.params?.datarefs);
        const refuse = w.__xplaneRefuse === true;
        if (!refuse && !w.__xplaneUndo) for (const d of (msg.params?.datarefs ?? []) as {id: number; value: number}[]) (w.__xplaneValues ??= {})[d.id] = d.value;
        setTimeout(() => this.onmessage?.({data: JSON.stringify(refuse ? {type: 'result', req_id: msg.req_id, success: false, error_message: 'The sim refused the change.'} : {type: 'result', req_id: msg.req_id, success: true})}), 0);
      }
      close(): void {
        this.readyState = 3;
        if (socket === this) socket = null;
        this.onclose?.(new Event('close'));
      }
      addEventListener(): void {}
      removeEventListener(): void {}
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;
    }
    (window as unknown as {WebSocket: unknown}).WebSocket = FakeWS;
    (window as unknown as {__xplaneEmit: (s: EmitSample) => void}).__xplaneEmit = (s: EmitSample) => {
      if (!socket?.onmessage) return;
      const data: Record<string, number> = {1: s.lat, 2: s.lon, 3: s.heading ?? 0, 4: s.groundspeed ?? 100, 5: s.onGround ? 1 : 0, 6: (s.altitudeFt ?? 0) / 3.28084};
      socket.onmessage({data: JSON.stringify({type: 'dataref_update_values', data})});
    };
    // Any other dataref values, by id, as the web API would send them.
    (window as unknown as {__xplaneRaw: (data: Record<string, unknown>) => void}).__xplaneRaw = (data) => {
      socket?.onmessage?.({data: JSON.stringify({type: 'dataref_update_values', data})});
    };
  });
}

/** The ownship chevron's fill (#0a84ff): its pixel count and centroid over the whole map canvas. */
function ownshipMark(map: ReturnType<Page['getByRole']>): Promise<{n: number; cx: number; cy: number; w: number; h: number}> {
  return map.evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    const d = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    let n = 0;
    let sx = 0;
    let sy = 0;
    for (let py = 0; py < canvas.height; py++) {
      for (let px = 0; px < canvas.width; px++) {
        const i = (py * canvas.width + px) * 4;
        // #0a84ff = rgb(10,132,255): distinct from every map colour (the brightest blue else is the class-B #2b5d9b).
        if (d[i]! < 60 && d[i + 1]! >= 100 && d[i + 1]! <= 160 && d[i + 2]! > 230) {
          n++;
          sx += px;
          sy += py;
        }
      }
    }
    return {n, cx: n ? sx / n : 0, cy: n ? sy / n : 0, w: canvas.width, h: canvas.height};
  });
}

/** Distance of the ownship centroid from the canvas centre, as a fraction of the shorter side. */
function offCentre(m: {n: number; cx: number; cy: number; w: number; h: number}): number {
  return Math.hypot(m.cx - m.w / 2, m.cy - m.h / 2) / Math.min(m.w, m.h);
}

async function connectSim(page: Page): Promise<void> {
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  await page.getByRole('button', {name: 'Connect to X-Plane'}).click();
  await expect(page.getByText('Connected', {exact: true})).toBeVisible();
}

async function emit(page: Page, sample: EmitSample): Promise<void> {
  await page.evaluate((s) => (window as unknown as {__xplaneEmit: (s: unknown) => void}).__xplaneEmit(s), sample);
  // Let the follow effect recentre and the next animation frame paint.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

test('the ownship appears on the map once X-Plane is connected and streaming', async ({page}) => {
  await installXplaneStub(page);
  await openFixture(page, {xplane: true});
  await connectSim(page);
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect(map).toBeVisible();
  // Nothing is drawn until a sample arrives.
  expect((await ownshipMark(map)).n).toBe(0);
  await emit(page, {lat: 37.5, lon: -122.25, heading: 0});
  await expect.poll(async () => (await ownshipMark(map)).n).toBeGreaterThan(30);
});

/** Faded-blue trail pixels: blue clearly dominant but not the solid chevron (the trail is #0a84ff at reduced alpha). */
function trailMark(map: ReturnType<Page['getByRole']>): Promise<number> {
  return map.evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    const d = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i]!;
      const g = d[i + 1]!;
      const b = d[i + 2]!;
      const chevron = r < 60 && g >= 100 && g <= 160 && b > 230;
      if (!chevron && b > 150 && b > r + 40 && b > g + 20) n++;
    }
    return n;
  });
}

test('the ownship trail lengthens behind a moving ownship, and nothing is drawn with no feed', async ({page}) => {
  await withoutApproaches(page);
  await installXplaneStub(page);
  await openFixture(page, {xplane: true});
  await connectSim(page);
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect(map).toBeVisible();
  // No feed yet: no chevron and no trail.
  expect((await ownshipMark(map)).n).toBe(0);
  const base = await trailMark(map);
  // No feed and no emit: the background is stable.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const again = await trailMark(map);
  expect(Math.abs(again - base)).toBeLessThan(150);
  await emit(page, {lat: 37.5, lon: -122.25, heading: 45});
  await expect.poll(async () => (await ownshipMark(map)).n).toBeGreaterThan(30);
  // Steps of ~0.4 NM, far above the 0.02 NM keep threshold, so every point is kept at once.
  const step = async (i: number) => emit(page, {lat: 37.5 + i * 0.005, lon: -122.25 + i * 0.006, heading: 45});
  for (let i = 1; i <= 3; i++) await step(i);
  const early = await trailMark(map);
  for (let i = 4; i <= 9; i++) await step(i);
  const late = await trailMark(map);
  expect(late).toBeGreaterThan(early + 500);
  expect((await ownshipMark(map)).n).toBeGreaterThan(30);
  // Same-view control: disconnecting clears the trail and the ownship, and follow stops recentring, so the view is the
  // `late` frame minus the trail; the drop proves the growth is the trail, not scrolling blue airspace.
  await page.getByRole('button', {name: 'Disconnect'}).click();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const afterDisconnect = await trailMark(map);
  expect(afterDisconnect).toBeLessThan(late - 800);
  expect((await ownshipMark(map)).n).toBe(0);
});

test('follow keeps the ownship centred as it moves', async ({page}) => {
  await installXplaneStub(page);
  await openFixture(page, {xplane: true});
  await connectSim(page);
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await emit(page, {lat: 37.5, lon: -122.25, heading: 45});
  await expect.poll(async () => (await ownshipMark(map)).n).toBeGreaterThan(30);
  // Several moving positions: following recentres on each, so the ownship never drifts off centre.
  for (const [lat, lon] of [
    [37.505, -122.24],
    [37.51, -122.23],
    [37.515, -122.22],
  ] as const) {
    await emit(page, {lat, lon, heading: 45});
    const m = await ownshipMark(map);
    expect(m.n).toBeGreaterThan(30);
    expect(offCentre(m)).toBeLessThan(0.12);
  }
});

test('a manual pan stops follow: a later sample no longer recentres', async ({page}) => {
  await installXplaneStub(page);
  await openFixture(page, {xplane: true});
  await connectSim(page);
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await emit(page, {lat: 37.5, lon: -122.25, heading: 0});
  await expect.poll(async () => (await ownshipMark(map)).n).toBeGreaterThan(30);
  expect(offCentre(await ownshipMark(map))).toBeLessThan(0.12);

  // Drag the map: this breaks follow (the ownship moves with the map, off centre).
  const box = (await map.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 100, cy, {steps: 5});
  await page.mouse.move(cx + 200, cy, {steps: 5});
  await page.mouse.up();
  await expect(page.getByRole('button', {name: 'Follow', exact: true})).toBeVisible();
  // A further sample at the same spot is not recentred: the ownship stays off centre.
  await emit(page, {lat: 37.5, lon: -122.25, heading: 0});
  const m = await ownshipMark(map);
  expect(m.n).toBeGreaterThan(30);
  expect(offCentre(m)).toBeGreaterThan(0.25);
});

test('an on-ground sample near an airport auto-selects it and loads its charts', async ({page}) => {
  await installXplaneStub(page);
  // Open the folder without picking an airport, so there is no prior selection to defer to.
  await page.goto('/');
  await page.getByTestId('folder-input').setInputFiles(jeppesen);
  await addXplane(page);
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  await expect(page.getByRole('img', {name: 'World map'})).toBeVisible();
  await page.getByRole('button', {name: 'Connect to X-Plane'}).click();
  await expect(page.getByText('Connected', {exact: true})).toBeVisible();
  // Parked at KTST (on the ground, barely moving): within the auto-select cadence its charts load.
  await emit(page, {lat: 37.5, lon: -122.25, heading: 0, groundspeed: 0, onGround: true});
  const charts = page.getByRole('navigation', {name: 'Charts for KTST'});
  await expect(charts).toBeVisible({timeout: 15000});
  await expect(charts).toContainText('10-9');
});

test('follow wins over a chart fit: overlaying a chart leaves the ownship centred', async ({page}) => {
  await installXplaneStub(page);
  await openFixture(page, {xplane: true});
  await connectSim(page);
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await emit(page, {lat: 37.5, lon: -122.25, heading: 0});
  await expect.poll(async () => (await ownshipMark(map)).n).toBeGreaterThan(30);
  expect(offCentre(await ownshipMark(map))).toBeLessThan(0.12);

  // Overlay KTST 10-9: while following, the chart's fit must not yank the view.
  await page.getByRole('button', {name: /10-9 AIRPORT/}).click();
  await expect(page.getByRole('checkbox', {name: 'KTST 10-9 on the map'})).toBeChecked();
  await emit(page, {lat: 37.5, lon: -122.25, heading: 0});
  const m = await ownshipMark(map);
  expect(m.n).toBeGreaterThan(30);
  expect(offCentre(m)).toBeLessThan(0.12);
});

// The Charts canvas: ownshipMark works on any canvas, so it probes the plate the same way as the map.
function chartCanvas(page: Page): ReturnType<Page['getByTestId']> {
  return page.getByTestId('chart-canvas');
}

// Connect lives only in the Map view bar, so the live-feed flow is: switch to Map, Connect, switch back
// to Charts. The open chart is app-level state and survives the round-trip.
async function toCharts(page: Page): Promise<void> {
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Charts'}).click();
}

test('ownship on the plate: a sample over a georeferenced plate draws the chevron on the chart', async ({page}) => {
  await installXplaneStub(page);
  await openFixture(page, {xplane: true});
  // Open the georeferenced 10-9 plate in the Chart view.
  await page.getByRole('button', {name: /10-9 AIRPORT/}).click();
  await expect(page.getByTestId('status-bar')).toContainText('10-9');
  // Connect in the Map view bar, then come back to the still-open plate.
  await connectSim(page);
  await toCharts(page);
  const chart = chartCanvas(page);
  await expect.poll(() => inkedPixels(page)).toBeGreaterThan(0);
  // Nothing of the ownship until a sample arrives.
  expect((await ownshipMark(chart)).n).toBe(0);
  // A position on the plate (KTST): the chevron draws on the chart.
  await emit(page, {lat: 37.5, lon: -122.25, heading: 0});
  await expect.poll(async () => (await ownshipMark(chart)).n).toBeGreaterThan(30);
});

test('plate follow keeps the zoom: zooming keeps Following and centres the ownship, panning breaks it', async ({page}) => {
  await installXplaneStub(page);
  await openFixture(page, {xplane: true});
  await page.getByRole('button', {name: /10-9 AIRPORT/}).click();
  await connectSim(page);
  await toCharts(page);
  const chart = chartCanvas(page);
  await expect.poll(() => inkedPixels(page)).toBeGreaterThan(0);
  // A position on the plate, away from the airport reference point so it is off the canvas centre at the fit.
  await emit(page, {lat: 37.505, lon: -122.26, heading: 0});
  await expect.poll(async () => (await ownshipMark(chart)).n).toBeGreaterThan(30);
  const following = page.getByRole('button', {name: 'Following', exact: true});
  await expect(following).toBeVisible();
  // At the whole-page fit follow leaves the plate where it is: the ownship is not dragged to the centre.
  expect(offCentre(await ownshipMark(chart))).toBeGreaterThan(0.02);
  // Zooming in keeps follow on and recentres on the ownship at the new zoom.
  for (let i = 0; i < 3; i++) await page.getByRole('button', {name: 'Zoom in'}).click();
  await expect(following).toBeVisible();
  await expect.poll(async () => offCentre(await ownshipMark(chart))).toBeLessThan(0.02);
  // Zooming back out (past the fit) keeps follow on too.
  for (let i = 0; i < 8; i++) await page.getByRole('button', {name: 'Zoom out'}).click();
  await expect(following).toBeVisible();
  // A manual pan is what breaks follow.
  const box = (await chart.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 40, {steps: 4});
  await page.mouse.up();
  await expect(page.getByRole('button', {name: 'Follow', exact: true})).toBeVisible();
});

test('ownship on the plate: a sample off the plate draws nothing on the chart', async ({page}) => {
  await installXplaneStub(page);
  await openFixture(page, {xplane: true});
  await page.getByRole('button', {name: /10-9 AIRPORT/}).click();
  await connectSim(page);
  await toCharts(page);
  const chart = chartCanvas(page);
  await expect.poll(() => inkedPixels(page)).toBeGreaterThan(0);
  // Far from the plate (off the plan rect): the chevron is suppressed.
  await emit(page, {lat: 40, lon: -120, heading: 0});
  expect((await ownshipMark(chart)).n).toBe(0);
});

test('ownship on the plate: a non-georeferenced plate draws nothing even with the feed on', async ({page}) => {
  await installXplaneStub(page);
  await openFixture(page, {xplane: true});
  // DASHED has no georeference, so there is no projection and nothing to draw.
  await page.getByRole('button', {name: /DASHED/}).click();
  await connectSim(page);
  await toCharts(page);
  const chart = chartCanvas(page);
  await expect.poll(() => inkedPixels(page)).toBeGreaterThan(0);
  await emit(page, {lat: 37.5, lon: -122.25, heading: 0});
  expect((await ownshipMark(chart)).n).toBe(0);
});

// Winds aloft: the GFS reader is replaced by a window seam (the real one needs two-variable GRIB bytes), and any
// request to the NOAA bucket is aborted so a regression of the seam fails loudly instead of leaving localhost.
const WIND_RUN_MS = Date.UTC(2026, 10, 17, 12, 0);
const WIND_VALID_MS = Date.UTC(2026, 10, 17, 15, 0);

async function stubWinds(page: Page, ready: boolean): Promise<void> {
  await page.route('https://noaa-gfs-bdp-pds.s3.amazonaws.com/**', (route) => route.abort());
  await page.addInitScript(
    ({ready, runMs, validMs}) => {
      const w = window as unknown as {__windsFields: unknown};
      w.__windsFields = {
        windField: async () => {
          if (!ready) return undefined;
          // A constant 20 m/s westerly (~39 kt) everywhere, so every barb draws.
          const n = 360 * 181;
          return {runMs, forecastHour: 3, validMs, nx: 360, ny: 181, u: new Float32Array(n).fill(20), v: new Float32Array(n)};
        },
      };
    },
    {ready, runMs: WIND_RUN_MS, validMs: WIND_VALID_MS},
  );
}

/** Counts map pixels near the barb colour #0f766e (rgb 15,118,110). */
function barbPixels(page: Page): Promise<number> {
  return page.getByTestId('map-canvas').evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    const d = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3]! > 200 && Math.abs(d[i]! - 15) < 25 && Math.abs(d[i + 1]! - 118) < 25 && Math.abs(d[i + 2]! - 110) < 25) n++;
    return n;
  });
}

async function openFixtureMap(page: Page, options: {xplane?: boolean} = {}): Promise<void> {
  await openFixture(page, options);
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  await expect(page.getByTestId('map-canvas')).toBeVisible();
}

/** The map opens ~0.8 degrees wide, which can sit between GFS's whole-degree grid points; zoom out so several are in view. */
async function zoomMapOut(page: Page): Promise<void> {
  const canvas = page.getByTestId('map-canvas');
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, 300);
}

test('winds aloft is off by default: no label, no barbs', async ({page}) => {
  await stubWinds(page, true);
  await openFixtureMap(page, {xplane: true});
  await zoomMapOut(page);
  await expect(page.getByLabel('Winds', {exact: true})).not.toBeChecked();
  await expect(page.locator('.winds-label')).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await barbPixels(page)).toBe(0);
});

test('winds aloft draws barbs and a truthful label once switched on', async ({page}) => {
  await stubWinds(page, true);
  await openFixtureMap(page, {xplane: true});
  await zoomMapOut(page);
  await page.getByLabel('Winds', {exact: true}).check();
  await expect(page.locator('.winds-label')).toHaveText('GFS run 171200Z, valid 171500Z, 250 hPa');
  await expect.poll(() => barbPixels(page)).toBeGreaterThan(500);
  // On grid points, nothing is blended, so there is no note.
  await expect(page.locator('.winds-note')).toHaveCount(0);
});

test('winds aloft still draws barbs zoomed in far past the grid, between its points', async ({page}) => {
  await stubWinds(page, true);
  await openFixtureMap(page, {xplane: true});
  const canvas = page.getByTestId('map-canvas');
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  // Far in: a few miles across, so no whole-degree grid point can be on screen.
  for (let i = 0; i < 8; i++) await page.mouse.wheel(0, -300);
  await page.getByLabel('Winds', {exact: true}).check();
  await expect(page.locator('.winds-label')).toHaveText('GFS run 171200Z, valid 171500Z, 250 hPa');
  // Far in, a few barbs are on screen (about 70 px of barb colour each), and lines drawn over them hide a varying part
  // depending on where the view lands to a pixel. More than one barb's worth proves they are drawn, wherever they fall.
  await expect.poll(() => barbPixels(page)).toBeGreaterThan(100);
  // They are blended between grid points, and the map says so rather than let them pass for local wind.
  await expect(page.locator('.winds-note')).toContainText('1° grid');
});

test('winds aloft says it is unavailable and draws no barbs when there is no field', async ({page}) => {
  await stubWinds(page, false);
  await openFixtureMap(page, {xplane: true});
  await zoomMapOut(page);
  await page.getByLabel('Winds', {exact: true}).check();
  await expect(page.locator('.winds-label')).toHaveText('Winds unavailable');
  await page.waitForTimeout(300);
  expect(await barbPixels(page)).toBe(0);
});

test('no requests leave localhost', async ({page}) => {
  const hosts = new Set<string>();
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (url.protocol.startsWith('http') || url.protocol.startsWith('ws')) hosts.add(url.hostname);
  });
  await openFixture(page);
  await page.getByRole('button', {name: /AIRPORT/}).click();
  await expect.poll(() => inkedPixels(page)).toBeGreaterThan(0);
  expect([...hosts]).toEqual(['localhost']);
});

test('with no Mapbox token the map starts on the MORA shading and no request leaves localhost', async ({page}) => {
  const hosts = new Set<string>();
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (url.protocol.startsWith('http') || url.protocol.startsWith('ws')) hosts.add(url.hostname);
  });
  await openFixture(page);
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  await expect(page.getByRole('img', {name: 'Map around KTST'})).toBeVisible();
  await expect(page.getByRole('combobox', {name: 'Background'})).toHaveValue('mora');
  await page.waitForTimeout(500);
  expect([...hosts]).toEqual(['localhost']);
});

/** Pixels of a test colour (a layer's --colour overridden to rgb(0,160,255)) over the whole map. */
function layerPixels(map: ReturnType<Page['getByRole']>): Promise<number> {
  return map.evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    const d = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i]! < 60 && Math.abs(d[i + 1]! - 160) < 50 && d[i + 2]! > 200) n++;
    return n;
  });
}

test('the Layers control forces a visible layer Off: setting VORs Off clears the VOR symbols', async ({page}) => {
  await openFixture(page);
  await page.addStyleTag({content: '.map-view canvas { --vor: rgb(0, 160, 255); }'});
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect(map).toBeVisible();
  // A VOR is drawn around KTST at the airport's zoom.
  await expect.poll(() => layerPixels(map)).toBeGreaterThan(15);
  await page.getByRole('button', {name: 'Layers'}).click();
  await page.getByRole('radiogroup', {name: 'VOR', exact: true}).getByRole('radio', {name: 'Off'}).check();
  // Off removes them: the worker sends no VORs, so nothing is drawn.
  await expect.poll(() => layerPixels(map)).toBe(0);
});

test("an ILS is drawn as a feather along its final approach course; the Approaches layer turns it off", async ({page}) => {
  await openFixture(page);
  // The feather takes the procedure colour: make it one nothing else on the map has.
  await page.addStyleTag({content: '.map-view canvas { --procedure: rgb(0, 160, 255); }'});
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect(map).toBeVisible();
  // KTST's runway 10 has an ILS (ITST): its feather shows at the airport's zoom.
  await expect.poll(() => layerPixels(map)).toBeGreaterThan(200);
  await page.getByRole('button', {name: 'Layers'}).click();
  const approaches = page.getByRole('radiogroup', {name: 'Approaches', exact: true});
  await approaches.getByRole('radio', {name: 'Off'}).check();
  await expect.poll(() => layerPixels(map)).toBe(0);
  await approaches.getByRole('radio', {name: 'Auto'}).check();
  await expect.poll(() => layerPixels(map)).toBeGreaterThan(200);
  // Zoomed well out there is no room for it, so Auto drops it.
  const zoomOut = page.getByRole('button', {name: 'Zoom out', exact: true});
  for (let i = 0; i < 6; i++) await zoomOut.click();
  await expect.poll(() => layerPixels(map)).toBe(0);
});

test('the Layers control forces a layer On that the zoom would hide: airspace reappears zoomed out', async ({page}) => {
  await openFixture(page);
  await page.addStyleTag({content: '.map-view canvas { --class-b: rgb(0, 160, 255); }'});
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect(map).toBeVisible();
  // The class D ring shows at the airport's zoom.
  await expect.poll(() => layerPixels(map)).toBeGreaterThan(15);
  // Zoom out until Auto drops the airspace (below detailAt's threshold): the ring goes.
  const zoomOut = page.getByRole('button', {name: 'Zoom out', exact: true});
  await expect
    .poll(
      async () => {
        await zoomOut.click();
        await page.waitForTimeout(400);
        return layerPixels(map);
      },
      {timeout: 20000},
    )
    .toBe(0);
  // Forcing Airspace On brings the ring back at this same wide zoom.
  await page.getByRole('button', {name: 'Layers'}).click();
  await page.getByRole('radiogroup', {name: 'Airspace', exact: true}).getByRole('radio', {name: 'On'}).check();
  await expect.poll(() => layerPixels(map)).toBeGreaterThan(15);
});

test('with every layer on Auto the map matches the one before any override, and Reset to Auto restores it', async ({page}) => {
  await openFixture(page);
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect(map).toBeVisible();
  const fingerprint = () =>
    map.evaluate((el) => {
      const c = el as HTMLCanvasElement;
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let h = 0;
      for (let i = 0; i < d.length; i += 4) h = (h * 31 + (d[i]! < 200 || d[i + 1]! < 200 || d[i + 2]! < 200 ? i : 0)) | 0;
      return h;
    });
  await expect.poll(fingerprint).not.toBe(0);
  // Every layer starts on Auto.
  await page.getByRole('button', {name: 'Layers'}).click();
  for (const name of ['Airports', 'Runways', 'VOR', 'NDB', 'Waypoints', 'Airways', 'Airspace', 'FIRs', 'Obstacles', 'Holds', 'MORA']) {
    await expect(page.getByRole('radiogroup', {name, exact: true}).getByRole('radio', {name: 'Auto'})).toBeChecked();
  }
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const auto = await fingerprint();
  // Forcing VORs Off changes the picture; Reset to Auto brings back exactly the all-Auto picture.
  await page.getByRole('radiogroup', {name: 'VOR', exact: true}).getByRole('radio', {name: 'Off'}).check();
  await expect.poll(fingerprint).not.toBe(auto);
  await page.getByRole('button', {name: 'Reset to Auto'}).click();
  await expect(page.getByRole('radiogroup', {name: 'VOR', exact: true}).getByRole('radio', {name: 'Auto'})).toBeChecked();
  await expect.poll(fingerprint).toBe(auto);
});

/** The flight-plan file input (hidden inside the "Load flight plan" label). */
function flightPlanInput(page: Page): ReturnType<Page['locator']> {
  return page.locator('.load-flightplan input[type="file"]');
}

/**
 * The violet flight-line pixels (#8b3fd1 = rgb(139,63,209)) over the whole map: their count and bounding box.
 * The predicate (high blue, red well above green, blue above red) picks out the flight line and excludes every other
 * map colour near it: the magenta selection ring #a8106f (blue below red), the procedure blue #1f6fb2 (green above red),
 * and the special-use violet #6a4c93 (blue only 147, below the 170 floor).
 */
function flightLineBox(map: ReturnType<Page['getByRole']>): Promise<{n: number; minX: number; minY: number; maxX: number; maxY: number; w: number; h: number}> {
  return map.evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    const d = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    let n = 0;
    let [minX, minY, maxX, maxY] = [canvas.width, canvas.height, -1, -1];
    for (let py = 0; py < canvas.height; py++) {
      for (let px = 0; px < canvas.width; px++) {
        const i = (py * canvas.width + px) * 4;
        const [R, G, B] = [d[i]!, d[i + 1]!, d[i + 2]!];
        if (B > 170 && R - G > 30 && B - R > 40) {
          n++;
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
        }
      }
    }
    return {n, minX, minY, maxX, maxY, w: canvas.width, h: canvas.height};
  });
}

test('importing a flight plan draws the flight line and frames the whole route, not just the origin', async ({page}) => {
  // Load the folder but select NO airport first: on import, selectFromMap(origin) settles the focus a commit
  // or two later — exactly the path a Task-3 bug broke by snapping to the single origin airport at ±25 NM.
  await page.goto('/');
  await page.getByTestId('folder-input').setInputFiles(jeppesen);
  await addXplane(page);
  await flightPlanInput(page).setInputFiles(PLAN_FMS);

  // Import switches to the Map on its own.
  const switcher = page.getByRole('group', {name: 'View'});
  await expect(switcher.getByRole('button', {name: 'Map'})).toHaveAttribute('aria-pressed', 'true');
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect(map).toBeVisible();

  // The violet flight line is drawn.
  await expect.poll(async () => (await flightLineBox(map)).n).toBeGreaterThan(50);
  const box = await flightLineBox(map);
  const spanX = (box.maxX - box.minX) / box.w;
  const spanY = (box.maxY - box.minY) / box.h;
  // Whole-route framed: the line's bounding box spans a large fraction of the canvas in both axes — both route
  // ends are on screen. If only the ±25 NM origin were framed, the ~80 NM-distant ENRUT would be off-canvas and
  // the southmost origin/dest would sit at the view centre, so the box would be small and one-sided.
  expect(spanX).toBeGreaterThan(0.3);
  expect(spanY).toBeGreaterThan(0.45);
  // And the regression guard proper: the origin/dest (the route's southmost points) reach the lower part of the
  // canvas, and the origin (its westmost point) reaches left of centre. Neither holds when the route is framed on
  // the origin alone — that centres KTST (its own westmost/southmost point) and draws nothing south or west of it,
  // so maxY and minX would both sit near the middle. Whole-route framing gives maxY ≈ 0.85·h and minX ≈ 0.32·w.
  expect(box.maxY / box.h).toBeGreaterThan(0.6);
  expect(box.minX / box.w).toBeLessThan(0.4);
});

test('the loaded plan shows its route and offers the route airports; picking the destination loads its charts', async ({page}) => {
  await openFixture(page, {xplane: true});
  await flightPlanInput(page).setInputFiles(PLAN_FMS);
  const summary = page.locator('.load-flightplan-summary');
  await expect(summary.locator('.load-flightplan-route')).toHaveText('KTST → KNOC');
  // Both route airports are offered as quick picks.
  await expect(summary.locator('.load-flightplan-picks').getByRole('button')).toHaveText(['KTST', 'KNOC']);
  // Picking the destination loads its chart list (KNOC has no charts in the fixture, so it says so).
  await summary.locator('.load-flightplan-picks').getByRole('button', {name: 'KNOC'}).click();
  const charts = page.getByRole('navigation', {name: 'Charts for KNOC'});
  await expect(charts).toBeVisible();
  await expect(charts).toContainText('No charts for this airport.');
});

test('the flight strip lists the written route with distances, and marks the fix being flown to', async ({page}) => {
  const map = await mapWithPlanAndSim(page);
  const route = page.locator('.load-flightplan-routelist');
  // Closed, the control gives the route's length; open, every fix in order.
  await expect(route.locator('summary')).toHaveText(/^Route \d+\.\d NM$/);
  await route.locator('summary').click();
  const rows = route.locator('tbody tr');
  await expect(rows.locator('th')).toHaveText(['KTST', 'ENRUT', 'KNOC']);
  await expect(rows.nth(1)).toContainText('direct');
  // No position yet: nothing is marked.
  await expect(route.locator('tr[aria-current]')).toHaveCount(0);
  // Past the origin and heading for ENRUT: ENRUT is the active fix and KTST is flown.
  await emit(page, {lat: 38.3, lon: -121.3, heading: 45, groundspeed: 120});
  await expect(route.locator('tr[aria-current="step"] th')).toHaveText('ENRUT');
  await expect(rows.nth(0)).toHaveClass('flown');
  // It agrees with the map's readout.
  await expect(page.getByTestId('next-waypoint').locator('.next-wp-ident')).toContainText('ENRUT');
  // A press on the map closes the list.
  await map.click({position: {x: 300, y: 300}});
  await expect(rows.first()).toBeHidden();
});

// The plan reversed (KNOC → KTST): KTST, the destination, has approach charts in the fixture (KNOC has none).
const PLAN_TO_KTST = ['I', '1100 Version', 'CYCLE 2611', 'ADEP KNOC', 'ADES KTST', 'NUMENR 2', '1 KNOC ADEP 50 37.600000 -122.000000', '1 KTST ADES 412 37.500000 -122.250000', ''].join('\n');

test('destination approach charts: listed in the plan panel and one opens its chart', async ({page}) => {
  await openFixture(page, {xplane: true});
  await flightPlanInput(page).setInputFiles({name: 'toktst.fms', mimeType: 'text/plain', buffer: Buffer.from(PLAN_TO_KTST)});
  const approaches = page.locator('.load-flightplan-approaches');
  // The approaches sit in a dropdown: its summary names the destination and counts them.
  await expect(approaches.locator('summary')).toHaveText('KTST approaches 2');
  await approaches.locator('summary').click();
  const buttons = approaches.getByRole('button');
  await expect(buttons).toHaveCount(2);
  await expect(buttons.filter({hasText: 'RNAV RWY 28'})).toBeEnabled();
  await buttons.filter({hasText: 'ILS RWY 10'}).click();
  await expect(page.getByTestId('status-bar')).toContainText('KTST 11-2');
  // Picking one closes the dropdown.
  await expect(buttons).toHaveCount(0);
});

test('no approaches section without a plan; a plan whose destination has no charts says so (approach)', async ({page}) => {
  await openFixture(page, {xplane: true});
  await expect(page.locator('.load-flightplan-approaches')).toHaveCount(0);
  await flightPlanInput(page).setInputFiles(PLAN_FMS);
  await expect(page.locator('.load-flightplan-approaches')).toContainText('No approach charts for KNOC');
});

test('Clear removes the flight line', async ({page}) => {
  await page.goto('/');
  await page.getByTestId('folder-input').setInputFiles(jeppesen);
  await addXplane(page);
  await flightPlanInput(page).setInputFiles(PLAN_FMS);
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect(map).toBeVisible();
  await expect.poll(async () => (await flightLineBox(map)).n).toBeGreaterThan(50);
  await page.getByRole('button', {name: 'Clear'}).click();
  // The flight line is gone.
  await expect.poll(async () => (await flightLineBox(map)).n).toBe(0);
});

test('a malformed .fms shows an error and leaves the map without a flight line', async ({page}) => {
  await openFixture(page, {xplane: true});
  // Go to the Map first so we can see the line never appears; no plan is loaded yet.
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect(map).toBeVisible();
  expect((await flightLineBox(map)).n).toBe(0);

  // A file that isn't a v1100 .fms: the parser rejects it.
  const bad = join(mkdtempSync(join(tmpdir(), 'koukuuzu-e2e-fms-')), 'bad.fms');
  writeFileSync(bad, 'this is not a flight plan\n');
  await flightPlanInput(page).setInputFiles(bad);
  await expect(page.getByRole('alert')).toContainText('Not an X-Plane .fms flight plan');
  // The map is unchanged: no flight line was drawn from the bad file.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  expect((await flightLineBox(map)).n).toBe(0);
});

test('a ?plan= URL runs the real import and draws the flight line', async ({page}) => {
  const {readFileSync} = await import('node:fs');
  const plan = Buffer.from(readFileSync(PLAN_FMS)).toString('base64url');
  await page.goto('/?plan=' + plan);
  await page.getByTestId('folder-input').setInputFiles(jeppesen);
  await addXplane(page);
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect(map).toBeVisible();
  await expect.poll(async () => (await flightLineBox(map)).n).toBeGreaterThan(50);
});

test('a garbage ?plan= shows the error and leaves the app usable', async ({page}) => {
  await page.goto('/?plan=bad!!');
  await page.getByTestId('folder-input').setInputFiles(jeppesen);
  await expect(page.getByRole('group', {name: 'View'})).toBeVisible();
  await expect(page.getByRole('alert').filter({hasText: /flight plan/i})).toBeVisible();
});

// --- Track-up (heading-up) rotation --------------------------------------------------------------
// These prove the whole map rotates heading-up: the fixture plan's violet flight line runs from the
// plan origin KTST toward ENRUT/KNOC at a fixed geographic bearing, and with the ownship followed and
// centred at KTST that line emanates from the canvas centre. Track-up rotates the view about the
// ownship, so the line's direction-from-centre swings by the heading; north-up leaves it put.

/** The violet flight-line pixels' centroid (same colour test as flightLineBox): count and centroid in device px. */
function flightLineCentroid(map: ReturnType<Page['getByRole']>): Promise<{n: number; cx: number; cy: number; w: number; h: number}> {
  return map.evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    const d = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    let n = 0;
    let sx = 0;
    let sy = 0;
    for (let py = 0; py < canvas.height; py++) {
      for (let px = 0; px < canvas.width; px++) {
        const i = (py * canvas.width + px) * 4;
        const [R, G, B] = [d[i]!, d[i + 1]!, d[i + 2]!];
        if (B > 170 && R - G > 30 && B - R > 40) {
          n++;
          sx += px;
          sy += py;
        }
      }
    }
    return {n, cx: n ? sx / n : 0, cy: n ? sy / n : 0, w: canvas.width, h: canvas.height};
  });
}

/** The direction (degrees, atan2 screen convention) of the violet centroid from the canvas centre. */
function flightLineDir(m: {n: number; cx: number; cy: number; w: number; h: number}): number {
  return (Math.atan2(m.cy - m.h / 2, m.cx - m.w / 2) * 180) / Math.PI;
}

/** Smallest signed difference a − b in (−180, 180]. */
function angleDelta(a: number, b: number): number {
  let d = (a - b) % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

/** Red north-indicator pixels (#ff3b30 = rgb(255,59,48)) in the map's top-right corner, where it's drawn. */
function northIndicatorPixels(map: ReturnType<Page['getByRole']>): Promise<number> {
  return map.evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    const d = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    let n = 0;
    for (let py = 0; py < canvas.height; py++) {
      for (let px = 0; px < canvas.width; px++) {
        // The glyph sits at ~30 CSS px in from the top-left; probe the top-left corner generously.
        if (py > canvas.height * 0.25 || px > canvas.width * 0.25) continue;
        const i = (py * canvas.width + px) * 4;
        const [R, G, B] = [d[i]!, d[i + 1]!, d[i + 2]!];
        // #ff3b30: strong red, low green/blue — distinct from land/sea/airspace/violet and the magenta ring.
        if (R > 200 && G < 110 && B < 110 && R - G > 120 && R - B > 120) n++;
      }
    }
    return n;
  });
}

/** Load the fixture folder + plan, go to the Map (import does that), connect the sim; returns the map locator. */
async function mapWithPlanAndSim(page: Page): Promise<ReturnType<Page['getByRole']>> {
  await installXplaneStub(page);
  await page.goto('/');
  await page.getByTestId('folder-input').setInputFiles(jeppesen);
  await addXplane(page);
  await flightPlanInput(page).setInputFiles(PLAN_FMS);
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect(map).toBeVisible();
  await expect.poll(async () => (await flightLineBox(map)).n).toBeGreaterThan(50);
  await page.getByRole('button', {name: 'Connect to X-Plane'}).click();
  await expect(page.getByText('Connected', {exact: true})).toBeVisible();
  return map;
}

test('track-up rotates the whole map heading-up: the flight line swings by the heading', async ({page}) => {
  const map = await mapWithPlanAndSim(page);
  // On the ground at the plan origin KTST: follow centres the ownship here, so the violet flight line
  // runs from the canvas centre toward ENRUT/KNOC at its fixed geographic bearing.
  await emit(page, {lat: 37.5, lon: -122.25, heading: 0, groundspeed: 0, onGround: true});
  await expect.poll(async () => (await flightLineCentroid(map)).n).toBeGreaterThan(30);
  const baseline = flightLineDir(await flightLineCentroid(map));

  // Track-up is OFF by default: the north indicator isn't drawn, and a heading change does NOT rotate the map.
  expect(await northIndicatorPixels(map)).toBe(0);
  await emit(page, {lat: 37.5, lon: -122.25, heading: 90, groundspeed: 0, onGround: true});
  expect(Math.abs(angleDelta(flightLineDir(await flightLineCentroid(map)), baseline))).toBeLessThan(12);

  // Turn Track up ON (the control reads "North up" while off), then emit a 090° heading.
  await page.getByRole('button', {name: 'North up'}).click();
  await expect(page.getByRole('button', {name: 'Track up'})).toBeVisible();
  await emit(page, {lat: 37.5, lon: -122.25, heading: 90, groundspeed: 0, onGround: true});

  // The flight line's direction-from-centre swung by ~the heading (≈90°). This fails flat if the map
  // didn't rotate (the Task-4 bug would leave the line put, delta ≈ 0).
  await expect
    .poll(async () => Math.abs(angleDelta(flightLineDir(await flightLineCentroid(map)), baseline)))
    .toBeGreaterThan(70);
  const rotated = Math.abs(angleDelta(flightLineDir(await flightLineCentroid(map)), baseline));
  expect(rotated).toBeLessThan(110);
  // And the red north indicator is now drawn in the top-right corner.
  expect(await northIndicatorPixels(map)).toBeGreaterThan(0);
});

test('map follow keeps the zoom: zooming keeps Following and Track up, and re-following keeps the zoom', async ({page}) => {
  const map = await mapWithPlanAndSim(page);
  const sample = {lat: 37.5, lon: -122.25, heading: 0, groundspeed: 0, onGround: true};
  await emit(page, sample);
  await expect.poll(async () => (await ownshipMark(map)).n).toBeGreaterThan(30);
  await page.getByRole('button', {name: 'North up'}).click();
  await expect(page.getByRole('button', {name: 'Track up'})).toBeVisible();
  const span = async () => {
    const b = await flightLineBox(map);
    return Math.hypot(b.maxX - b.minX, b.maxY - b.minY);
  };
  // Zoom well out with the buttons and the wheel: follow and track-up both survive, the ownship stays centred.
  const zoomOut = page.getByRole('button', {name: 'Zoom out', exact: true});
  for (let i = 0; i < 6; i++) await zoomOut.click();
  const box = (await map.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx + 150, cy + 90);
  await page.mouse.wheel(0, 200);
  await expect(page.getByRole('button', {name: 'Following', exact: true})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Track up'})).toBeVisible();
  await emit(page, sample);
  await expect.poll(async () => offCentre(await ownshipMark(map))).toBeLessThan(0.05);
  // The whole route is on screen at this zoom, so its drawn span measures the zoom.
  await expect.poll(async () => (await flightLineBox(map)).n).toBeGreaterThan(50);
  const zoomedOut = await span();
  expect(zoomedOut).toBeLessThan(Math.hypot(box.width, box.height) * 1.2);

  // A pan breaks follow; re-following recentres at the pilot's zoom rather than snapping back to the cockpit zoom.
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 120, cy + 60, {steps: 5});
  await page.mouse.up();
  await page.getByRole('button', {name: 'Follow', exact: true}).click();
  await emit(page, sample);
  await expect.poll(async () => offCentre(await ownshipMark(map))).toBeLessThan(0.05);
  await expect.poll(async () => (await flightLineBox(map)).n).toBeGreaterThan(50);
  const after = await span();
  expect(Math.abs(after - zoomedOut) / zoomedOut).toBeLessThan(0.1);
});

test('a manual pan breaks track-up: re-following is north-up again', async ({page}) => {
  const map = await mapWithPlanAndSim(page);
  await emit(page, {lat: 37.5, lon: -122.25, heading: 0, groundspeed: 0, onGround: true});
  await expect.poll(async () => (await flightLineCentroid(map)).n).toBeGreaterThan(30);
  const baseline = flightLineDir(await flightLineCentroid(map));

  // Enable track-up and rotate with a 090° heading.
  await page.getByRole('button', {name: 'North up'}).click();
  await emit(page, {lat: 37.5, lon: -122.25, heading: 90, groundspeed: 0, onGround: true});
  await expect
    .poll(async () => Math.abs(angleDelta(flightLineDir(await flightLineCentroid(map)), baseline)))
    .toBeGreaterThan(70);

  // A manual pan breaks follow (and with it track-up): the Follow control reverts and the north arrow goes.
  const box = (await map.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 100, cy, {steps: 5});
  await page.mouse.move(cx + 200, cy, {steps: 5});
  await page.mouse.up();
  await expect(page.getByRole('button', {name: 'Follow', exact: true})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Track up'})).toHaveCount(0);

  // Re-follow (recenters the ownship) — track-up stayed off, so the control reads "North up" again and
  // a further 090° sample is drawn north-up: the flight line is back to its un-rotated bearing.
  await page.getByRole('button', {name: 'Follow', exact: true}).click();
  await emit(page, {lat: 37.5, lon: -122.25, heading: 90, groundspeed: 0, onGround: true});
  await expect(page.getByRole('button', {name: 'North up'})).toBeVisible();
  await expect.poll(async () => (await flightLineCentroid(map)).n).toBeGreaterThan(30);
  expect(Math.abs(angleDelta(flightLineDir(await flightLineCentroid(map)), baseline))).toBeLessThan(15);
  expect(await northIndicatorPixels(map)).toBe(0);
});

// Next-waypoint readout. The fixture plan is KTST (37.5,-122.25) -> ENRUT (38.6,-121.0) -> KNOC (37.6,-122.0); KNOC lies
// near KTST, so the monotonic sequencer hops past a leg-end that is farther away than the one after it. A position at
// (38.3,-121.3) is ~23 NM from ENRUT and ~53 NM from KNOC: the active waypoint is ENRUT.
test('next-waypoint readout is absent without an ownship or without a plan', async ({page}) => {
  await installXplaneStub(page);
  await openFixture(page, {xplane: true});
  await connectSim(page);
  // Connected, but no plan loaded: inert even once a sample arrives.
  await emit(page, {lat: 38.3, lon: -121.3, heading: 45, groundspeed: 120});
  await expect(page.getByTestId('next-waypoint')).toHaveCount(0);

  // Plan loaded in a fresh page, sim not yet connected (no ownship): inert.
  await page.goto('/');
  await installXplaneStub(page);
  await page.goto('/');
  await page.getByTestId('folder-input').setInputFiles(jeppesen);
  await addXplane(page);
  await flightPlanInput(page).setInputFiles(PLAN_FMS);
  await expect(page.getByRole('img', {name: 'Map around KTST'})).toBeVisible();
  await expect(page.getByTestId('next-waypoint')).toHaveCount(0);
});

test('next-waypoint readout shows the active leg: ident, distance, bearing and ETE', async ({page}) => {
  await mapWithPlanAndSim(page);
  await emit(page, {lat: 38.3, lon: -121.3, heading: 45, groundspeed: 120});
  const hud = page.getByTestId('next-waypoint');
  await expect(hud).toBeVisible();
  await expect(hud.locator('.next-wp-ident')).toContainText('ENRUT');
  await expect(hud.locator('.next-wp-ident')).not.toContainText('KTST');
  await expect(hud).toContainText(/\d+(\.\d+)? NM/);
  await expect(hud).toContainText(/\d{3}°/);
  // At 120 kt the ETE is a time, never the em dash.
  await expect(hud).toContainText(/\d+:\d{2}/);
  await expect(hud).not.toContainText('—');
});

test('next-waypoint readout advances past a fix and never regresses', async ({page}) => {
  await mapWithPlanAndSim(page);
  const ident = page.getByTestId('next-waypoint').locator('.next-wp-ident');
  await emit(page, {lat: 38.3, lon: -121.3, heading: 45, groundspeed: 120});
  await expect(ident).toContainText('ENRUT');
  // Abeam / over ENRUT: captured, so the next leg's fix (KNOC) becomes active.
  await emit(page, {lat: 38.6, lon: -121.0, heading: 45, groundspeed: 120});
  await expect(ident).toContainText('KNOC');
  // Wander back toward the previous leg: the ident must not go back to ENRUT.
  await emit(page, {lat: 38.3, lon: -121.3, heading: 225, groundspeed: 120});
  await expect(ident).toContainText('KNOC');
  await expect(ident).not.toContainText('ENRUT');
});

// Dark mode. Share of a canvas's opaque pixels that are light (all channels > 200) or dark (all < 70).
function toneShare(canvas: ReturnType<Page['getByTestId']>, tone: 'light' | 'dark'): Promise<number> {
  return canvas.evaluate((el, tone) => {
    const c = el as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      const [r, g, b] = [d[i]!, d[i + 1]!, d[i + 2]!];
      if (tone === 'light' ? r > 200 && g > 200 && b > 200 : r < 70 && g < 70 && b < 70) n++;
    }
    return n / (d.length / 4);
  }, tone);
}

test('theme: Auto follows the computer, Light and Dark override it, and the choice is remembered', async ({page}) => {
  await page.emulateMedia({colorScheme: 'light'});
  await openFixture(page);
  const html = page.locator('html');
  const theme = page.getByRole('group', {name: 'Theme'});
  await expect(html).toHaveAttribute('data-theme', 'light');
  await expect(theme.getByRole('button', {name: 'Auto'})).toHaveAttribute('aria-pressed', 'true');
  // Auto tracks the computer's setting, live.
  await page.emulateMedia({colorScheme: 'dark'});
  await expect(html).toHaveAttribute('data-theme', 'dark');
  // Light overrides a dark computer; Dark overrides a light one.
  await theme.getByRole('button', {name: 'Light'}).click();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({colorScheme: 'light'});
  await theme.getByRole('button', {name: 'Dark'}).click();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  // Remembered across a reload, and the opening screen is dark too.
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await page.getByTestId('folder-input').setInputFiles(jeppesen);
  await expect(page.getByRole('group', {name: 'Theme'}).getByRole('button', {name: 'Dark'})).toHaveAttribute('aria-pressed', 'true');
});

test('dark mode draws night charts: the white page goes dark, and print stays black on white', async ({page}) => {
  await openFixture(page);
  await page.getByRole('button', {name: /10-9 AIRPORT/}).click();
  const chart = page.getByTestId('chart-canvas');
  await expect.poll(() => inkedPixels(page)).toBeGreaterThan(0);
  // Light: the sheet is white.
  expect(await toneShare(chart, 'light')).toBeGreaterThan(0.2);
  await page.getByRole('group', {name: 'Theme'}).getByRole('button', {name: 'Dark'}).click();
  // Dark: no white sheet left; the canvas is dark (the night page and the table).
  await expect.poll(() => toneShare(chart, 'light')).toBeLessThan(0.02);
  expect(await toneShare(chart, 'dark')).toBeGreaterThan(0.8);
  // Printing renders the chart for paper: white again, whatever the theme.
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  expect(await toneShare(chart, 'light')).toBeGreaterThan(0.5);
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await expect.poll(() => toneShare(chart, 'light')).toBeLessThan(0.02);
});

test('dark mode darkens the map and asks Mapbox for its dark style', async ({page}) => {
  const tile = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAE0lEQVR4nGNkeMaAFTBhFx6sEgC47AD2ONBoegAAAABJRU5ErkJggg==', 'base64');
  const asked: string[] = [];
  await page.route('https://api.mapbox.com/**', (route) => {
    asked.push(route.request().url());
    return route.fulfill({status: 200, contentType: 'image/png', headers: {'access-control-allow-origin': '*'}, body: tile});
  });
  await openFixture(page, {xplane: true});
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  const map = page.getByTestId('map-canvas');
  await expect(page.getByRole('img', {name: 'Map around KTST'})).toBeVisible();
  // The map's own ground (MORA shading): light by day, dark at night.
  await expect.poll(() => toneShare(map, 'light')).toBeGreaterThan(0.3);
  await page.getByRole('group', {name: 'Theme'}).getByRole('button', {name: 'Dark'}).click();
  await expect.poll(() => toneShare(map, 'light')).toBeLessThan(0.02);
  expect(await toneShare(map, 'dark')).toBeGreaterThan(0.6);
  // Mapbox: the same background choice now reads "Mapbox dark" and fetches the dark style.
  const background = page.getByRole('combobox', {name: 'Background'});
  await expect(background.locator('option[value="mapbox-outdoors"]')).toHaveText('Mapbox dark');
  await background.selectOption('mapbox-outdoors');
  await page.getByRole('textbox', {name: 'Mapbox access token'}).fill('pk.test-token');
  await page.getByRole('button', {name: 'Save'}).click();
  await expect.poll(() => asked.length).toBeGreaterThan(0);
  expect(asked.every((u) => u.includes('/styles/v1/mapbox/dark-v11/tiles/'))).toBe(true);
});

// Airport weather: the app's own /wx relay is answered here (the real one asks NOAA), so no test touches the network.
// Built when asked for, so "14 min ago" is true whenever in the run the test gets to it.
const wxKtst = () => [
  {
    icaoId: 'KTST',
    obsTime: Math.floor(Date.now() / 1000) - 14 * 60,
    wdir: 280,
    wspd: 18,
    altim: 1013.2,
    fltCat: 'MVFR',
    rawOb: 'METAR KTST 181256Z 28018KT 4SM BR BKN025 12/10 A2992',
    rawTaf: 'TAF KTST 181130Z 1812/1912 28015KT P6SM SCT030 FM181800 30020G30KT P6SM BKN040 TEMPO 1820/1822 3SM SHRA',
  },
];

// The ATIS source is answered here too: no digital ATIS unless the test gives one.
async function stubWx(page: Page, answer: (id: string) => {status: number; body: string}, atis: () => {status: number; body: string} = () => ({status: 404, body: '{"error":"No results found"}'})): Promise<string[]> {
  const asked: string[] = [];
  await page.route('https://atis.info/api/*', (route) => {
    const {status, body} = atis();
    return route.fulfill({status, contentType: 'application/json', headers: {'access-control-allow-origin': '*'}, body});
  });
  await page.route('**/wx?id=*', (route) => {
    const id = new URL(route.request().url()).searchParams.get('id') ?? '';
    asked.push(id);
    const {status, body} = answer(id);
    return route.fulfill({status, contentType: 'application/json', body});
  });
  return asked;
}

test('weather is off until switched on; then the Info tab shows the METAR, the wind on each runway and the TAF, and the choice is remembered', async ({page}) => {
  const asked = await stubWx(page, () => ({status: 200, body: JSON.stringify(wxKtst())}));
  await openFixture(page, {xplane: true});
  await page.getByRole('tab', {name: 'Info'}).click();
  const wx = page.getByRole('region', {name: 'Weather'});
  const toggle = wx.getByRole('checkbox', {name: 'METAR and TAF'});
  await expect(toggle).not.toBeChecked();
  await page.waitForTimeout(300);
  expect(asked).toEqual([]);

  await toggle.check();
  await expect(wx).toContainText('METAR KTST 181256Z 28018KT 4SM BR BKN025 12/10 A2992');
  expect(asked).toEqual(['KTST']);
  await expect(wx).toContainText('Observed 14 min ago');
  await expect(wx.locator('.wx-category')).toHaveText('MVFR');
  // The wind is from 280°: runway 28 has the headwind and is listed first, 10 the tailwind.
  const rows = wx.getByRole('table', {name: 'Wind on each runway'}).getByRole('row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('28');
  await expect(rows.nth(0)).toContainText('headwind');
  await expect(rows.nth(1)).toContainText('10');
  await expect(rows.nth(1)).toContainText('tailwind');
  // The TAF, one change group a line.
  await expect(wx.locator('.wx-taf span')).toHaveText(['TAF KTST 181130Z 1812/1912 28015KT P6SM SCT030', 'FM181800 30020G30KT P6SM BKN040', 'TEMPO 1820/1822 3SM SHRA']);

  // Remembered: after a reload it loads without being asked again.
  await page.reload();
  await page.getByTestId('folder-input').setInputFiles(jeppesen);
  await addXplane(page);
  await page.getByRole('searchbox', {name: 'Airport'}).fill('KTST');
  await page.getByRole('button', {name: /KTST/}).first().click();
  await page.getByRole('tab', {name: 'Info'}).click();
  await expect(page.getByRole('region', {name: 'Weather'})).toContainText('METAR KTST');
  // Switched off, it is gone and stays off.
  await page.getByRole('region', {name: 'Weather'}).getByRole('checkbox', {name: 'METAR and TAF'}).uncheck();
  await expect(page.getByRole('region', {name: 'Weather'})).not.toContainText('METAR KTST');
});

test('weather says when an airport has no report, and when it could not be loaded; Refresh asks again', async ({page}) => {
  let mode: 'none' | 'down' | 'ok' = 'none';
  const asked = await stubWx(page, () => (mode === 'none' ? {status: 200, body: '[]'} : mode === 'down' ? {status: 502, body: '{"error":"weather source not reachable"}'} : {status: 200, body: JSON.stringify(wxKtst())}));
  await openFixture(page, {xplane: true});
  await page.getByRole('tab', {name: 'Info'}).click();
  const wx = page.getByRole('region', {name: 'Weather'});
  await wx.getByRole('checkbox', {name: 'METAR and TAF'}).check();
  await expect(wx).toContainText('No weather report for this airport.');
  mode = 'down';
  await wx.getByRole('button', {name: 'Refresh'}).click();
  await expect(wx).toContainText("Weather couldn't be loaded.");
  mode = 'ok';
  await wx.getByRole('button', {name: 'Refresh'}).click();
  await expect(wx).toContainText('METAR KTST');
  expect(asked).toEqual(['KTST', 'KTST', 'KTST']);
});

const simRaw = (page: Page, data: Record<string, unknown>) => page.evaluate((d) => (window as unknown as {__xplaneRaw: (d: Record<string, unknown>) => void}).__xplaneRaw(d), data);

test("sim weather: at the airport, the sim's own weather is shown and drives the runway wind, with nothing asked of NOAA", async ({page}) => {
  const asked = await stubWx(page, () => ({status: 200, body: JSON.stringify(wxKtst())}));
  await installXplaneStub(page);
  await openFixture(page, {xplane: true});
  await connectSim(page);
  await page.getByRole('tab', {name: 'Info'}).click();
  const wx = page.getByRole('region', {name: 'Weather'});
  // Connected, but no weather reported yet: nothing from the sim.
  await emit(page, {lat: 37.5, lon: -122.25, heading: 100, groundspeed: 0, onGround: true});
  await expect(wx.locator('.wx-sim')).toHaveCount(0);
  // On the ground at KTST with no surface layer reported (−1 kt): the wind at the aircraft, 280° at 9.26 m/s (18 kt).
  await simRaw(page, {11: 280, 12: 9.26, 13: 0, 14: 8, 15: 14.2, 16: [9.1, 5], 17: 101800, 18: [0.2, 0, 0], 19: [914.4, 2000, 3000], 20: [0], 21: [-1]});
  const sim = wx.locator('.wx-sim');
  await expect(sim).toContainText('In the sim, under the aircraft');
  await expect(sim).toContainText('280° true at 18 kt');
  await expect(sim).toContainText('8 SM');
  await expect(sim).toContainText('14 °C, dewpoint 9 °C');
  await expect(sim).toContainText('1018 hPa');
  await expect(sim).toContainText('FEW 3,000 ft');
  // The runway wind comes from the sim, with the METAR switch still off and NOAA never asked.
  const table = wx.getByRole('table', {name: 'Wind on each runway'});
  await expect(table.locator('caption')).toHaveText('Runway wind, from the sim');
  await expect(table.getByRole('row').nth(0)).toContainText('28');
  await expect(table.getByRole('row').nth(0)).toContainText('headwind');
  await expect(wx.getByRole('checkbox', {name: 'METAR and TAF'})).not.toBeChecked();
  expect(asked).toEqual([]);
  // Away from the airport the sim's weather is no longer this airport's.
  await emit(page, {lat: 39, lon: -120, heading: 100, groundspeed: 250, onGround: false});
  await expect(wx.locator('.wx-sim')).toHaveCount(0);
  await expect(table).toHaveCount(0);
});

test('sim weather on approach: high up near the airport, the surface layer gives the runway wind; without one the wind aloft is not used', async ({page}) => {
  await installXplaneStub(page);
  await openFixture(page, {xplane: true});
  await connectSim(page);
  await page.getByRole('tab', {name: 'Info'}).click();
  const wx = page.getByRole('region', {name: 'Weather'});
  const table = wx.getByRole('table', {name: 'Wind on each runway'});
  // 6 NM out at 1,500 m (4,900 ft): the wind at the aircraft is 250° at 30 m/s, the surface layer 100° at 12 kt.
  await emit(page, {lat: 37.5, lon: -122.375, heading: 90, groundspeed: 180, onGround: false});
  await simRaw(page, {11: 250, 12: 30, 13: 1500, 17: 101300, 20: [100, 200, 250], 21: [12, 25, 58], 22: [16, 10, 2]});
  await expect(wx.locator('.wx-sim')).toContainText('100° true at 12 kt');
  await expect(wx.locator('.wx-sim')).toContainText('16 °C');
  await expect(table.locator('caption')).toHaveText('Runway wind, from the sim');
  await expect(table.getByRole('row').nth(0)).toContainText('10');
  // The sim stops filling the surface layer in (−1 kt): at this height there is no surface wind to show.
  await page.waitForTimeout(2100);
  await simRaw(page, {20: [0, 200, 250], 21: [-1, 25, 58]});
  await expect(wx.locator('.wx-sim')).toContainText('Not reported at this height');
  await expect(table).toHaveCount(0);
});

test('pinboard: a chart pinned from the list sits in the bar at the bottom, opens from there, is remembered, and can be unpinned', async ({page}) => {
  await openFixture(page);
  const board = page.getByRole('navigation', {name: 'Pinned charts'});
  // Nothing pinned: no bar at all.
  await expect(board).toHaveCount(0);
  const charts = page.getByRole('navigation', {name: 'Charts for KTST'});
  await charts.getByRole('button', {name: 'Pin chart 10-9', exact: true}).click();
  await expect(charts.getByRole('button', {name: 'Unpin chart 10-9', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await expect(board.getByRole('group', {name: 'KTST'}).getByRole('button', {name: /10-9 AIRPORT/})).toBeVisible();
  // Open another chart, then come back through the pin.
  await charts.getByRole('button', {name: /10-9E SYMBOLS/}).click();
  await expect(page.getByTestId('status-bar')).toContainText('KTST 10-9E');
  await board.getByRole('button', {name: /10-9 AIRPORT/}).click();
  await expect(page.getByTestId('status-bar')).toContainText('KTST 10-9 AIRPORT');
  await expect(board.getByRole('button', {name: /10-9 AIRPORT/})).toHaveAttribute('aria-current', 'true');

  // Another airport's list is showing: its pin brings the chart, and KTST's list, back.
  await page.getByRole('searchbox', {name: 'Airport'}).fill('fieldtown');
  await page.getByRole('button', {name: /KVFR/}).click();
  await expect(page.getByRole('navigation', {name: 'Charts for KVFR'})).toBeVisible();
  await board.getByRole('button', {name: /10-9 AIRPORT/}).click();
  await expect(page.getByRole('navigation', {name: 'Charts for KTST'})).toBeVisible();
  await expect(page.getByTestId('status-bar')).toContainText('KTST 10-9 AIRPORT');

  // Remembered across a reload.
  await page.reload();
  await page.getByTestId('folder-input').setInputFiles(jeppesen);
  await expect(page.getByRole('navigation', {name: 'Pinned charts'}).getByRole('button', {name: /10-9 AIRPORT/})).toBeVisible();
  // Unpinned from the bar, the bar goes.
  await page.getByRole('navigation', {name: 'Pinned charts'}).getByRole('button', {name: 'Unpin KTST 10-9'}).click();
  await expect(page.getByRole('navigation', {name: 'Pinned charts'})).toHaveCount(0);
});

test("pinboard: loading a plan pins its airports' diagrams; a new plan or Clear takes those away and leaves the viewer's own", async ({page}) => {
  await openFixture(page, {xplane: true});
  const board = page.getByRole('navigation', {name: 'Pinned charts'});
  // The viewer's own pin first.
  await page.getByRole('navigation', {name: 'Charts for KTST'}).getByRole('button', {name: 'Pin chart 10-9E', exact: true}).click();
  await expect(board.getByRole('button', {name: /10-9E SYMBOLS/})).toBeVisible();
  // KTST → KNOC: KTST's diagram is pinned for the plan (KNOC has no charts).
  await flightPlanInput(page).setInputFiles(PLAN_FMS);
  await expect(board.getByRole('button', {name: /10-9 AIRPORT/})).toBeVisible();
  await expect(board.getByRole('button', {name: /10-9 AIRPORT/})).toHaveAttribute('title', /pinned for the flight plan/);
  // Clearing the plan takes its pin away and leaves the viewer's.
  await page.getByRole('button', {name: 'Clear plan'}).click();
  await expect(board.getByRole('button', {name: /10-9 AIRPORT/})).toHaveCount(0);
  await expect(board.getByRole('button', {name: /10-9E SYMBOLS/})).toBeVisible();
});

test('pinned charts lead their tab, in the order pinned; unpinning puts a chart back', async ({page}) => {
  await openFixture(page);
  const charts = page.getByRole('navigation', {name: 'Charts for KTST'});
  const rows = charts.locator('li');
  await expect(rows.first()).toContainText('10-9 AIRPORT');
  await charts.getByRole('button', {name: 'Pin chart 10-9E', exact: true}).click();
  await charts.getByRole('button', {name: 'Pin chart 10-9C', exact: true}).click();
  await expect(rows.nth(0)).toContainText('10-9E');
  await expect(rows.nth(1)).toContainText('10-9C');
  await expect(rows.nth(2)).toContainText('10-9 AIRPORT');
  await charts.getByRole('button', {name: 'Unpin chart 10-9E', exact: true}).click();
  await expect(rows.nth(0)).toContainText('10-9C');
  await charts.getByRole('button', {name: 'Unpin chart 10-9C', exact: true}).click();
  await expect(rows.first()).toContainText('10-9 AIRPORT');
});

test("the plan's approach is starred and first in the APP tab and the strip's approaches; opening an approach pins it for the plan, one at a time", async ({page}) => {
  await openFixture(page, {xplane: true});
  const charts = page.getByRole('navigation', {name: 'Charts for KTST'});
  const board = page.getByRole('navigation', {name: 'Pinned charts'});
  const star = (scope: Locator) => scope.getByRole('img', {name: 'Recommended for your flight plan'});
  // I10 is the fixture's ILS RWY 10, second in the catalog; the plan has no STAR, so no runway ones are starred.
  await flightPlanInput(page).setInputFiles({name: 'i10.fms', mimeType: 'text/plain', buffer: Buffer.from(planWith('APP I10'))});
  await page.locator('.load-flightplan-route').getByRole('button', {name: 'KTST'}).click();
  const approaches = page.locator('.load-flightplan-approaches');
  await approaches.locator('summary').click();
  await expect(approaches.getByRole('button').first()).toContainText('ILS RWY 10');
  await expect(star(approaches)).toHaveCount(1);
  await expect(star(approaches.getByRole('button').first())).toHaveCount(1);
  // Opening a chart that is not an approach pins nothing (the plan's diagram is the only pin).
  await page.keyboard.press('Escape');
  await charts.getByRole('button', {name: /10-9E SYMBOLS/}).click();
  await expect(board.getByRole('button', {name: /^Unpin/})).toHaveCount(1);
  // The APP tab: the plan's approach first, starred.
  await charts.getByRole('tab', {name: 'APP'}).click();
  await expect(charts.locator('li').first()).toContainText('ILS RWY 10');
  await expect(star(charts)).toHaveCount(1);
  await expect(star(charts.locator('li').first())).toHaveCount(1);
  // Opening it pins it for the plan; opening the other replaces that pin.
  await charts.getByRole('button', {name: /ILS RWY 10/}).click();
  await expect(board.getByRole('button', {name: /ILS RWY 10/})).toHaveAttribute('title', /pinned for the flight plan/);
  await charts.getByRole('button', {name: /RNAV RWY 28/}).click();
  await expect(board.getByRole('button', {name: /RNAV RWY 28/})).toBeVisible();
  await expect(board.getByRole('button', {name: /ILS RWY 10/})).toHaveCount(0);
  // Pinned first: the pinned approach leads the tab, the starred one after it.
  await expect(charts.locator('li').nth(0)).toContainText('RNAV RWY 28');
  await expect(charts.locator('li').nth(1)).toContainText('ILS RWY 10');
  // Clearing the plan takes the approach pin away and the stars with it.
  await page.getByRole('button', {name: 'Clear plan'}).click();
  await expect(board.getByRole('button', {name: /RNAV RWY 28/})).toHaveCount(0);
  await expect(star(charts)).toHaveCount(0);
});

// Drawing on charts. Pixels of the red pen (#d1242f) on the chart canvas.
function redInk(page: Page): Promise<number> {
  return page.getByTestId('chart-canvas').evaluate((el) => {
    const c = el as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i]! > 180 && d[i + 1]! < 80 && d[i + 2]! < 90) n++;
    return n;
  });
}

async function dragOnChart(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  const box = (await page.getByTestId('chart-canvas').boundingBox())!;
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * ((from[0] + to[0]) / 2), box.y + box.height * ((from[1] + to[1]) / 2), {steps: 6});
  await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], {steps: 6});
  await page.mouse.up();
}

test('drawing on a chart: the pen draws where dragged, Undo and the eraser take strokes away, and the drawing is kept with the chart', async ({page}) => {
  await openFixture(page);
  await page.getByRole('button', {name: /10-9 AIRPORT/}).click();
  await expect.poll(() => inkedPixels(page)).toBeGreaterThan(0);
  // Not drawing: a drag pans, and leaves no ink.
  await dragOnChart(page, [0.4, 0.4], [0.5, 0.5]);
  expect(await redInk(page)).toBe(0);
  await page.getByRole('button', {name: 'Fit'}).click();

  await page.getByRole('button', {name: 'Draw', exact: true}).click();
  const tools = page.getByRole('group', {name: 'Drawing tool'});
  await expect(tools.getByRole('button', {name: 'Pen'})).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', {name: 'Undo'})).toBeDisabled();
  // Two strokes with the (red, by default) pen.
  await dragOnChart(page, [0.45, 0.3], [0.55, 0.3]);
  await expect.poll(() => redInk(page)).toBeGreaterThan(100);
  const one = await redInk(page);
  await dragOnChart(page, [0.45, 0.6], [0.55, 0.6]);
  await expect.poll(() => redInk(page)).toBeGreaterThan(one * 1.6);
  // Undo takes the last one back.
  await page.getByRole('button', {name: 'Undo'}).click();
  await expect.poll(() => redInk(page)).toBeLessThan(one * 1.2);
  // The eraser takes a stroke it is dragged across.
  await dragOnChart(page, [0.45, 0.6], [0.55, 0.6]);
  await expect.poll(() => redInk(page)).toBeGreaterThan(one * 1.6);
  await tools.getByRole('button', {name: 'Eraser'}).click();
  await dragOnChart(page, [0.5, 0.55], [0.5, 0.65]);
  await expect.poll(() => redInk(page)).toBeLessThan(one * 1.2);
  expect(await redInk(page)).toBeGreaterThan(100);

  // The drawing stays with its chart: gone on another chart, back on this one, and after a reload.
  await page.getByRole('button', {name: /10-9E SYMBOLS/}).click();
  await expect.poll(() => redInk(page)).toBe(0);
  await page.getByRole('button', {name: /10-9 AIRPORT/}).click();
  await expect.poll(() => redInk(page)).toBeGreaterThan(100);
  await page.reload();
  await page.getByTestId('folder-input').setInputFiles(jeppesen);
  await page.getByRole('searchbox', {name: 'Airport'}).fill('KTST');
  await page.getByRole('button', {name: /KTST/}).first().click();
  await page.getByRole('button', {name: /10-9 AIRPORT/}).click();
  await expect.poll(() => redInk(page)).toBeGreaterThan(100);
  // Clear drawing removes it all.
  await page.getByRole('button', {name: 'Draw', exact: true}).click();
  await page.getByRole('button', {name: 'Clear drawing'}).click();
  await expect.poll(() => redInk(page)).toBe(0);
});

test('drawing on a chart: the highlighter and other pen colours draw too, and printing leaves the drawing out', async ({page}) => {
  await openFixture(page);
  await page.getByRole('button', {name: /10-9 AIRPORT/}).click();
  await expect.poll(() => inkedPixels(page)).toBeGreaterThan(0);
  await page.getByRole('button', {name: 'Draw', exact: true}).click();
  const base = await inkedPixels(page);
  // A highlighter stroke adds a wide band of tinted pixels.
  await page.getByRole('group', {name: 'Drawing tool'}).getByRole('button', {name: 'Highlighter'}).click();
  await dragOnChart(page, [0.45, 0.3], [0.55, 0.3]);
  await expect.poll(() => inkedPixels(page)).toBeGreaterThan(base + 800);
  // The pen's colour can be changed: a blue stroke is not red.
  await page.getByRole('group', {name: 'Drawing tool'}).getByRole('button', {name: 'Pen'}).click();
  await page.getByRole('group', {name: 'Pen colour'}).getByRole('button', {name: 'Blue'}).click();
  await dragOnChart(page, [0.45, 0.6], [0.55, 0.6]);
  expect(await redInk(page)).toBe(0);
  const drawn = await inkedPixels(page);
  // Print renders the chart alone.
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  const printed = await page.getByTestId('chart-canvas').evaluate((el) => {
    const c = el as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    // Any pixel with colour in it: the chart's own lines here are black on white.
    for (let i = 0; i < d.length; i += 4) if (Math.max(d[i]!, d[i + 1]!, d[i + 2]!) - Math.min(d[i]!, d[i + 1]!, d[i + 2]!) > 40) n++;
    return n;
  });
  expect(printed).toBe(0);
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await expect.poll(() => inkedPixels(page)).toBeGreaterThan(drawn * 0.9);
});

// Oceanic tracks: the track services are answered here, so no test touches the network.
// FlyCharts' form (both oceans). Across the fixture's map: from 12 NM west of KTST, through the waypoint
// TERMI, to 12 NM east; a second track south of it; and one left over from last month, which is not shown.
const tracksSoon = () => {
  const from = new Date(Date.now() - 3_600_000).toISOString();
  const to = new Date(Date.now() + 6 * 3_600_000).toISOString();
  return [
    {type: 'N', bound: 'W', code: 'A', location: 'EGGX', route: ['3730/12230', 'TERMI', '3730/122'], altitudes: [34000, 36000], valid_from: from, valid_to: to},
    {type: 'P', bound: 'E', code: '14', location: 'RJJJ', route: ['3720N12230W', '3720N12200W'], altitudes: [], valid_from: from, valid_to: to},
    {type: 'N', bound: 'W', code: 'J', location: 'EGGX', route: ['3710/12230', '3710/122'], altitudes: [34000], valid_from: '2026-10-10T11:30:00.000Z', valid_to: '2026-10-10T19:00:00.000Z'},
  ];
};
// VATSIM natTrak's form (the North Atlantic only), the stand-in when FlyCharts can't be reached.
const NAT_API = [{identifier: 'B', active: true, last_routeing: '3730/12230 TERMI 3730/122', valid_from: '2026-11-18T11:30:00.000000Z', valid_to: '2026-11-18T19:00:00.000000Z', flight_levels: [35000], direction: 'west'}];

test("oceanic tracks are off until switched on; then both oceans' tracks in force are drawn and summarised, and switching off removes them", async ({page}) => {
  const asked: string[] = [];
  let flycharts = true;
  let vatsim = true;
  const cors = {'access-control-allow-origin': '*'};
  await page.route('https://api.flycharts.app/**', (route) => {
    asked.push('flycharts');
    return flycharts ? route.fulfill({status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(tracksSoon())}) : route.fulfill({status: 503, headers: cors, body: ''});
  });
  await page.route('https://nattrak.vatsim.net/**', (route) => {
    asked.push('vatsim');
    return vatsim ? route.fulfill({status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(NAT_API)}) : route.fulfill({status: 500, headers: cors, body: ''});
  });
  await withoutApproaches(page);
  await openFixture(page, {xplane: true});
  // The tracks take their own colour: make it one nothing else on the map has.
  await page.addStyleTag({content: '.map-view canvas { --track: rgb(0, 160, 255); }'});
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect(map).toBeVisible();
  const toggle = page.getByRole('checkbox', {name: 'Oceanic tracks'});
  await expect(toggle).not.toBeChecked();
  await page.waitForTimeout(300);
  expect(asked).toEqual([]);
  expect(await layerPixels(map)).toBe(0);

  // On: FlyCharts is asked, and only it. The track that ended last month is left out.
  await toggle.check();
  await expect(page.locator('.tracks-label')).toHaveText(/^NAT A westbound, \d{4}Z to \d{4}Z, FL340 to FL360\. PACOTS 14 eastbound, \d{4}Z to \d{4}Z$/);
  expect(asked).toEqual(['flycharts']);
  // Two lines across the map, each marked at its ends.
  await expect.poll(() => layerPixels(map)).toBeGreaterThan(1500);
  await toggle.uncheck();
  await expect.poll(() => layerPixels(map)).toBe(0);
  await expect(page.locator('.tracks-label')).toHaveCount(0);

  // FlyCharts unreachable: VATSIM stands in for the North Atlantic, and the control says the Pacific is missing.
  flycharts = false;
  await toggle.check();
  await expect(page.locator('.tracks-label')).toHaveText('NAT B westbound, 1130Z to 1900Z, FL350 (North Atlantic only: the Pacific source could not be reached)');
  await expect.poll(() => layerPixels(map)).toBeGreaterThan(700);
  await toggle.uncheck();

  // Neither can be reached: said plainly, and nothing is drawn.
  vatsim = false;
  await toggle.check();
  await expect(page.locator('.tracks-label')).toHaveText('Tracks unavailable');
  expect(await layerPixels(map)).toBe(0);
});

const simWrites = (page: Page) => page.evaluate(() => (window as unknown as {__xplaneWrites?: unknown[]}).__xplaneWrites ?? []);

test('tuning: with the sim connected, a frequency sets the COM standby, an ILS the NAV standby, its course on its own button, and the QNH the altimeter', async ({page}) => {
  await stubWx(page, () => ({status: 200, body: JSON.stringify(wxKtst())}));
  await installXplaneStub(page);
  await openFixture(page, {xplane: true});
  await page.getByRole('tab', {name: 'Info'}).click();
  const details = page.getByRole('region', {name: 'Airport details'});
  // Without the sim the frequencies are plain text: nothing to press.
  await expect(details.getByRole('list', {name: 'Frequencies'}).getByRole('button')).toHaveCount(0);
  await expect(details.getByRole('group', {name: 'Press a frequency to set the standby on'})).toHaveCount(0);
  await connectSim(page);
  // The text reads as before; the numbers are now buttons.
  await expect(details.getByRole('list', {name: 'Frequencies'}).getByRole('listitem')).toHaveText(['ATIS 127.65', 'Test Ground 121.8', 'Test Tower 118.3, 120.1']);
  await details.getByRole('button', {name: 'Set COM1 standby 120.1'}).click();
  await expect(details.getByRole('status')).toHaveText('Set COM1 standby 120.1.');
  expect(await simWrites(page)).toEqual([[{id: 31, value: 120100}]]);
  // The second radio set, remembered across a reload.
  await details.getByRole('radio', {name: 'COM2 and NAV2'}).check();
  await details.getByRole('button', {name: 'Set COM2 standby 121.8'}).click();
  await expect(details.getByRole('status')).toHaveText('Set COM2 standby 121.8.');
  expect((await simWrites(page)).at(-1)).toEqual([{id: 32, value: 121800}]);
  expect(await page.evaluate(() => localStorage.getItem('koukuuzu.sim.radio'))).toBe('2');
  // The ILS frequency: NAV standby in tens of kHz, and only that. The course is not touched.
  await details.getByRole('radio', {name: 'COM1 and NAV1'}).check();
  await expect(details.getByRole('list', {name: 'ILS'}).getByRole('listitem')).toHaveText(['10 ITST 109.5, course 100°, glideslope 3.00°']);
  await details.getByRole('button', {name: 'Set NAV1 standby 109.5'}).click();
  await expect(details.getByRole('status')).toHaveText('Set NAV1 standby 109.5.');
  expect((await simWrites(page)).at(-1)).toEqual([{id: 33, value: 10950}]);
  // The course is its own button, and says it applies at once.
  const courseButton = details.getByRole('button', {name: 'Set NAV1 course 100°'});
  await expect(courseButton).toHaveAttribute('title', /takes effect at once/);
  await courseButton.click();
  await expect(details.getByRole('status')).toHaveText('Set NAV1 course 100°.');
  expect((await simWrites(page)).at(-1)).toEqual([
    {id: 34, value: 100},
    {id: 37, value: 100},
  ]);
  // The altimeter, on both sides. Away from the airport only the METAR gives a QNH, and the button says so.
  const wx = page.getByRole('region', {name: 'Weather'});
  await expect(wx.getByRole('button', {name: /Set altimeter/})).toHaveCount(0);
  await wx.getByRole('checkbox', {name: 'METAR and TAF'}).check();
  await wx.getByRole('button', {name: 'Set altimeter 1013 hPa (29.92 inHg), from the METAR'}).click();
  await expect(wx.getByRole('status')).toHaveText('Set altimeter 1013 hPa (29.92 inHg).');
  expect((await simWrites(page)).at(-1)).toEqual([
    {id: 35, value: 29.92},
    {id: 36, value: 29.92},
  ]);
  // At the airport the sim's own pressure comes first, even with the METAR shown: it is the air being flown in.
  await emit(page, {lat: 37.5, lon: -122.25, heading: 100, groundspeed: 0, onGround: true});
  await simRaw(page, {11: 280, 12: 9.26, 13: 0, 17: 101800});
  await wx.getByRole('button', {name: 'Set altimeter 1018 hPa (30.06 inHg), from the sim'}).click();
  await expect(wx.getByRole('status')).toHaveText('Set altimeter 1018 hPa (30.06 inHg).');
  expect((await simWrites(page)).at(-1)).toEqual([
    {id: 35, value: 30.06},
    {id: 36, value: 30.06},
  ]);
  await expect(wx.getByRole('button', {name: /from the METAR/})).toHaveCount(0);
  // A refusal is said, not hidden.
  await page.evaluate(() => ((window as unknown as {__xplaneRefuse: boolean}).__xplaneRefuse = true));
  await details.getByRole('button', {name: 'Set COM1 standby 118.3'}).click();
  await expect(details.getByRole('status')).toHaveText("Couldn't set COM1 standby 118.3. The sim refused the change.");
  // So is a write the sim accepts and the aircraft then undoes.
  await page.evaluate(() => Object.assign(window, {__xplaneRefuse: false, __xplaneUndo: true}));
  await details.getByRole('button', {name: 'Set COM1 standby 118.3'}).click();
  await expect(details.getByRole('status')).toHaveText("Couldn't set COM1 standby 118.3. The aircraft did not keep it.");
  // Disconnected, the buttons go.
  await page.getByRole('button', {name: 'Disconnect'}).click();
  await expect(details.getByRole('list', {name: 'Frequencies'}).getByRole('button')).toHaveCount(0);
});

test('ATIS: with weather on, an airport with a digital ATIS shows its broadcasts; without one, or with the source down, nothing is added', async ({page}) => {
  let mode: 'both' | 'none' | 'down' = 'both';
  const atisAsked: string[] = [];
  page.on('request', (r) => {
    if (r.url().startsWith('https://atis.info/')) atisAsked.push(r.url());
  });
  await stubWx(
    page,
    () => ({status: 200, body: JSON.stringify(wxKtst())}),
    () =>
      mode === 'down'
        ? {status: 502, body: 'bad gateway'}
        : mode === 'none'
          ? {status: 404, body: '{"error":"No results found"}'}
          : {
              status: 200,
              body: JSON.stringify([
                {airport: 'KTST', type: 'dep', code: 'B', datis: 'TST DEP INFO B 1253Z. DEPG RWY 28.'},
                {airport: 'KTST', type: 'arr', code: 'K', datis: 'TST ARR INFO K 1256Z. 28018KT 4SM BR BKN025 12/10 A2992. ILS RWY 10 APCH IN USE.'},
              ]),
            },
  );
  await openFixture(page, {xplane: true});
  await page.getByRole('tab', {name: 'Info'}).click();
  const wx = page.getByRole('region', {name: 'Weather'});
  // Off: nothing is asked of the ATIS source.
  await expect(wx.locator('.wx-atis')).toHaveCount(0);
  expect(atisAsked).toEqual([]);
  await wx.getByRole('checkbox', {name: 'METAR and TAF'}).check();
  await expect(wx.locator('.wx-atis')).toHaveCount(2);
  await expect(wx.locator('.wx-atis').nth(0)).toContainText('Arrival ATIS information K');
  await expect(wx.locator('.wx-atis').nth(0)).toContainText('ILS RWY 10 APCH IN USE.');
  await expect(wx.locator('.wx-atis').nth(1)).toContainText('Departure ATIS information B');
  expect(atisAsked).toEqual(['https://atis.info/api/KTST']);
  // An airport without one, and the source being down, both leave the METAR as it was.
  for (const next of ['none', 'down'] as const) {
    mode = next;
    await wx.getByRole('button', {name: 'Refresh'}).click();
    await expect(wx.locator('.wx-atis')).toHaveCount(0);
    await expect(wx.locator('.wx-metar')).toContainText('METAR KTST');
  }
});

async function pickAirport(page: Page, icao: string): Promise<void> {
  await page.getByRole('searchbox', {name: 'Airport'}).fill(icao);
  await page.getByRole('button', {name: new RegExp(icao)}).first().click();
  await expect(page.getByRole('navigation', {name: `Charts for ${icao}`})).toBeVisible();
}

test('notes: typed on the Info tab, kept per airport in this browser, and cleared on request', async ({page}) => {
  await openFixture(page);
  await page.getByRole('tab', {name: 'Info'}).click();
  const notes = page.getByRole('region', {name: 'Notes'}).getByRole('textbox', {name: 'Notes'});
  await expect(notes).toHaveValue('');
  await expect(page.getByRole('button', {name: 'Clear notes'})).toHaveCount(0);
  await notes.fill('Gate 4\nCleared to KNOC via TEST1, squawk 4521');
  expect(await page.evaluate(() => localStorage.getItem('koukuuzu.notes'))).toBe(JSON.stringify({KTST: 'Gate 4\nCleared to KNOC via TEST1, squawk 4521'}));
  // Another airport has its own, empty, note; coming back finds this one.
  await pickAirport(page, 'KNOC');
  await page.getByRole('tab', {name: 'Info'}).click();
  await expect(notes).toHaveValue('');
  await notes.fill('Runway 09 closed');
  await pickAirport(page, 'KTST');
  await page.getByRole('tab', {name: 'Info'}).click();
  await expect(notes).toHaveValue('Gate 4\nCleared to KNOC via TEST1, squawk 4521');
  // Kept across a reload.
  await page.reload();
  await openFixture(page);
  await page.getByRole('tab', {name: 'Info'}).click();
  await expect(notes).toHaveValue('Gate 4\nCleared to KNOC via TEST1, squawk 4521');
  // Cleared, the airport's entry goes and the other stays.
  await page.getByRole('button', {name: 'Clear notes'}).click();
  await expect(notes).toHaveValue('');
  expect(await page.evaluate(() => localStorage.getItem('koukuuzu.notes'))).toBe(JSON.stringify({KNOC: 'Runway 09 closed'}));
});

test('measure: dragging on the map reads out distance and true bearing without moving the map; a tap or switching off clears it', async ({page}) => {
  await openFixtureMap(page);
  const map = page.getByTestId('map-canvas');
  const box = (await map.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const readout = page.locator('.map-measure [role=status]');
  await expect(readout).toHaveCount(0);
  // The map may still be drawing (the detailed coastline is fetched once close in, the area reloads): take the picture once
  // nothing is loading and two reads a moment apart agree.
  await page.waitForLoadState('networkidle');
  const image = () => map.evaluate((el) => (el as HTMLCanvasElement).toDataURL().length);
  let before = await image();
  await expect
    .poll(
      async () => {
        const now = await image();
        const settled = now === before;
        before = now;
        return settled;
      },
      {intervals: [250]},
    )
    .toBe(true);
  await page.getByRole('checkbox', {name: 'Measure'}).check();
  await expect(readout).toHaveText('Drag on the map');
  const dragTo = async (dx: number, dy: number) => {
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + dx / 2, cy + dy / 2);
    await page.mouse.move(cx + dx, cy + dy);
    await page.mouse.up();
  };
  const reading = async () => {
    const m = /^([\d.]+) NM, (\d{3})° true$/.exec((await readout.textContent()) ?? '');
    expect(m).not.toBeNull();
    return {nm: Number(m![1]), bearing: Number(m![2])};
  };
  // East across the screen is 090 on a north-up map; south is 180.
  await dragTo(100, 0);
  const east = await reading();
  expect(east.bearing).toBeGreaterThanOrEqual(89);
  expect(east.bearing).toBeLessThanOrEqual(91);
  expect(east.nm).toBeGreaterThan(0);
  await dragTo(0, 100);
  expect((await reading()).bearing).toBe(180);
  // Twice the drag is twice the distance, and the line replaced the first one.
  await dragTo(200, 0);
  const longer = await reading();
  expect(longer.nm / east.nm).toBeGreaterThan(1.9);
  expect(longer.nm / east.nm).toBeLessThan(2.1);
  // The drag measured; it did not pan: the airport is still where a click finds it once measuring is off.
  await page.mouse.click(cx + 150, cy + 80);
  await expect(readout).toHaveText('Drag on the map');
  await page.getByRole('checkbox', {name: 'Measure'}).uncheck();
  await expect(readout).toHaveCount(0);
  await expect.poll(image).toBe(before);
});

test('squawk: with the sim connected, a typed transponder code is set in the sim; only a real code can be', async ({page}) => {
  await installXplaneStub(page);
  await openFixture(page, {xplane: true});
  await page.getByRole('tab', {name: 'Info'}).click();
  const details = page.getByRole('region', {name: 'Airport details'});
  await expect(details.getByRole('textbox', {name: 'Squawk'})).toHaveCount(0);
  await connectSim(page);
  const box = details.getByRole('textbox', {name: 'Squawk'});
  const set = details.getByRole('button', {name: 'Set squawk'});
  await expect(set).toBeDisabled();
  // Digits 8 and 9 and anything else are not taken; four digits make a code.
  await box.pressSequentially('4a5x92');
  await expect(box).toHaveValue('452');
  await expect(set).toBeDisabled();
  await box.pressSequentially('18');
  await expect(box).toHaveValue('4521');
  await set.click();
  await expect(details.getByRole('status')).toHaveText('Set squawk 4521.');
  expect((await simWrites(page)).at(-1)).toEqual([{id: 38, value: 4521}]);
  // A leading zero is kept in what is shown and dropped in the number the sim takes; Enter sets it too.
  await box.fill('0421');
  await box.press('Enter');
  await expect(details.getByRole('status')).toHaveText('Set squawk 0421.');
  expect((await simWrites(page)).at(-1)).toEqual([{id: 38, value: 421}]);
});

// SimBrief

const SIMBRIEF_JSON = readFileSync(fileURLToPath(new URL('./fixtures/simbrief.json', import.meta.url)), 'utf8');

/** Answers every request to simbrief.com with `answer` (the fixture OFP by default), and records the URLs asked for. */
async function stubSimbrief(page: Page, answer: {status?: number; body?: string} = {}): Promise<string[]> {
  const urls: string[] = [];
  await page.route('https://www.simbrief.com/**', (route) => {
    urls.push(route.request().url());
    return route.fulfill({status: answer.status ?? 200, contentType: 'application/json', body: answer.body ?? SIMBRIEF_JSON});
  });
  return urls;
}

async function loadFromSimbrief(page: Page, name: string): Promise<void> {
  await page.getByRole('button', {name: 'SimBrief', exact: true}).click();
  await page.getByRole('textbox', {name: 'SimBrief username or Pilot ID'}).fill(name);
  await page.getByRole('button', {name: 'Load', exact: true}).click();
}

test('SimBrief asks for the user once, then loads the latest plan as the flight plan', async ({page}) => {
  const urls = await stubSimbrief(page);
  await openFixture(page, {xplane: true});
  await loadFromSimbrief(page, 'pilot one');
  const summary = page.locator('.load-flightplan-summary');
  await expect(summary.locator('.load-flightplan-route')).toHaveText('KTST → KNOC');
  expect(urls).toHaveLength(1);
  expect(urls[0]).toContain('username=pilot%20one');
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect.poll(async () => (await flightLineBox(map)).n).toBeGreaterThan(50);
  await expect(summary.locator('.load-flightplan-source')).toHaveText('SimBrief · 18 Nov 0724Z');

  // Reload: the plan and its label are still there.
  await page.reload();
  await page.getByTestId('folder-input').setInputFiles(jeppesen);
  await addXplane(page);
  await expect(page.locator('.load-flightplan-summary .load-flightplan-route')).toHaveText('KTST → KNOC');
  await expect(page.locator('.load-flightplan-summary')).toContainText('SimBrief');

  // The user is remembered: pressing again fetches without asking.
  await page.getByRole('button', {name: 'SimBrief', exact: true}).click();
  await expect.poll(() => urls.length).toBe(2);
  await expect(page.getByRole('textbox', {name: 'SimBrief username or Pilot ID'})).toHaveCount(0);
});

test('SimBrief shows its error and leaves the plan alone', async ({page}) => {
  await openFixture(page, {xplane: true});
  await flightPlanInput(page).setInputFiles(PLAN_FMS);
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect.poll(async () => (await flightLineBox(map)).n).toBeGreaterThan(50);
  await stubSimbrief(page, {status: 400, body: '{"fetch":{"status":"Error: Unknown UserID"}}'});
  await loadFromSimbrief(page, 'nobody');
  await expect(page.getByRole('alert')).toHaveText('Error: Unknown UserID');
  expect((await flightLineBox(map)).n).toBeGreaterThan(50);
});

test('loading a .fms after SimBrief drops the briefing', async ({page}) => {
  await stubSimbrief(page);
  await openFixture(page, {xplane: true});
  await loadFromSimbrief(page, 'pilot one');
  const summary = page.locator('.load-flightplan-summary');
  await expect(summary).toContainText('SimBrief');
  await flightPlanInput(page).setInputFiles(PLAN_FMS);
  await expect(summary).not.toContainText('SimBrief');
  await expect(summary.locator('.load-flightplan-route')).toHaveText('KTST → KNOC');
});

test('the Brief view shows the SimBrief briefing', async ({page}) => {
  await stubSimbrief(page);
  await openFixture(page, {xplane: true});
  await loadFromSimbrief(page, 'pilot one');
  await expect(page.locator('.load-flightplan-summary .load-flightplan-route')).toHaveText('KTST → KNOC');
  const view = page.getByRole('group', {name: 'View'});
  await view.getByRole('button', {name: 'Brief'}).click();
  await expect(view.getByRole('button', {name: 'Brief'})).toHaveAttribute('aria-pressed', 'true');

  for (const name of ['Fuel', 'Weights', 'Times', 'Cruise', 'Nav log', 'Alternates', 'ATC flight plan', 'OFP']) {
    await expect(page.getByRole('heading', {name, exact: true})).toBeVisible();
  }
  const rowNamed = (section: string, label: string) =>
    page
      .getByRole('region', {name: section, exact: true})
      .getByRole('row')
      .filter({has: page.getByRole('rowheader', {name: label, exact: true})});
  await expect(rowNamed('Fuel', 'Block')).toContainText('4,454 lb');
  await expect(rowNamed('Weights', 'Landing weight')).toHaveClass(/over-limit/);
  await expect(rowNamed('Weights', 'Zero-fuel weight')).not.toHaveClass(/over-limit/);

  const navlog = page.getByRole('region', {name: 'Nav log', exact: true}).locator('tbody tr');
  await expect(navlog).toHaveCount(5);
  await expect(navlog.filter({has: page.getByRole('rowheader', {name: /^TOC\b/})})).toHaveCount(1);
  await expect(page.getByRole('region', {name: 'Nav log', exact: true}).getByRole('button', {name: /^Details for /})).toHaveCount(5);

  // The rest of a fix's values and its winds aloft fold out under it: ENRUT has two levels.
  const detailsButton = page.getByRole('button', {name: 'Details for ENRUT'});
  await expect(detailsButton).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('table', {name: 'Winds aloft at ENRUT'})).toHaveCount(0);
  await detailsButton.click();
  await expect(detailsButton).toHaveAttribute('aria-expanded', 'true');
  const details = page.locator('dl[aria-label="Details for ENRUT"]');
  const fact = (label: string) => details.locator('div').filter({has: page.locator('dt', {hasText: new RegExp(`^${label}$`)})}).locator('dd');
  await expect(fact('IAS')).toHaveText('250 kt');
  await expect(fact('Fuel flow')).toHaveText('1,400 lb/h');
  await expect(fact('FIR')).toHaveText('KZOA');
  await expect(fact('MORA')).toHaveText('—');
  await expect(page.getByRole('table', {name: 'Winds aloft at ENRUT'}).locator('tbody tr')).toHaveCount(2);
  await expect(page.getByRole('table', {name: 'Winds aloft at ENRUT'}).locator('tbody tr').first()).toContainText('FL300');

  const frame = page.locator('iframe[title="SimBrief OFP"]');
  const sandbox = await frame.getAttribute('sandbox');
  expect(sandbox).not.toBeNull();
  expect(sandbox).not.toContain('allow-scripts');
  await expect(page.frameLocator('iframe[title="SimBrief OFP"]').locator('body')).toContainText('TEST OFP');
  expect(await page.getByRole('link', {name: 'PDF'}).getAttribute('href')).toMatch(/KTSTKNOC_PDF_1\.pdf$/);
});

test('a new SimBrief load from the Brief view stays in the Brief view', async ({page}) => {
  const urls = await stubSimbrief(page);
  await openFixture(page, {xplane: true});
  await loadFromSimbrief(page, 'pilot one');
  const view = page.getByRole('group', {name: 'View'});
  await view.getByRole('button', {name: 'Brief'}).click();
  await expect(page.getByRole('heading', {name: 'Fuel', exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'SimBrief', exact: true}).click();
  await expect.poll(() => urls.length).toBe(2);
  await expect(page.getByRole('button', {name: 'SimBrief', exact: true})).toBeEnabled();
  await expect(view.getByRole('button', {name: 'Brief'})).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', {name: 'Fuel', exact: true})).toBeVisible();
});

test('a SimBrief answer that arrives after a .fms is loaded, or after Clear, is dropped', async ({page}) => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  const urls: string[] = [];
  await page.route('https://www.simbrief.com/**', async (route) => {
    urls.push(route.request().url());
    await held;
    await route.fulfill({status: 200, contentType: 'application/json', body: SIMBRIEF_JSON});
  });
  await openFixture(page, {xplane: true});
  await loadFromSimbrief(page, 'pilot one');
  await expect.poll(() => urls.length).toBe(1);
  await flightPlanInput(page).setInputFiles(PLAN_FMS);
  const summary = page.locator('.load-flightplan-summary');
  await expect(summary.locator('.load-flightplan-route')).toHaveText('KTST → KNOC');
  release();
  await expect(page.getByRole('button', {name: 'SimBrief', exact: true})).toBeEnabled();
  await expect(summary).not.toContainText('SimBrief');
  await expect(page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Brief'})).toHaveCount(0);

  // The same for Clear: the stale answer brings no plan back.
  let releaseAgain = () => {};
  const heldAgain = new Promise<void>((r) => (releaseAgain = r));
  await page.unroute('https://www.simbrief.com/**');
  await page.route('https://www.simbrief.com/**', async (route) => {
    urls.push(route.request().url());
    await heldAgain;
    await route.fulfill({status: 200, contentType: 'application/json', body: SIMBRIEF_JSON});
  });
  // The user still worked, so it is remembered: a press fetches straight away.
  await page.getByRole('button', {name: 'SimBrief', exact: true}).click();
  await expect.poll(() => urls.length).toBe(2);
  await page.getByRole('button', {name: 'Clear plan'}).click();
  await expect(summary).toHaveCount(0);
  releaseAgain();
  await expect(page.getByRole('button', {name: 'SimBrief', exact: true})).toBeEnabled();
  await expect(summary).toHaveCount(0);
});

test('the Brief view goes when the plan is cleared', async ({page}) => {
  await stubSimbrief(page);
  await openFixture(page, {xplane: true});
  await loadFromSimbrief(page, 'pilot one');
  const view = page.getByRole('group', {name: 'View'});
  await view.getByRole('button', {name: 'Brief'}).click();
  await expect(page.getByRole('heading', {name: 'Fuel', exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Clear plan'}).click();
  await expect(view.getByRole('button', {name: 'Map'})).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('img', {name: 'Map around KTST'})).toBeVisible();
  await expect(view.getByRole('button', {name: 'Brief'})).toHaveCount(0);
});

test('with no briefing there is no Brief button', async ({page}) => {
  await openFixture(page, {xplane: true});
  await flightPlanInput(page).setInputFiles(PLAN_FMS);
  await expect(page.locator('.load-flightplan-summary .load-flightplan-route')).toHaveText('KTST → KNOC');
  const view = page.getByRole('group', {name: 'View'});
  await expect(view.getByRole('button', {name: 'Map'})).toBeVisible();
  await expect(view.getByRole('button', {name: 'Brief'})).toHaveCount(0);
});

// ---- Two folders: Jeppesen for the charts, X-Plane for the map's nav data and every sim and flying feature ----

test('a Jeppesen-only folder shows no sim or flying controls', async ({page}) => {
  // A plan and a SimBrief user kept from an earlier visit: hidden, not lost.
  await page.addInitScript((plan) => {
    localStorage.setItem('koukuuzu.flightplan', plan);
  }, JSON.stringify({origin: 'KTST', dest: 'KNOC', points: [{ident: 'KTST', lat: 37.5, lon: -122.25}, {ident: 'KNOC', lat: 37.6, lon: -122}]}));
  await openFixture(page);
  await expect(page.getByRole('button', {name: 'Change folder'})).toBeVisible();
  await expect(page.getByText('Load flight plan')).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'SimBrief'})).toHaveCount(0);
  const panel = page.getByRole('navigation', {name: 'Charts for KTST'});
  await panel.getByRole('tab', {name: 'Info'}).click();
  await expect(panel.getByRole('region', {name: 'Airport details'})).toBeVisible();
  await expect(page.getByRole('checkbox', {name: 'METAR and TAF'})).toHaveCount(0);
  await expect(panel.locator('.tune, .tune-bar, .tune-altimeter, .tune-squawk')).toHaveCount(0);
  const view = page.getByRole('group', {name: 'View'});
  await view.getByRole('button', {name: 'Map'}).click();
  await expect(page.getByRole('img', {name: 'Map around KTST'})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Connect to X-Plane'})).toHaveCount(0);
  await expect(page.getByRole('checkbox', {name: 'Winds'})).toHaveCount(0);
  await expect(page.getByRole('checkbox', {name: 'Oceanic tracks'})).toHaveCount(0);
  await expect(view.getByRole('button', {name: 'Brief'})).toHaveCount(0);
  await expect(page.getByTestId('status-bar')).not.toContainText('X-Plane');
  expect(await page.evaluate(() => localStorage.getItem('koukuuzu.flightplan'))).toContain('KNOC');
});

test('Layers and Key offer Class A, ATC sectors, MSA, the control zone and the unsure-limit mark only with an X-Plane folder', async ({page}) => {
  const check = async (present: boolean) => {
    await page.getByRole('button', {name: 'Layers'}).click();
    const layers = page.getByRole('complementary', {name: 'Layers'});
    for (const name of ['Class A', 'ATC sectors', 'MSA']) await expect(layers.getByRole('radiogroup', {name, exact: true})).toHaveCount(present ? 1 : 0);
    await expect(layers.getByRole('radiogroup', {name: 'Airspace', exact: true})).toHaveCount(1);
    await page.getByRole('button', {name: 'Layers'}).click();
    await page.getByRole('button', {name: 'Key'}).click();
    const key = page.getByRole('complementary', {name: 'Map key'});
    await expect(key.getByText('Control zone (CTR)', {exact: true})).toHaveCount(present ? 1 : 0);
    await expect(key.getByText('Feet; may be a flight level here', {exact: true})).toHaveCount(present ? 1 : 0);
    await expect(key.getByText('Class B', {exact: true})).toHaveCount(1);
    await key.getByRole('button', {name: 'Close'}).click();
  };
  await openFixture(page);
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  await expect(page.getByRole('img', {name: 'Map around KTST'})).toBeVisible();
  await check(false);
  await addXplane(page);
  await check(true);
});

test('tune buttons need an X-Plane folder: a sim that answers changes nothing without one, and with one they appear once connected', async ({page}) => {
  await installXplaneStub(page);
  await openFixture(page);
  const panel = page.getByRole('navigation', {name: 'Charts for KTST'});
  await panel.getByRole('tab', {name: 'Info'}).click();
  const details = panel.getByRole('region', {name: 'Airport details'});
  await expect(details.getByRole('list', {name: 'Frequencies'}).getByRole('listitem')).toHaveText(['ATIS 127.65', 'Test Ground 121.8', 'Test Tower 118.3, 120.1']);
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  await expect(page.getByRole('button', {name: 'Connect to X-Plane'})).toHaveCount(0);
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Charts'}).click();
  await expect(panel.locator('.tune, .tune-bar, .tune-altimeter, .tune-squawk')).toHaveCount(0);
  await addXplane(page);
  await connectSim(page);
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Charts'}).click();
  await panel.getByRole('tab', {name: 'Info'}).click();
  await expect(details.getByRole('button', {name: 'Set COM1 standby 120.1'})).toBeVisible();
  expect(await panel.locator('.tune').count()).toBeGreaterThan(0);
});

test('X-Plane only: the map opens with no charts', async ({page}) => {
  await page.goto('/');
  await page.getByTestId('xplane-folder-input').setInputFiles(XPLANE);
  const view = page.getByRole('group', {name: 'View'});
  await expect(view.getByRole('button', {name: 'Map'})).toHaveAttribute('aria-pressed', 'true');
  await expect(view.getByRole('button', {name: 'Charts'})).toHaveCount(0);
  const status = page.getByTestId('status-bar');
  await expect(status).toContainText('X-Plane 2611');
  await expect(status).toContainText('X-Plane folder lacks: earth_awy.dat, earth_hold.dat, earth_msa.dat, earth_mora.dat');
  await expect(status).not.toContainText('No chart open');
  await page.getByRole('searchbox', {name: 'Airport'}).fill('KTST');
  await page.getByRole('button', {name: /KTST/}).click();
  const panel = page.getByRole('navigation', {name: 'Airport KTST'});
  await expect(panel.getByRole('tab')).toHaveCount(0);
  const details = panel.getByRole('region', {name: 'Airport details'});
  await expect(details).toContainText('Transition altitude 18,000 ft');
  await expect(details).toContainText('Transition level FL180');
  await expect(details).toContainText('Elevation 412 ft');
  await expect(page.getByRole('img', {name: 'Map around KTST'})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Connect to X-Plane'})).toBeVisible();
  await expect(page.getByText('Load flight plan')).toBeVisible();
  await expect(page.getByRole('navigation', {name: 'Pinned charts'})).toHaveCount(0);
});

test('X-Plane only: the panel shows the global airports\' names, runways, frequencies and cycle', async ({page}) => {
  await page.goto('/');
  await page.getByTestId('xplane-folder-input').setInputFiles(XPLANE);
  const status = page.getByTestId('status-bar');
  await expect(status).toContainText('X-Plane 2611');
  await page.getByRole('searchbox', {name: 'Airport'}).fill('Testville');
  await page.getByRole('button', {name: /KTST/}).click();
  const details = page.getByRole('navigation', {name: 'Airport KTST'}).getByRole('region', {name: 'Airport details'});
  await expect(page.getByRole('navigation', {name: 'Airport KTST'})).toContainText('Test Intl');
  await expect(details.getByRole('list', {name: 'Runways'})).toContainText(/asphalt$/);
  await expect(details.getByRole('list', {name: 'Frequencies'})).toContainText('Tower');
  await expect(details.getByRole('list', {name: 'ILS'})).toBeVisible();
  await expect(details).toContainText('Transition altitude');
  await expect(details).toContainText("X-Plane navigation data cycle 2611; airport names and frequencies from X-Plane's global airports");
  await expect(status).not.toContainText("Couldn't read");
  // An apt.dat airport with no earth_aptmeta.dat record is not offered.
  await page.getByRole('searchbox', {name: 'Airport'}).fill('Nowhereville');
  await expect(page.getByRole('button', {name: /KONL/})).toHaveCount(0);
  await expect(page.locator('.airport-results')).toHaveCount(0);
});

test('both folders: the panel keeps Jeppesen\'s cycle line', async ({page}) => {
  await openFixture(page, {xplane: true});
  const details = page.getByRole('navigation', {name: 'Charts for KTST'}).getByRole('region', {name: 'Airport details'});
  await page.getByRole('navigation', {name: 'Charts for KTST'}).getByRole('tab', {name: 'Info'}).click();
  await expect(details).toContainText('Navigation data cycle');
  await expect(details).not.toContainText('X-Plane navigation data cycle');
  await expect(page.getByTestId('status-bar')).not.toContainText("Couldn't read");
});

test('a ?plan= link waits for the X-Plane folder', async ({page}) => {
  const plan = Buffer.from(readFileSync(PLAN_FMS)).toString('base64url');
  await page.goto('/?plan=' + plan);
  await page.getByTestId('folder-input').setInputFiles(jeppesen);
  const status = page.getByTestId('status-bar');
  await expect(status).toContainText('Open your X-Plane folder to see this plan.');
  await addXplane(page);
  await expect(status).not.toContainText('Open your X-Plane folder to see this plan.');
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect(map).toBeVisible();
  await expect.poll(async () => (await flightLineBox(map)).n).toBeGreaterThan(0);
  await expect(page.locator('.load-flightplan-summary .load-flightplan-route')).toHaveText('KTST → KNOC');
});

test('removing the X-Plane folder hides the sim controls and keeps the plan stored', async ({page}) => {
  await openFixture(page, {xplane: true});
  await flightPlanInput(page).setInputFiles(PLAN_FMS);
  const map = page.getByRole('img', {name: 'Map around KTST'});
  await expect.poll(async () => (await flightLineBox(map)).n).toBeGreaterThan(0);
  await expect(page.getByRole('button', {name: 'Connect to X-Plane'})).toBeVisible();

  await page.getByRole('button', {name: 'Change folder'}).click();
  await page.getByRole('menuitem', {name: 'Remove X-Plane folder'}).click();
  await expect(page.getByRole('button', {name: 'Connect to X-Plane'})).toHaveCount(0);
  await expect(page.getByText('Load flight plan')).toHaveCount(0);
  await expect(page.getByRole('checkbox', {name: 'Winds'})).toHaveCount(0);
  await expect(page.getByTestId('status-bar')).not.toContainText('X-Plane 2611');
  await expect.poll(async () => (await flightLineBox(map)).n).toBe(0);
  expect(await page.evaluate(() => localStorage.getItem('koukuuzu.flightplan'))).toContain('KNOC');
  // The menu no longer offers to remove what is gone; the Jeppesen folder stays.
  await page.getByRole('button', {name: 'Change folder'}).click();
  await expect(page.getByRole('menuitem', {name: 'Remove X-Plane folder'})).toHaveCount(0);
  await expect(page.getByRole('menuitem', {name: 'Remove Jeppesen folder'})).toBeVisible();
  await page.keyboard.press('Escape');

  // Back again: the stored plan is drawn as before.
  await addXplane(page);
  await expect(page.locator('.load-flightplan-summary .load-flightplan-route')).toHaveText('KTST → KNOC');
  await expect.poll(async () => (await flightLineBox(map)).n).toBeGreaterThan(0);
});

test('a Jeppesen folder added later brings its approach charts; removing it takes them away again, while the X-Plane procedures stay', async ({page}) => {
  await page.goto('/');
  await page.getByTestId('xplane-folder-input').setInputFiles(XPLANE);
  await expect(page.getByTestId('status-bar')).toContainText('X-Plane 2611');
  await flightPlanInput(page).setInputFiles({name: 'toktst.fms', mimeType: 'text/plain', buffer: Buffer.from(PLAN_TO_KTST)});
  await page.getByRole('searchbox', {name: 'Airport'}).fill('KTST');
  await page.getByRole('button', {name: /KTST.*\(no charts\)/}).click();
  const approaches = page.locator('.load-flightplan-approaches');
  await expect(approaches).toContainText('No approach charts for KTST');
  // KTST's CIFP file is in the X-Plane folder: its procedures are offered, and stay the ones offered when the charts arrive.
  const procedures = page.getByRole('combobox', {name: 'Procedure'}).getByRole('option');
  const cifp = ['None', 'ZAXA1', 'ZAXS1', 'RNAV 28', 'ILS 28'];
  await expect(procedures).toHaveText(cifp);

  await page.getByTestId('folder-input').setInputFiles(jeppesen);
  await expect(approaches.locator('summary')).toHaveText('KTST approaches 2');
  await expect(procedures).toHaveText(cifp);

  await page.getByRole('button', {name: 'Change folder'}).click();
  await page.getByRole('menuitem', {name: 'Remove Jeppesen folder'}).click();
  await expect(approaches).toContainText('No approach charts for KTST');
  await expect(procedures).toHaveText(cifp);
});

async function openMap(page: Page): Promise<void> {
  await openFixture(page, {xplane: true});
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  await expect(page.getByRole('img', {name: 'Map around KTST'})).toBeVisible();
}

test("the picker offers the airport's X-Plane approaches, and an approach's transitions in a second select that resets on a new choice", async ({page}) => {
  await openMap(page);
  const picker = page.getByRole('combobox', {name: 'Procedure'});
  await expect(picker.locator('optgroup')).toHaveCount(3);
  await expect(picker.locator('optgroup[label="Approaches"] option')).toHaveText(['RNAV 28', 'ILS 28']);
  const transition = page.getByRole('combobox', {name: 'Transition'});
  await expect(transition).toHaveCount(0);
  await picker.selectOption('APPROACH R28');
  await expect(transition.getByRole('option')).toHaveText(['All', 'ZAXAA', 'ZAXRB']);
  await transition.selectOption('ZAXRB');
  await expect(transition).toHaveValue('ZAXRB');
  // An approach without transitions has no second select; coming back to one starts at all of them.
  await picker.selectOption('APPROACH I28');
  await expect(transition).toHaveCount(0);
  await picker.selectOption('APPROACH R28');
  await expect(transition).toHaveValue('');
});

test('the map toolbar keeps its height at 1280 px with an approach and a transition chosen', async ({page}) => {
  await page.setViewportSize({width: 1280, height: 800});
  await openMap(page);
  const bar = page.locator('.view-bar');
  const height = async () => (await bar.boundingBox())!.height;
  await expect(page.getByRole('combobox', {name: 'Procedure'})).toBeVisible();
  const bare = await height();
  // The bar is one row (about 31 px; two rows are about 68) to start with, or the check below would prove nothing.
  expect(bare).toBeLessThan(40);
  await page.getByRole('combobox', {name: 'Procedure'}).selectOption('APPROACH R28');
  await page.getByRole('combobox', {name: 'Transition'}).selectOption('ZAXRB');
  // Choosing never adds a row. A slow machine can be measured mid-layout: wait for it, then check it holds.
  await expect.poll(height).toBeLessThanOrEqual(bare);
  await page.waitForTimeout(300);
  expect(await height()).toBeLessThanOrEqual(bare);
});

const planWith = (approach: string) => ['I', '1100 Version', 'CYCLE 2611', 'ADEP KNOC', 'ADES KTST', ...approach.split('|').filter(Boolean), 'NUMENR 2', '1 KNOC ADEP 50 37.600000 -122.000000', '1 KTST ADES 412 37.500000 -122.250000', ''].join('\n');

test("the flight plan's approach is drawn in the flight line's colour, and named in the strip when X-Plane's data lacks it", async ({page}) => {
  await openFixture(page, {xplane: true});
  const strip = page.locator('.load-flightplan-summary');
  const map = page.getByRole('img', {name: 'Map around KTST'});
  // The route alone first, with an approach X-Plane lacks: that count is the baseline the real approach adds to.
  await flightPlanInput(page).setInputFiles({name: 'x99.fms', mimeType: 'text/plain', buffer: Buffer.from(planWith('APP X99'))});
  await page.locator('.load-flightplan-route').getByRole('button', {name: 'KTST'}).click();
  await expect(map).toBeVisible();
  await expect(strip.locator('.load-flightplan-approach-note')).toHaveText("Approach X99 isn't in your X-Plane data for KTST");
  await expect.poll(async () => (await flightLineBox(map)).n).toBeGreaterThan(50);
  const routeOnly = (await flightLineBox(map)).n;
  // The same route with I28: more violet than the route alone, and the same on a second read.
  await flightPlanInput(page).setInputFiles({name: 'app.fms', mimeType: 'text/plain', buffer: Buffer.from(planWith('APP I28'))});
  await page.locator('.load-flightplan-route').getByRole('button', {name: 'KTST'}).click();
  await expect(strip).toContainText('APP I28');
  await expect(strip.locator('.load-flightplan-approach-note')).toHaveCount(0);
  await expect.poll(async () => (await flightLineBox(map)).n).toBeGreaterThan(routeOnly);
  const first = (await flightLineBox(map)).n;
  await page.waitForTimeout(300);
  expect((await flightLineBox(map)).n).toBe(first);
  // A transition the approach lacks is named too.
  await flightPlanInput(page).setInputFiles({name: 'trans.fms', mimeType: 'text/plain', buffer: Buffer.from(planWith('APP R28|APPTRANS NOPE1'))});
  await expect(strip.locator('.load-flightplan-approach-note')).toHaveText("Transition NOPE1 isn't in your X-Plane data for KTST");
});

test('each remembered folder reopens on its own', async ({page}) => {
  // Real folder handles, from the page's private file system, kept where the app keeps the folders it was
  // given. The X-Plane one answers its permission check as not granted, as a lapsed permission does.
  await page.addInitScript(() => {
    type Query = (this: FileSystemHandle, descriptor: {mode: 'read'}) => Promise<PermissionState>;
    const proto = FileSystemHandle.prototype as unknown as {queryPermission: Query};
    const query = proto.queryPermission;
    proto.queryPermission = function (descriptor) {
      return this.name === 'xplane-remembered' ? Promise.resolve('prompt') : query.call(this, descriptor);
    };
  });
  await page.goto('/');
  const files = buildFixtureFiles().map(({path, bytes}) => ({path: path.replace(/^Jeppesen\//, ''), data: Buffer.from(bytes).toString('base64')}));
  await page.evaluate(async (files) => {
    const root = await navigator.storage.getDirectory();
    const write = async (dir: FileSystemDirectoryHandle, path: string, bytes: Uint8Array<ArrayBuffer>) => {
      const parts = path.split('/');
      const name = parts.pop()!;
      for (const part of parts) dir = await dir.getDirectoryHandle(part, {create: true});
      const writable = await (await dir.getFileHandle(name, {create: true})).createWritable();
      await writable.write(bytes);
      await writable.close();
    };
    const jeppesen = await root.getDirectoryHandle('jeppesen-remembered', {create: true});
    for (const f of files) await write(jeppesen, f.path, Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0)));
    const xplane = await root.getDirectoryHandle('xplane-remembered', {create: true});
    await write(xplane, 'earth_nav.dat', new TextEncoder().encode('I\n1150 Version\n\n99\n'));
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('koukuuzu', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('handles');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('handles', 'readwrite');
      tx.objectStore('handles').put(jeppesen, 'jeppesen');
      tx.objectStore('handles').put(xplane, 'xplane');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, files);
  await page.reload();
  // The Jeppesen folder opens without a click; the X-Plane one waits for one.
  await expect(page.getByRole('searchbox', {name: 'Airport'})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Choose Jeppesen folder…'})).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Reopen X-Plane folder'})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Reopen Jeppesen folder'})).toHaveCount(0);
  await expect(page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Charts'})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Connect to X-Plane'})).toHaveCount(0);
});

test('a folder without X-Plane navigation data is refused, naming the file it looked for', async ({page}) => {
  await page.goto('/');
  await page.getByTestId('xplane-folder-input').setInputFiles(jeppesen);
  await expect(page.getByRole('alert')).toContainText('The picked folder has no earth_nav.dat');
  await expect(page.getByRole('button', {name: 'Choose X-Plane folder…'})).toBeVisible();
});

/** Asks the map to write where it drew each procedure fix (data-procedure-fixes on the canvas), which it does only for tests. */
const procedureFixHook = (page: Page) => page.addInitScript(() => void ((window as unknown as {__koukuuzuTest?: boolean}).__koukuuzuTest = true));

test('tapping the final approach fix of the drawn approach opens its card; Escape and a tap elsewhere close it', async ({page}) => {
  await procedureFixHook(page);
  await openMap(page);
  await page.getByRole('combobox', {name: 'Procedure'}).selectOption('APPROACH I28');
  const canvas = page.getByTestId('map-canvas');
  const fixAt = async (ident: string) => {
    await expect.poll(() => canvas.getAttribute('data-procedure-fixes')).toContain(ident);
    const all = JSON.parse((await canvas.getAttribute('data-procedure-fixes'))!) as {ident: string; x: number; y: number}[];
    return all.find((f) => f.ident === ident)!;
  };
  const card = page.getByTestId('fix-card');
  // The map may still be settling after the choice: aim again until a tap lands on the fix.
  let faf = await fixAt('ZAXFA');
  await expect(async () => {
    faf = await fixAt('ZAXFA');
    await canvas.click({position: {x: faf.x + 3, y: faf.y + 3}});
    await expect(card).toBeVisible({timeout: 1000});
  }).toPass();
  await expect(card).toContainText('ZAXFA, final approach fix');
  await expect(card).toContainText('glide path 3.00°');
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  // Open again, then a tap elsewhere on the map closes it.
  await canvas.click({position: {x: faf.x, y: faf.y}});
  await expect(card).toBeVisible();
  const box = (await canvas.boundingBox())!;
  await canvas.click({position: {x: box.width - 5, y: box.height - 5}});
  await expect(card).toHaveCount(0);
});

test('while following, a fix card stays with its fix as each sample recentres the map', async ({page}) => {
  await procedureFixHook(page);
  await installXplaneStub(page);
  await openFixture(page, {xplane: true});
  await connectSim(page);
  await emit(page, {lat: 37.5, lon: -122.25, heading: 45});
  await page.getByRole('combobox', {name: 'Procedure'}).selectOption('APPROACH I28');
  const canvas = page.getByTestId('map-canvas');
  // Following centres the ownship at a close zoom; zoom out until the FAF is on the map.
  for (let i = 0; i < 5; i++) await page.getByRole('button', {name: 'Zoom out'}).click();
  const fafAt = async () => {
    await expect.poll(() => canvas.getAttribute('data-procedure-fixes')).toContain('ZAXFA');
    const all = JSON.parse((await canvas.getAttribute('data-procedure-fixes'))!) as {ident: string; x: number; y: number}[];
    return all.find((f) => f.ident === 'ZAXFA')!;
  };
  const card = page.getByTestId('fix-card');
  // The zoom eases in: aim again, where the fix is drawn now, until a tap lands on it.
  await expect(async () => {
    const faf = await fafAt();
    await canvas.click({position: {x: faf.x, y: faf.y}});
    await expect(card).toContainText('final approach fix', {timeout: 1000});
  }).toPass();
  for (const [lat, lon] of [
    [37.501, -122.249],
    [37.502, -122.248],
    [37.503, -122.247],
  ] as const) await emit(page, {lat, lon, heading: 45});
  await expect(card).toBeVisible();
  // It moved with the fix: the card sits beside the fix's new position.
  const moved = await fafAt();
  const box = (await card.boundingBox())!;
  const canvasBox = (await canvas.boundingBox())!;
  expect(Math.abs(box.x - (canvasBox.x + moved.x))).toBeLessThan(260);
  expect(Math.abs(box.y - (canvasBox.y + moved.y))).toBeLessThan(140);
});

/** Loads a plan that names the I28 approach and opens its destination on the map, where the approach is drawn. */
async function openPlanApproach(page: Page): Promise<void> {
  await openFixture(page, {xplane: true});
  await flightPlanInput(page).setInputFiles({name: 'app.fms', mimeType: 'text/plain', buffer: Buffer.from(planWith('APP I28'))});
  await page.locator('.load-flightplan-route').getByRole('button', {name: 'KTST'}).click();
  await expect(page.getByRole('img', {name: 'Map around KTST'})).toBeVisible();
}

test("the approach profile strip shows under the map with the plan's approach and closes with its control, which the browser remembers", async ({page}) => {
  await openPlanApproach(page);
  const strip = page.getByRole('region', {name: 'Approach profile'});
  await expect(strip).toBeVisible();
  const toggle = strip.getByRole('button', {name: 'Profile'});
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  // Its fixes with their distances: the FAF is on the plot, with the glide path labelled by its angle.
  await expect(strip.getByTestId('profile-fix-ZAXFA')).toBeVisible();
  await expect(strip.getByTestId('profile-glide')).toContainText('3.00°');
  // It sits under the map, not over it.
  const mapBox = (await page.getByTestId('map-canvas').boundingBox())!;
  expect((await strip.boundingBox())!.y).toBeGreaterThanOrEqual(mapBox.y + mapBox.height - 1);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(strip.getByTestId('profile-fix-ZAXFA')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('koukuuzu.profile'))).toBe('closed');
  await toggle.click();
  await expect(strip.getByTestId('profile-fix-ZAXFA')).toBeVisible();
  // No approach drawn, no strip; and none in Charts mode.
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Charts'}).click();
  await expect(page.getByRole('region', {name: 'Approach profile'})).toHaveCount(0);
});

test('a picked approach has a profile strip; a SID has none', async ({page}) => {
  await openMap(page);
  const strip = page.getByRole('region', {name: 'Approach profile'});
  await expect(strip).toHaveCount(0);
  await page.getByRole('combobox', {name: 'Procedure'}).selectOption('APPROACH I28');
  await expect(strip.getByTestId('profile-fix-ZAXFA')).toBeVisible();
  // Where the fixes were drawn is written for tests only: none asked here.
  await expect(page.getByTestId('map-canvas')).not.toHaveAttribute('data-procedure-fixes');
  await page.getByRole('combobox', {name: 'Procedure'}).selectOption('');
  await expect(strip).toHaveCount(0);
});

test('hovering a fix in the profile strip highlights it, and hovering it on the map highlights it in the strip', async ({page}) => {
  await procedureFixHook(page);
  await openPlanApproach(page);
  const strip = page.getByRole('region', {name: 'Approach profile'});
  const faf = strip.getByTestId('profile-fix-ZAXFA');
  await expect(faf).toBeVisible();
  await expect(faf).not.toHaveAttribute('data-hot', 'true');
  await faf.hover();
  await expect(faf).toHaveAttribute('data-hot', 'true');
  await page.getByTestId('map-canvas').hover({position: {x: 3, y: 3}});
  await expect(faf).not.toHaveAttribute('data-hot', 'true');
  // The other way: over the FAF on the map.
  const canvas = page.getByTestId('map-canvas');
  await expect(async () => {
    const all = JSON.parse((await canvas.getAttribute('data-procedure-fixes'))!) as {ident: string; x: number; y: number}[];
    const at = all.find((f) => f.ident === 'ZAXFA')!;
    await canvas.hover({position: {x: at.x, y: at.y}});
    await expect(faf).toHaveAttribute('data-hot', 'true', {timeout: 1000});
  }).toPass();
});

test('with the sim connected near the approach, the aircraft is marked on the profile with its altitude; far from it, it is left off', async ({page}) => {
  await installXplaneStub(page);
  await openPlanApproach(page);
  await connectSim(page);
  const strip = page.getByRole('region', {name: 'Approach profile'});
  await expect(strip.getByTestId('profile-ownship')).toHaveCount(0);
  // On the final, at the FAF's position and 2,000 ft.
  await emit(page, {lat: 37.5, lon: -122.12, heading: 90, altitudeFt: 2000});
  const mark = strip.getByTestId('profile-ownship');
  await expect(mark).toBeVisible();
  await expect(mark).toContainText('2,000 ft');
  // Well away from it: no mark.
  await emit(page, {lat: 39.5, lon: -118, heading: 90, altitudeFt: 9000});
  await expect(mark).toHaveCount(0);
});

test('family bar: on the start screen as a plain strip, then compact in the header with Kōkūzu as the location sign', async ({page}) => {
  await page.goto('/');
  const start = page.locator('kk-family-bar');
  await expect(start).toHaveAttribute('current', 'koukuuzu');
  await expect(start).toHaveAttribute('mode', 'public');
  await expect(start).not.toHaveAttribute('compact');
  await expect(start).not.toHaveAttribute('unavailable');
  await openFixture(page);
  const bar = page.locator('.app-header kk-family-bar[compact]');
  await expect(bar).toHaveCount(1);
  await expect(bar.locator('[aria-current="page"]')).toContainText('Kōkūzu');
});

test('family bar: at phone width the location sign opens the menu over the map, not clipped', async ({page}) => {
  await page.setViewportSize({width: 375, height: 800});
  await openFixture(page);
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  const bar = page.locator('.app-header kk-family-bar');
  await bar.locator('[aria-current="page"]').click();
  const kouro = bar.getByRole('link', {name: /Kōro/});
  await expect(kouro).toBeVisible();
  const box = (await kouro.boundingBox())!;
  const onTop = await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest('kk-family-bar') !== null, [box.x + box.width / 2, box.y + box.height / 2]);
  expect(onTop).toBe(true);
});

test('family look: a focused pen swatch keeps the family ring\'s dark inner edge, and in dark theme the selected chart row stands apart from the sidebar', async ({page}) => {
  await openFixture(page);
  await page.getByRole('button', {name: /10-9 AIRPORT/}).click();
  await page.getByRole('button', {name: 'Draw', exact: true}).click();
  const red = page.getByRole('button', {name: 'Red', exact: true});
  await red.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(red).toBeFocused();
  expect(await red.evaluate((el) => getComputedStyle(el).boxShadow)).toContain('rgb(0, 0, 0)');

  await page.getByRole('button', {name: 'Dark', exact: true}).click();
  const lum = (rgb: string): number => {
    const [r, g, b] = rgb.match(/\d+/g)!.slice(0, 3).map((v) => Number(v) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const row = await page.locator('.chart-list .selected').first().evaluate((el) => getComputedStyle(el).backgroundColor);
  const side = await page.locator('.app-sidebar').evaluate((el) => getComputedStyle(el).backgroundColor);
  const [hi, lo] = [lum(row), lum(side)].sort((a, b) => b - a);
  expect((hi! + 0.05) / (lo! + 0.05)).toBeGreaterThanOrEqual(1.15);
});

test('theme: a stored Light choice on a dark system is set before the app\'s script runs, and blocked storage falls back to the system', async ({page}) => {
  await page.emulateMedia({colorScheme: 'dark'});
  await page.addInitScript(() => {
    localStorage.setItem('koukuuzu.theme', 'light');
    document.addEventListener('DOMContentLoaded', () => ((window as unknown as {themeAtLoad: string | undefined}).themeAtLoad = document.documentElement.dataset['theme']), {once: true});
  });
  await page.goto('/');
  expect(await page.evaluate(() => (window as unknown as {themeAtLoad: string | undefined}).themeAtLoad)).toBe('light');
});

test('theme: with storage blocked the page still loads and follows the system', async ({page}) => {
  await page.emulateMedia({colorScheme: 'dark'});
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {get: () => { throw new DOMException('blocked', 'SecurityError'); }});
    document.addEventListener('DOMContentLoaded', () => ((window as unknown as {themeAtLoad: string | undefined}).themeAtLoad = document.documentElement.dataset['theme']), {once: true});
  });
  await page.goto('/');
  expect(await page.evaluate(() => (window as unknown as {themeAtLoad: string | undefined}).themeAtLoad)).toBe('dark');
  await expect(page.getByRole('button', {name: /^Choose .* folder…$/}).first()).toBeVisible();
});

test('family kit: bold controls, compact in the header and full size on the start screen; figures in B612 Mono; 15 px body', async ({page}) => {
  await page.goto('/');
  const choose = page.getByRole('button', {name: 'Choose Jeppesen folder…'});
  expect(await choose.evaluate((el) => getComputedStyle(el).minHeight)).toBe('40px');
  expect(await page.evaluate(() => getComputedStyle(document.body).fontSize)).toBe('15px');
  await openFixture(page);
  const change = page.getByRole('button', {name: 'Change folder'});
  const style = await change.evaluate((el) => {
    const s = getComputedStyle(el);
    return {weight: s.fontWeight, minHeight: s.minHeight};
  });
  expect(style).toEqual({weight: '700', minHeight: '32px'});
  expect(await page.locator('.index-no').first().evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/^"KK B612 Mono"/);
  // A chart row is a list entry, not a control: only its index number is bold.
  expect(await page.getByRole('button', {name: /10-9B TRUNCATED/}).evaluate((el) => getComputedStyle(el).fontWeight)).toBe('400');
});

test('phone header: two rows with short labels and a theme button that cycles; the desktop keeps the three-way switch', async ({page}) => {
  await page.setViewportSize({width: 375, height: 800});
  await openFixture(page, {xplane: true});
  const header = page.locator('.app-header');
  expect((await header.boundingBox())!.height).toBeLessThan(104);
  await expect(header.getByText('Flight plan', {exact: true})).toBeVisible();
  for (const name of ['SimBrief', 'Theme: Auto', 'Folder']) await expect(header.getByRole('button', {name, exact: true})).toBeVisible();
  await expect(header.getByRole('searchbox', {name: 'Airport'})).toBeVisible();
  // The search shares the first row with the family bar alone and takes the rest of it.
  const search = (await header.getByRole('searchbox', {name: 'Airport'}).boundingBox())!;
  const plan = (await header.getByText('Flight plan', {exact: true}).boundingBox())!;
  expect(plan.y).toBeGreaterThan(search.y + search.height - 1);
  expect(search.width).toBeGreaterThan(160);
  await expect(header.getByRole('group', {name: 'Theme'})).toBeHidden();
  const cycle = async (from: string, to: string, theme: string) => {
    await header.getByRole('button', {name: `Theme: ${from}`, exact: true}).click();
    await expect(header.getByRole('button', {name: `Theme: ${to}`, exact: true})).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  };
  await cycle('Auto', 'Light', 'light');
  await cycle('Light', 'Dark', 'dark');
  await cycle('Dark', 'Auto', 'light');

  await page.setViewportSize({width: 1280, height: 800});
  await expect(header.getByRole('group', {name: 'Theme'})).toBeVisible();
  await expect(header.getByRole('button', {name: /^Theme: /})).toBeHidden();
  await expect(header.getByText('Load flight plan', {exact: true})).toBeVisible();
  await expect(header.getByRole('button', {name: 'Change folder', exact: true})).toBeVisible();
});

test('family kit: the chart list keeps its width from before the restyle, so the chart and map keep their room', async ({page}) => {
  await page.setViewportSize({width: 1280, height: 800});
  await openFixture(page);
  const width = (await page.locator('.app-sidebar').boundingBox())!.width;
  expect(width).toBeGreaterThanOrEqual(250);
  expect(width).toBeLessThanOrEqual(258);
});

test('family kit review: a phone with a plan loaded keeps the controls on one row and never scrolls sideways; the map corner and menus stay compact and unbolded', async ({page}) => {
  // The app waits for Kakunōko's answer before drawing a screen, so the bar's placeholder is never seen and nothing shifts.
  await page.addInitScript(() => {
    (window as unknown as {pendingSeen: number}).pendingSeen = 0;
    new MutationObserver(() => {
      if (document.querySelector('.family-bar-pending')) (window as unknown as {pendingSeen: number}).pendingSeen++;
    }).observe(document, {subtree: true, childList: true});
  });
  await page.route('**/kuukou/api/server', async (route) => {
    await new Promise((r) => setTimeout(r, 400));
    await route.fulfill({status: 404, body: ''});
  });
  await page.setViewportSize({width: 1280, height: 800});
  await openFixture(page, {xplane: true});
  expect(await page.evaluate(() => (window as unknown as {pendingSeen: number}).pendingSeen)).toBe(0);
  await page.getByRole('button', {name: /KTST 10-9|10-9 AIRPORT/}).first().waitFor();

  // Search results are rows, not controls.
  await page.getByRole('searchbox', {name: 'Airport'}).fill('KXPL');
  const result = page.getByRole('button', {name: /KXPL/});
  expect(await result.evaluate((el) => getComputedStyle(el).fontWeight)).toBe('400');
  await page.getByRole('searchbox', {name: 'Airport'}).fill('');

  // The map's corner switches are compact controls with body-weight labels.
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  expect(await page.locator('.map-switch label').first().evaluate((el) => getComputedStyle(el).fontWeight)).toBe('400');

  await page.setViewportSize({width: 375, height: 800});
  await flightPlanInput(page).setInputFiles(PLAN_FMS);
  await expect(page.locator('.load-flightplan-summary')).toBeVisible();
  const header = page.locator('.app-header');
  const ys = await Promise.all([header.locator('.load-flightplan-button'), header.getByRole('button', {name: 'SimBrief', exact: true}), header.getByRole('button', {name: /^Theme: /}), header.getByRole('button', {name: 'Folder', exact: true})].map(async (l) => (await l.boundingBox())!.y));
  // One row: the label and the buttons sit within a few pixels of each other.
  expect(Math.max(...ys) - Math.min(...ys), ys.join(',')).toBeLessThanOrEqual(6);
  const strip = (await page.locator('.load-flightplan-summary').boundingBox())!;
  expect(strip.y).toBeGreaterThan(Math.max(...ys) + 20);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('enroute charts: a Chart choice first in Layers, remembered, with Auto following the aircraft', async ({page}) => {
  await installXplaneStub(page);
  await openFixture(page, {xplane: true});
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  await page.getByRole('button', {name: 'Layers'}).click();
  const chart = page.getByRole('combobox', {name: 'Chart'});
  await expect(chart.locator('option')).toHaveText(['Auto', 'IFR high', 'IFR low', 'VFR']);
  await chart.selectOption('ifr-high');
  // Opening the page again (the folders picked again, as uploads don't come back on their own): the chart is remembered.
  await openFixture(page, {xplane: true});
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  await page.getByRole('button', {name: 'Layers'}).click();
  await expect(page.getByRole('combobox', {name: 'Chart'})).toHaveValue('ifr-high');
  // With the X-Plane folder, no note about high and low airways.
  await expect(page.getByText('High and low airways need the X-Plane folder.')).toHaveCount(0);

  await page.getByRole('combobox', {name: 'Chart'}).selectOption('auto');
  await connectSim(page);
  await emit(page, {lat: 37.5, lon: -122.25, altitudeFt: 20000});
  await expect(page.getByRole('combobox', {name: 'Chart'}).locator('option[value="auto"]')).toHaveText('Auto: IFR high');
  await emit(page, {lat: 37.5, lon: -122.25, altitudeFt: 3000});
  await expect(page.getByRole('combobox', {name: 'Chart'}).locator('option[value="auto"]')).toHaveText('Auto: VFR');
});

test('enroute charts: with the Jeppesen folder alone, an IFR chart says high and low airways need the X-Plane folder', async ({page}) => {
  await openFixture(page);
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  await page.getByRole('button', {name: 'Layers'}).click();
  await page.getByRole('combobox', {name: 'Chart'}).selectOption('ifr-low');
  await expect(page.getByText('High and low airways need the X-Plane folder.')).toBeVisible();
  await page.getByRole('combobox', {name: 'Chart'}).selectOption('vfr');
  await expect(page.getByText('High and low airways need the X-Plane folder.')).toHaveCount(0);
});

test('enroute charts: the map names the chart in effect, and Layers says which rows it hides', async ({page}) => {
  await installXplaneStub(page);
  await openFixture(page, {xplane: true});
  await page.getByRole('group', {name: 'View'}).getByRole('button', {name: 'Map'}).click();
  // Auto with no sim: today's map, and nothing to name.
  await expect(page.locator('.enroute-badge')).toHaveCount(0);
  await connectSim(page);
  await emit(page, {lat: 37.5, lon: -122.25, altitudeFt: 3000});
  await expect(page.locator('.enroute-badge')).toHaveText('VFR chart (Auto)');
  await page.getByRole('button', {name: 'Layers'}).click();
  const airways = page.locator('.layer-row', {has: page.getByText('Airways', {exact: true})});
  await expect(airways.locator('.layer-hint')).toHaveText('hidden by the VFR chart');
  // A row the viewer forced On is not hidden, so it carries no such hint.
  await airways.getByRole('radio', {name: 'On'}).check();
  await expect(airways.locator('.layer-hint')).toHaveCount(0);
  await page.getByRole('combobox', {name: 'Chart'}).selectOption('ifr-high');
  await expect(page.locator('.enroute-badge')).toHaveText('IFR high chart');
});

const HAZARD_SQUARE = {type: 'Polygon', coordinates: [[[-122.45, 37.35], [-122.45, 37.65], [-122.05, 37.65], [-122.05, 37.35], [-122.45, 37.35]]]};
function hazardAnswers(): Record<string, unknown> {
  const now = Date.now();
  return {
    sigmet: {type: 'FeatureCollection', features: [{type: 'Feature', geometry: HAZARD_SQUARE, properties: {airSigmetType: 'SIGMET', hazard: 'TURB', altitudeLow1: 35000, altitudeHi2: 45000, validTimeFrom: new Date(now - 3600_000).toISOString(), validTimeTo: new Date(now + 3600_000).toISOString(), rawAirSigmet: 'TEST SIGMET TURB TEXT'}}]},
    isigmet: {type: 'FeatureCollection', features: []},
    gairmet: {type: 'FeatureCollection', features: []},
  };
}

test('weather hazards: off by default with nothing asked for; on, a SIGMET is drawn and a tap shows its text; remembered', async ({page}) => {
  const asked: string[] = [];
  const answers = hazardAnswers();
  await page.route((url) => url.pathname.endsWith('/wx/hazards'), async (route) => {
    const kind = new URL(route.request().url()).searchParams.get('kind') ?? '';
    asked.push(kind);
    await route.fulfill({json: answers[kind] ?? {}});
  });
  await openFixtureMap(page, {xplane: true});
  const toggle = page.getByLabel('Weather hazards', {exact: true});
  await expect(toggle).not.toBeChecked();
  await page.waitForTimeout(300);
  expect(asked).toEqual([]);
  await toggle.check();
  await expect.poll(() => asked.sort().join(',')).toBe('gairmet,isigmet,sigmet');
  await expect(page.locator('.hazards-label')).toHaveText('1 hazard area in force');
  // A tap inside the area opens its card with the SIGMET's text.
  const box = (await page.getByTestId('map-canvas').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2 + 30, box.y + box.height / 2 + 10);
  const card = page.getByRole('dialog', {name: /SIGMET TURB FL350–FL450/});
  await expect(card).toContainText('TEST SIGMET TURB TEXT');
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await openFixtureMap(page, {xplane: true});
  await expect(page.getByLabel('Weather hazards', {exact: true})).toBeChecked();
});

test('weather hazards: a relay that answers nothing useful says so', async ({page}) => {
  await page.route((url) => url.pathname.endsWith('/wx/hazards'), (route) => route.fulfill({status: 404, body: 'Not found'}));
  await openFixtureMap(page, {xplane: true});
  await page.getByLabel('Weather hazards', {exact: true}).check();
  await expect(page.locator('.hazards-label')).toHaveText('Hazards unavailable');
});

// A 256 px tile of solid radar green (#00c800), made in the test: what the stubbed radar source answers.
async function radarPng(page: Page): Promise<Buffer> {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const x = c.getContext('2d')!;
    x.fillStyle = '#00c800';
    x.fillRect(0, 0, 256, 256);
    return c.toDataURL('image/png').split(',')[1]!;
  });
  return Buffer.from(b64, 'base64');
}

test('US radar: off by default with nothing asked for; on, tiles come and draw under the symbols, with the credit; remembered', async ({page}) => {
  const asked: string[] = [];
  let png: Buffer | undefined;
  await page.route('**/mesonet.agron.iastate.edu/**', async (route) => {
    asked.push(route.request().url());
    await route.fulfill({body: png ?? Buffer.alloc(0), contentType: 'image/png', headers: {'access-control-allow-origin': '*'}});
  });
  await openFixtureMap(page, {xplane: true});
  png = await radarPng(page);
  const toggle = page.getByLabel('Radar (US)', {exact: true});
  await expect(toggle).not.toBeChecked();
  await page.waitForTimeout(300);
  expect(asked).toEqual([]);
  await toggle.check();
  await expect.poll(() => asked.length).toBeGreaterThan(0);
  expect(asked[0]).toMatch(/nexrad-n0q-900913\/\d+\/\d+\/\d+\.png\?b=\d+$/);
  await expect(page.getByText('Radar: NOAA via Iowa Environmental Mesonet')).toBeVisible();
  // Radar green, at 60% over the ground, shows on the canvas.
  const greenish = () => page.getByTestId('map-canvas').evaluate((el) => {
    const c = el as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 1]! > d[i]! + 60 && d[i + 1]! > d[i + 2]! + 60) n++;
    return n;
  });
  await expect.poll(greenish).toBeGreaterThan(1000);
  await openFixtureMap(page, {xplane: true});
  await expect(page.getByLabel('Radar (US)', {exact: true})).toBeChecked();
});

// A 256 px tile of opaque white, made in the test: in GIBS's palette and in Meteosat's greyscale alike the coldest tops,
// which the clouds scale draws magenta.
async function whitePng(page: Page): Promise<Buffer> {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const x = c.getContext('2d')!;
    x.fillStyle = '#ffffff';
    x.fillRect(0, 0, 256, 256);
    return c.toDataURL('image/png').split(',')[1]!;
  });
  return Buffer.from(b64, 'base64');
}

test('satellite clouds: off by default with nothing asked for; on, tiles are asked of NASA and EUMETSAT at explicit times, with both times and the credit; remembered', async ({page}) => {
  // Just past the hour: the newest Meteosat image at least 70 minutes old (an hour and a 10-minute margin) is 03:00, never
  // 04:00 or 05:00. GIBS's newest image is said to be 04:27:13.
  const now = Date.parse('2026-11-21T05:00:30Z');
  await page.clock.install({time: now});
  const gibsTime = '2026-11-21T04:27:13Z';
  const asked: string[] = [];
  page.on('request', (req) => {
    const host = new URL(req.url()).hostname;
    if (host === 'gibs.earthdata.nasa.gov' || host === 'view.eumetsat.int') asked.push(`${req.method()} ${req.url()}`);
  });
  let png: Buffer | undefined;
  const cors = {'access-control-allow-origin': '*'};
  // Any other address on these hosts is refused (and fails the stray check below). Routes added later win, so this comes first.
  await page.route((url) => url.hostname === 'gibs.earthdata.nasa.gov' || url.hostname === 'view.eumetsat.int', (route) => route.abort());
  await page.route((url) => url.hostname === 'gibs.earthdata.nasa.gov' && url.pathname.startsWith('/wmts/epsg3857/best/') && url.pathname.endsWith('.png'), (route) =>
    route.request().method() === 'HEAD'
      ? route.fulfill({status: 200, contentType: 'image/png', headers: {...cors, 'access-control-expose-headers': 'layer-time-actual', 'layer-time-actual': gibsTime}})
      : route.fulfill({status: 200, contentType: 'image/png', headers: cors, body: png ?? Buffer.alloc(0)}),
  );
  await page.route((url) => url.hostname === 'view.eumetsat.int' && url.pathname === '/geoserver/ows', (route) => route.fulfill({status: 200, contentType: 'image/png', headers: cors, body: png ?? Buffer.alloc(0)}));
  await openFixtureMap(page, {xplane: true});
  png = await whitePng(page);
  const map = page.getByTestId('map-canvas');
  const magenta = () =>
    map.evaluate((el) => {
      const c = el as HTMLCanvasElement;
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i]! > d[i + 1]! + 60 && d[i + 2]! > d[i + 1]! + 40) n++;
      return n;
    });

  const toggle = page.getByLabel('Satellite clouds', {exact: true});
  await expect(toggle).not.toBeChecked();
  await page.waitForTimeout(500);
  expect(asked).toEqual([]);
  await expect(page.locator('.clouds-label')).toHaveCount(0);
  await expect(page.getByText(/Satellite: NASA GIBS/)).toHaveCount(0);
  const before = await magenta();

  // On, around KTST: NASA's probes, then GOES tiles at the slot the probe named; no Meteosat tile is in view yet.
  await toggle.check();
  await expect(page.locator('.clouds-label')).toHaveText('IR 04:20Z');
  await expect(page.locator('.clouds-credit')).toHaveText('Satellite: NASA GIBS (GOES, Himawari)');
  const probes = asked.filter((a) => a.startsWith('HEAD '));
  expect(probes.length).toBeGreaterThan(0);
  expect(probes.every((a) => /^HEAD https:\/\/gibs\.earthdata\.nasa\.gov\/wmts\/epsg3857\/best\/(GOES-East|GOES-West|Himawari)_[A-Z]+_Band13_Clean_Infrared\/default\/default\/GoogleMapsCompatible_Level6\/0\/0\/0\.png$/.test(a))).toBe(true);
  await expect.poll(() => asked.filter((a) => a.startsWith('GET https://gibs.')).length).toBeGreaterThan(0);
  const gibsTiles = asked.filter((a) => a.startsWith('GET https://gibs.'));
  expect(gibsTiles.every((a) => /\/default\/2026-11-21T04:20:00Z\/GoogleMapsCompatible_Level6\/\d+\/\d+\/\d+\.png$/.test(a))).toBe(true);
  // The white tiles come back as the coldest tops, drawn on the map.
  await expect.poll(magenta).toBeGreaterThan(before + 1000);

  // Zoomed out to the world, Meteosat's tiles are asked of EUMETSAT at the newest whole hour at least 70 minutes old.
  const zoomOut = page.getByRole('button', {name: 'Zoom out', exact: true});
  await expect
    .poll(
      async () => {
        await zoomOut.click();
        await page.waitForTimeout(300);
        return page.locator('.clouds-label').textContent();
      },
      {timeout: 30_000},
    )
    .toBe('IR 04:20Z · Meteosat 03:00Z');
  await expect(page.locator('.clouds-credit')).toHaveText('Satellite: NASA GIBS (GOES, Himawari) · Contains modified EUMETSAT Meteosat data 2026');
  const meteosat = asked.filter((a) => a.startsWith('GET https://view.eumetsat.int/'));
  expect(meteosat.length).toBeGreaterThan(0);
  for (const a of meteosat) {
    const url = new URL(a.slice(4));
    expect(url.searchParams.get('request')).toBe('GetMap');
    expect(url.searchParams.get('layers')).toMatch(/^(mtg_fd:ir105_hrfi|msg_iodc:ir108)$/);
    const time = url.searchParams.get('time') ?? '';
    expect(time).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:00:00Z$/);
    expect(Date.parse(time)).toBeLessThanOrEqual(now - 4_200_000);
  }
  expect(asked.filter((a) => a.startsWith('GET https://gibs.')).every((a) => a.includes('/default/2026-11-21T04:20:00Z/'))).toBe(true);

  // Nothing else was asked of either host: only probes, GIBS tiles and Meteosat GetMap.
  expect(asked.filter((a) => !/^(HEAD|GET) https:\/\/gibs\.earthdata\.nasa\.gov\/wmts\/epsg3857\/best\/|^GET https:\/\/view\.eumetsat\.int\/geoserver\/ows\?/.test(a))).toEqual([]);

  // Remembered: the switch is on again after a reload, and its tiles are asked for again.
  asked.length = 0;
  await openFixtureMap(page, {xplane: true});
  await expect(page.getByLabel('Satellite clouds', {exact: true})).toBeChecked();
  await expect(page.locator('.clouds-label')).toHaveText('IR 04:20Z');
  await expect.poll(() => asked.filter((a) => a.startsWith('GET https://gibs.')).length).toBeGreaterThan(0);
});

test('satellite clouds: a tile the server fails (503) is asked for again about 5 seconds later and drawn, not left blank until the next refresh', async ({page}) => {
  await page.clock.install({time: Date.parse('2026-11-21T05:00:30Z')});
  const cors = {'access-control-allow-origin': '*'};
  let png: Buffer | undefined;
  // Each GIBS tile is refused with a 503 the first time it is asked for, and given the next.
  const tries = new Map<string, number>();
  await page.route((url) => url.hostname === 'gibs.earthdata.nasa.gov' || url.hostname === 'view.eumetsat.int', (route) => route.abort());
  await page.route((url) => url.hostname === 'gibs.earthdata.nasa.gov' && url.pathname.startsWith('/wmts/epsg3857/best/') && url.pathname.endsWith('.png'), (route) => {
    if (route.request().method() === 'HEAD') return route.fulfill({status: 200, contentType: 'image/png', headers: {...cors, 'access-control-expose-headers': 'layer-time-actual', 'layer-time-actual': '2026-11-21T04:27:13Z'}});
    const url = route.request().url();
    const n = (tries.get(url) ?? 0) + 1;
    tries.set(url, n);
    return n === 1 ? route.fulfill({status: 503, headers: cors, body: 'busy'}) : route.fulfill({status: 200, contentType: 'image/png', headers: cors, body: png ?? Buffer.alloc(0)});
  });
  await openFixtureMap(page, {xplane: true});
  png = await whitePng(page);
  const map = page.getByTestId('map-canvas');
  const magenta = () =>
    map.evaluate((el) => {
      const c = el as HTMLCanvasElement;
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i]! > d[i + 1]! + 60 && d[i + 2]! > d[i + 1]! + 40) n++;
      return n;
    });
  const before = await magenta();
  await page.getByLabel('Satellite clouds', {exact: true}).check();
  // Every tile in view is refused once: nothing drawn yet.
  await expect.poll(() => tries.size).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  expect([...tries.values()].every((n) => n === 1)).toBe(true);
  expect(await magenta()).toBeLessThan(before + 1000);
  // Five seconds on, spread up to 20% (far short of the 10-minute refresh), each is asked for again, comes, and is drawn.
  await page.clock.runFor(6000);
  await expect.poll(() => [...tries.values()].every((n) => n === 2)).toBe(true);
  await expect.poll(magenta).toBeGreaterThan(before + 1000);
});

function wideHazard(): Record<string, unknown> {
  const now = Date.now();
  // A G-AIRMET over the whole fixture area, KTST and KNOC included.
  const ring = {type: 'Polygon', coordinates: [[[-123, 37], [-123, 38], [-121.5, 38], [-121.5, 37], [-123, 37]]]};
  return {sigmet: {type: 'FeatureCollection', features: []}, isigmet: {type: 'FeatureCollection', features: []}, gairmet: {type: 'FeatureCollection', features: [{type: 'Feature', geometry: ring, properties: {hazard: 'IFR', validTime: new Date(now - 600_000).toISOString(), forecast: 0, dueTo: 'TEST'}}]}};
}

test('weather hazards: an airport inside a hazard area is still selected by a tap; the card closes when the map moves or hazards go off', async ({page}) => {
  const answers = wideHazard();
  await page.route((url) => url.pathname.endsWith('/wx/hazards'), (route) => route.fulfill({json: answers[new URL(route.request().url()).searchParams.get('kind') ?? ''] ?? {}}));
  await openFixtureMap(page, {xplane: true});
  await page.getByLabel('Weather hazards', {exact: true}).check();
  await expect(page.locator('.hazards-label')).toHaveText('1 hazard area in force');
  await expect(page.getByRole('combobox', {name: 'Procedure'})).toBeVisible();
  const map = page.getByRole('img', {name: 'Map around KTST'});
  const box = (await map.boundingBox())!;
  const perUnit = Math.min(box.width, box.height) / 50;
  // Away from any airport, a tap opens the hazard's card; a drag of the map closes it.
  await map.click({position: {x: box.width / 2 - 10 * perUnit, y: box.height / 2 + 10 * perUnit}});
  const card = page.getByRole('dialog', {name: /G-AIRMET IFR/});
  await expect(card).toBeVisible();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 20, {steps: 5});
  await page.mouse.up();
  await expect(card).toHaveCount(0);
  // Open again, then switch hazards off: the card goes with them.
  await map.click({position: {x: box.width / 2 - 10 * perUnit, y: box.height / 2 + 10 * perUnit}});
  await expect(card).toBeVisible();
  await page.getByLabel('Weather hazards', {exact: true}).uncheck();
  await expect(card).toHaveCount(0);
  await page.getByLabel('Weather hazards', {exact: true}).check();
  await expect(page.locator('.hazards-label')).toHaveText('1 hazard area in force');
  // KNOC lies inside the area: a tap on it selects the airport, not the hazard. (Re-fitted on KTST first.)
  await openFixtureMap(page, {xplane: true});
  await expect(page.getByRole('combobox', {name: 'Procedure'})).toBeVisible();
  const box2 = (await page.getByRole('img', {name: 'Map around KTST'}).boundingBox())!;
  const per2 = Math.min(box2.width, box2.height) / 50;
  await page.getByRole('img', {name: 'Map around KTST'}).click({position: {x: box2.width / 2 + 0.25 * 60 * per2, y: box2.height / 2 - 7.57 * per2}});
  await expect(page.getByRole('img', {name: 'Map around KNOC'})).toBeVisible();
  await expect(page.getByRole('dialog', {name: /G-AIRMET IFR/})).toHaveCount(0);
});

test('weather layers left on are not fetched where their switches are hidden (the Jeppesen folder alone)', async ({page}) => {
  const asked: string[] = [];
  await page.route((url) => url.pathname.endsWith('/wx/hazards') || ['mesonet.agron.iastate.edu', 'gibs.earthdata.nasa.gov', 'view.eumetsat.int'].includes(url.hostname), (route) => {
    asked.push(route.request().url());
    return route.fulfill({status: 404, body: ''});
  });
  await page.addInitScript(() => {
    localStorage.setItem('koukuuzu.map.hazards', 'on');
    localStorage.setItem('koukuuzu.map.radar', 'on');
    localStorage.setItem('koukuuzu.map.clouds', 'on');
  });
  await openFixtureMap(page);
  await page.waitForTimeout(1000);
  await expect(page.getByLabel('Weather hazards', {exact: true})).toHaveCount(0);
  await expect(page.getByLabel('Radar (US)', {exact: true})).toHaveCount(0);
  await expect(page.getByLabel('Satellite clouds', {exact: true})).toHaveCount(0);
  expect(asked).toEqual([]);
  await expect(page.getByText('Radar: NOAA via Iowa Environmental Mesonet')).toHaveCount(0);
  await expect(page.getByText(/Satellite: NASA GIBS/)).toHaveCount(0);
});

// VATSIM: synthetic feed and VATSpy files (made-up callsigns), matched by exact host and pathname so Vite's /src modules are never caught.
const VATSPY_DAT = ['[Airports]', 'KTST|Test Field|37.5|-122.25|TST|KZTS|0', '[FIRs]', 'KZTS|Test Centre|TST|KZTS', '[UIRs]', ''].join('\n');
const VATSPY_BOUNDARIES = {type: 'FeatureCollection', features: [{type: 'Feature', properties: {id: 'KZTS'}, geometry: {type: 'Polygon', coordinates: [[[-123, 37], [-123, 38], [-121.5, 38], [-121.5, 37], [-123, 37]]]}}]};
function vatsimFeed(): unknown {
  return {
    general: {update_timestamp: new Date().toISOString()},
    pilots: [{callsign: 'TST123', latitude: 37.52, longitude: -122.2, altitude: 35000, groundspeed: 0, heading: 90, transponder: '2000', flight_plan: {aircraft_short: 'B738', departure: 'KTST', arrival: 'KNOC', altitude: '35000', flight_rules: 'I', route: 'DCT ENRUT DCT'}}],
    controllers: [{callsign: 'TST_TWR', frequency: '118.700', facility: 4, text_atis: null}, {callsign: 'TST_30_CTR', frequency: '132.150', facility: 6, text_atis: null}],
    atis: [{callsign: 'TST_ATIS', frequency: '127.650', facility: 4, atis_code: 'B', text_atis: ['TEST FIELD INFORMATION B', 'WIND CALM']}],
  };
}
async function stubVatsim(page: Page, feed: (() => {status: number; body: string}) | undefined = undefined): Promise<{asked: string[]}> {
  const seen = {asked: [] as string[]};
  const is = (host: string, path: string) => (url: URL) => url.hostname === host && url.pathname === path;
  // Any other path on these hosts (the /master/ fallback, say) is counted and refused. Routes added later win, so these come first.
  for (const host of ['data.vatsim.net', 'api.github.com', 'raw.githubusercontent.com']) {
    await page.route((url) => url.hostname === host, (route) => {
      const url = new URL(route.request().url());
      seen.asked.push(`stray ${url.hostname}${url.pathname}`);
      return route.abort();
    });
  }
  await page.route(is('data.vatsim.net', '/v3/vatsim-data.json'), (route) => {
    seen.asked.push('feed');
    const r = feed?.() ?? {status: 200, body: JSON.stringify(vatsimFeed())};
    return route.fulfill({status: r.status, contentType: 'application/json', headers: {'access-control-allow-origin': '*'}, body: r.body});
  });
  const cors = {'access-control-allow-origin': '*'};
  await page.route(is('api.github.com', '/repos/vatsimnetwork/vatspy-data-project/releases/latest'), (route) => {
    seen.asked.push('release');
    return route.fulfill({status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify({tag_name: 'vtest'})});
  });
  await page.route(is('raw.githubusercontent.com', '/vatsimnetwork/vatspy-data-project/vtest/VATSpy.dat'), (route) => {
    seen.asked.push('dat');
    return route.fulfill({status: 200, contentType: 'text/plain', headers: cors, body: VATSPY_DAT});
  });
  await page.route(is('raw.githubusercontent.com', '/vatsimnetwork/vatspy-data-project/vtest/Boundaries.geojson'), (route) => {
    seen.asked.push('geo');
    return route.fulfill({status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(VATSPY_BOUNDARIES)});
  });
  return seen;
}
const vatsimSwitch = (page: Page, name: 'Traffic' | 'ATC') => page.locator('.online-control').getByRole('checkbox', {name, exact: true});

test('vatsim: off by default, nothing asked for; traffic on draws an aircraft and a tap shows its card; remembered', async ({page}) => {
  await procedureFixHook(page);
  const seen = await stubVatsim(page);
  await openFixtureMap(page, {xplane: true});
  await expect(vatsimSwitch(page, 'Traffic')).not.toBeChecked();
  await expect(vatsimSwitch(page, 'ATC')).not.toBeChecked();
  await page.waitForTimeout(400);
  expect(seen.asked).toEqual([]);
  await vatsimSwitch(page, 'Traffic').check();
  await expect(page.getByText('Traffic: VATSIM · Sectors: VATSpy Data Project (CC BY-SA 4.0)')).toBeVisible();
  const canvas = page.getByTestId('map-canvas');
  await expect.poll(() => canvas.getAttribute('data-traffic')).toContain('TST123');
  await expect(page.locator('.online-label')).toHaveText('1 aircraft in view');
  // Traffic alone needs no VATSpy files.
  expect(seen.asked).not.toContain('release');
  const at = (JSON.parse((await canvas.getAttribute('data-traffic'))!) as {callsign: string; x: number; y: number}[]).find((t) => t.callsign === 'TST123')!;
  const box = (await canvas.boundingBox())!;
  await page.mouse.click(box.x + at.x, box.y + at.y);
  const card = page.getByRole('dialog', {name: 'Aircraft TST123'});
  await expect(card).toContainText('B738');
  await expect(card).toContainText('KTST → KNOC');
  await expect(card).toContainText('FL350');
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await openFixtureMap(page, {xplane: true});
  await expect(vatsimSwitch(page, 'Traffic')).toBeChecked();
  await expect(vatsimSwitch(page, 'ATC')).not.toBeChecked();
});

test('vatsim: ATC on tags the airport, finds the centre, and lists the frequencies on the Info tab; Set standby tunes', async ({page}) => {
  await procedureFixHook(page);
  const seen = await stubVatsim(page);
  await installXplaneStub(page);
  await openFixture(page, {xplane: true});
  await connectSim(page);
  await vatsimSwitch(page, 'ATC').check();
  await expect.poll(() => seen.asked).toEqual(expect.arrayContaining(['release', 'dat', 'geo', 'feed']));
  const canvas = page.getByTestId('map-canvas');
  await expect.poll(() => canvas.getAttribute('data-atc-tags')).toContain('KTST');
  await expect(page.locator('.online-label')).toHaveText('2 controllers online');
  // The centre's sector outline is labelled with its callsign and frequency.
  await expect.poll(() => canvas.getAttribute('data-atc-sectors')).toContain('TST_30_CTR 132.150');
  expect(seen.asked.filter((k) => k.startsWith('stray'))).toEqual([]);
  await page.getByRole('tab', {name: 'Info'}).click();
  const atc = page.getByRole('region', {name: 'Online ATC (VATSIM)'});
  await expect(atc.getByRole('listitem')).toHaveCount(3);
  await expect(atc.getByRole('listitem').nth(0)).toContainText('TST_ATIS');
  await expect(atc.getByRole('listitem').nth(0)).toContainText('information B');
  await expect(atc.getByRole('listitem').nth(1)).toContainText('TST_TWR');
  // The centre is listed because its sector's outline (KZTS, -123..-121.5, 37..38) holds the airport (37.5, -122.25).
  await expect(atc.getByRole('listitem').nth(2)).toContainText('TST_30_CTR');
  await atc.getByRole('button', {name: 'Set COM1 standby 118.7'}).click();
  await expect.poll(() => simWrites(page)).toEqual([[{id: 31, value: 118700}]]);
});

test('vatsim: the Info tab says to switch ATC on, and asks for nothing, while it is off', async ({page}) => {
  const seen = await stubVatsim(page);
  await openFixture(page, {xplane: true});
  await page.getByRole('tab', {name: 'Info'}).click();
  await expect(page.getByText('Switch on VATSIM ATC on the map to see online controllers.')).toBeVisible();
  await page.waitForTimeout(400);
  expect(seen.asked).toEqual([]);
});

test('vatsim: a feed that fails says VATSIM unavailable', async ({page}) => {
  await stubVatsim(page, () => ({status: 503, body: 'down'}));
  await openFixtureMap(page, {xplane: true});
  await vatsimSwitch(page, 'Traffic').check();
  await expect(page.locator('.online-label')).toHaveText('VATSIM unavailable');
});
