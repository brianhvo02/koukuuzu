import {describe, expect, it, vi} from 'vitest';
import {HAZARD_KINDS, hazardsUrl, loadHazards} from './use-hazards.ts';

const square = {type: 'Polygon', coordinates: [[[-122.4, 37.4], [-122.4, 37.6], [-122.1, 37.6], [-122.1, 37.4], [-122.4, 37.4]]]};
const T0 = Date.parse('2030-01-01T12:00:00Z');
const sigmet = {type: 'FeatureCollection', features: [{type: 'Feature', geometry: square, properties: {airSigmetType: 'SIGMET', hazard: 'TURB', altitudeLow1: 35000, altitudeHi2: 45000, validTimeFrom: new Date(T0 - 3600_000).toISOString(), validTimeTo: new Date(T0 + 3600_000).toISOString(), rawAirSigmet: 'TEST'}}]};
const empty = {type: 'FeatureCollection', features: []};

describe('hazard loading', () => {
  it('asks the page\'s own relay for each kind', () => {
    expect(HAZARD_KINDS).toEqual(['sigmet', 'isigmet', 'gairmet']);
    expect(hazardsUrl('/koukuuzu/', 'gairmet')).toBe('/koukuuzu/wx/hazards?kind=gairmet');
  });
  it('gathers the three answers into one list', async () => {
    const fetchJson = vi.fn(async (url: string) => (url.endsWith('kind=sigmet') ? sigmet : empty));
    const list = await loadHazards(fetchJson, '/');
    expect(fetchJson).toHaveBeenCalledTimes(3);
    expect(list?.map((h) => h.label)).toEqual(['SIGMET TURB FL350–FL450']);
  });
  it('keeps what came when one kind fails, and is undefined only when all three fail', async () => {
    const some = await loadHazards(async (url) => { if (url.endsWith('kind=gairmet')) throw new Error('502'); return url.endsWith('kind=sigmet') ? sigmet : empty; }, '/');
    expect(some).toHaveLength(1);
    expect(await loadHazards(async () => { throw new Error('404'); }, '/')).toBeUndefined();
  });
});
