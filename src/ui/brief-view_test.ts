import {readFileSync} from 'node:fs';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe, expect, it} from 'vitest';
import type {Briefing} from '../flightplan/briefing.ts';
import {fromSimbrief} from '../flightplan/simbrief.ts';
import {navAltitude} from './brief-format.ts';
import {BriefView} from './brief-view.tsx';

const ofp = JSON.parse(readFileSync(new URL('../../e2e/fixtures/simbrief.json', import.meta.url), 'utf8')) as unknown;

function fixture(): Briefing {
  const r = fromSimbrief(ofp);
  if ('error' in r) throw new Error(r.error);
  return r;
}

function render(briefing: Briefing, activeIdent?: string): string {
  return renderToStaticMarkup(createElement(BriefView, {briefing, activeIdent}));
}

describe('navAltitude', () => {
  it('sets climb and cruise against the origin, descent against the destination', () => {
    const origin = {transAltFt: 18000};
    const dest = {transAltFt: 6000};
    expect(navAltitude({altitudeFt: 9000, phase: 'climb'}, origin, dest)).toBe('9,000');
    expect(navAltitude({altitudeFt: 9000, phase: 'descent'}, origin, dest)).toBe('FL090');
    expect(navAltitude({altitudeFt: 5000, phase: 'descent'}, origin, dest)).toBe('5,000');
    expect(navAltitude({altitudeFt: 9000}, origin, dest)).toBe('9,000');
  });
  it('switches back to feet on descent at the destination’s transition level when known', () => {
    const origin = {transAltFt: 18000};
    expect(navAltitude({altitudeFt: 6500, phase: 'descent'}, origin, {transAltFt: 6000, transLevelFl: 70})).toBe('6,500');
    expect(navAltitude({altitudeFt: 7000, phase: 'descent'}, origin, {transAltFt: 6000, transLevelFl: 70})).toBe('FL070');
    expect(navAltitude({altitudeFt: 6500, phase: 'descent'}, origin, {transLevelFl: 70})).toBe('6,500');
  });
  it('falls back to 18,000 ft when the transition altitude is unknown', () => {
    expect(navAltitude({altitudeFt: 17000, phase: 'descent'}, {}, {})).toBe('17,000');
    expect(navAltitude({altitudeFt: 18000, phase: 'cruise'}, {}, {})).toBe('FL180');
  });
  it('shows a dash without an altitude', () => {
    expect(navAltitude({}, {}, {})).toBe('—');
  });
});

describe('BriefView', () => {
  it('marks the active fix in the nav log', () => {
    const html = render(fixture(), 'ENRUT');
    const current = html.match(/<tr[^>]*aria-current="true"[^>]*>\s*<th[^>]*>([A-Z]+)/g) ?? [];
    expect(current).toHaveLength(1);
    expect(current[0]).toContain('ENRUT');
  });
  it('marks no fix without an active one', () => {
    expect(render(fixture())).not.toContain('aria-current');
  });
  it('says a SimBrief plan too large to keep was dropped, and links the PDF', () => {
    const b = fixture();
    const html = render({...b, document: {pdfUrl: b.document!.pdfUrl}});
    expect(html).toContain('The printed plan was too large to keep in this browser.');
    expect(html).toMatch(/<a[^>]*href="[^"]*KTSTKNOC_PDF_1\.pdf"[^>]*>PDF<\/a>/);
    expect(html).not.toContain('<iframe');
  });
  it('shows SimBrief’s plan with its base, in a frame without scripts', () => {
    const html = render(fixture());
    expect(html).toContain('title="SimBrief OFP"');
    expect(html).toContain('SimBrief’s printed plan.');
    expect(html).toContain('&lt;base href=&quot;https://www.simbrief.com/ofp/flightplans/&quot;&gt;');
    expect(html).toMatch(/<iframe[^>]*sandbox=""/);
  });
  it('links the PDF only over https', () => {
    const b = fixture();
    for (const pdfUrl of ['KTSTKNOC_PDF_1.pdf', 'http://www.simbrief.com/x.pdf', 'javascript:alert(1)']) {
      const html = render({...b, document: {...b.document, pdfUrl}});
      expect(html).not.toContain('>PDF</a>');
      expect(html).toContain('title="SimBrief OFP"');
    }
  });
  it('gives every nav log row a folded details toggle', () => {
    const b = fixture();
    const html = render(b);
    for (const f of b.navlog) expect(html).toContain(`aria-label="Details for ${f.ident}"`);
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(b.navlog.length);
    expect(html).not.toContain('Winds aloft at');
  });
  it('shows the fuel, distance, wind and scheduled values it was given, and dashes for the rest', () => {
    const b = fixture();
    const cell = (label: string) => new RegExp(`<th scope="row">${label}</th><td class="num">([^<]*)</td>`);
    const html = render(b);
    expect(html.match(cell('ETOPS'))?.[1]).toBe('0 lb');
    expect(html.match(cell('Max tanks'))?.[1]).toBe('20,000 lb');
    expect(html.match(cell('Average flow'))?.[1]).toBe('1,400 lb/h');
    expect(html.match(cell('Route distance'))?.[1]).toBe('120 NM');
    expect(html.match(cell('Air distance'))?.[1]).toBe('118 NM');
    expect(html.match(cell('Great circle'))?.[1]).toBe('115 NM');
    expect(html.match(cell('Average wind'))?.[1]).toBe('270/12');
    expect(html.match(cell('Wind component'))?.[1]).toBe('−5 kt');
    expect(html.match(cell('ISA deviation'))?.[1]).toBe('+3°');
    expect(html).toContain('Scheduled');
    // Scheduled out is given; scheduled off, on and in are not.
    expect(html).toMatch(/<th scope="row">Out<\/th>(<td class="num">[^<]*<\/td>){2}<td class="num">\d{4}Z<\/td>/);
    expect(html).toMatch(/<th scope="row">In<\/th>(<td class="num">[^<]*<\/td>){2}<td class="num">—<\/td>/);
    const bare = render({...b, fuel: {}, distances: undefined, avgWind: undefined});
    expect(bare.match(cell('Max tanks'))?.[1]).toBe('—');
    expect(bare.match(cell('Average flow'))?.[1]).toBe('—');
    expect(bare.match(cell('Great circle'))?.[1]).toBe('—');
    expect(bare.match(cell('Average wind'))?.[1]).toBe('—');
  });
  it('has no OFP section for another source without a document', () => {
    const b = fixture();
    const html = render({...b, source: {...b.source, kind: 'kouro'}, document: undefined});
    expect(html).not.toContain('id="brief-ofp"');
    expect(html).not.toContain('too large');
  });
  it('shows another source’s printed plan without SimBrief’s name or base', () => {
    const b = fixture();
    const html = render({...b, source: {...b.source, kind: 'kouro'}, document: {html: '<p>KOURO OFP</p>'}});
    expect(html).toContain('title="Printed plan"');
    expect(html).toContain('The planner’s printed plan.');
    expect(html).not.toContain('SimBrief OFP');
    expect(html).not.toContain('simbrief.com/ofp');
    expect(html).toContain('KOURO OFP');
  });
});
