import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {parseFms, writeFms, type FmsWritePlan} from 'kyouyuu/fms';
import {isBriefing, type Briefing} from './briefing.ts';
import {fetchSimbrief, fromSimbrief, parseStepClimbs, simbriefUrl} from './simbrief.ts';

const ofp = JSON.parse(readFileSync(new URL('../../e2e/fixtures/simbrief.json', import.meta.url), 'utf8')) as Record<string, unknown>;

function ok(json: unknown): Briefing {
  const r = fromSimbrief(json);
  if ('error' in r) throw new Error(r.error);
  return r;
}

describe('fromSimbrief', () => {
  const b = ok(ofp);

  it('builds the plan without TOC and TOD', () => {
    expect(b.plan.points.map((p) => p.ident)).toEqual(['KTST', 'DEPAR', 'ENRUT', 'KNOC']);
    expect(b.plan.points[0]).toMatchObject({via: 'ADEP', kind: 'airport', altitudeFt: 412});
    expect(b.plan.points.at(-1)?.via).toBe('ADES');
    expect(b.plan.points[1].via).toBe('TEST1');
    expect(b.plan.points[2].via).toBe('DRCT');
    expect(b.plan.sid).toEqual({name: 'TEST1', runway: '28'});
    expect(b.plan.star?.name).toBe('NOCA2');
    expect(b.plan.arrivalRunway).toBe('10');
    expect(b.plan.cycle).toBe('2611');
    expect(b.plan.airports).toEqual(['KTST', 'KNOC']);
    expect(b.plan.cruiseAltitudeFt).toBe(35000);
  });

  it('keeps every fix in the navlog', () => {
    expect(b.navlog.map((f) => f.kind)).toEqual(['fix', 'toc', 'fix', 'tod', 'airport']);
    expect(b.navlog.map((f) => f.phase)).toEqual(['climb', 'climb', 'cruise', 'descent', 'descent']);
    expect(b.navlog[0].fir).toBeUndefined();
    expect(b.navlog[0].oatC).toBeUndefined();
    expect(b.navlog[2].windsAloft).toHaveLength(2);
    expect(b.navlog[2].windsAloft?.every((w) => typeof w.altitudeFt === 'number' && typeof w.kt === 'number')).toBe(true);
  });

  it('reads units, fuel, weights, times', () => {
    expect(b.units).toBe('lb');
    expect(ok({...ofp, params: {...(ofp.params as object), units: 'kgs'}}).units).toBe('kg');
    expect(b.fuel.finalReserve).toBe(1004);
    expect(b.fuel.block).toBe(4454);
    expect(b.weights.ldw).toEqual({planned: 39667, max: 39000});
    expect(b.times.off).toBe(Number((ofp.times as Record<string, string>).est_off) * 1000);
  });

  it('reads alternates, steps, document, extras', () => {
    expect(b.alternates).toHaveLength(1);
    expect(b.alternates[0]).toMatchObject({icao: 'KALT', route: 'DCT'});
    expect(b.alternates[0].navlog).toHaveLength(1);
    expect(b.cruise.steps).toEqual([{at: 'KTST', fl: 350}, {at: 'ENRUT', fl: 370}]);
    expect(b.document?.pdfUrl).toBe('https://www.simbrief.com/ofp/flightplans/KTSTKNOC_PDF_1.pdf');
    expect(b.document?.html).toContain('TEST OFP');
    const noDir = ok({...ofp, files: {pdf: {link: 'KTSTKNOC_PDF_1.pdf'}}});
    expect(noDir.document?.pdfUrl).toBeUndefined();
    expect(noDir.document?.html).toContain('TEST OFP');
    expect(b.callsign).toBe('FHVIP');
    expect(b.aircraft).toEqual({icao: 'FA8X', name: 'FALCON 8X', registration: 'F-HVIP'});
    expect(b.basis?.windsSource).toBe('SimBrief');
    expect(b.basis?.fuelModel).toBe('FALCON 8X (fuel factor P00)');
    expect(b.passengers).toBe(9);
    expect(b.source).toEqual({kind: 'simbrief', generatedAt: 1794986687000, airac: '2611', id: '99999001'});
    expect(b.origin.metar).toContain('KTST');
    expect(b.origin.taf).toBeUndefined();
    expect(b.origin.transLevelFl).toBe(180);
    expect(isBriefing(b)).toBe(true);
  });

  it('handles alternate lists', () => {
    expect(ok({...ofp, alternate: []}).alternates).toEqual([]);
    const two = ok({
      ...ofp,
      alternate: [
        {icao_code: 'KALT', pos_lat: '37.7', pos_long: '-122.1'},
        {icao_code: 'KAL2', pos_lat: '37.8', pos_long: '-122.2'},
      ],
      alternate_navlog: [
        {icao_code: 'KAL2', fix: [{ident: 'KAL2', type: 'apt', pos_lat: '37.8', pos_long: '-122.2'}, {ident: 'X', type: 'wpt', pos_lat: '37.75', pos_long: '-122.15'}]},
        {icao_code: 'KALT', fix: {ident: 'KALT', type: 'apt', pos_lat: '37.7', pos_long: '-122.1'}},
      ],
    });
    expect(two.alternates.map((a) => a.icao)).toEqual(['KALT', 'KAL2']);
    expect(two.alternates[0].navlog).toHaveLength(1);
    expect(two.alternates[1].navlog).toHaveLength(2);
  });

  it('drops a leading origin airport from the plan', () => {
    const nav = ofp.navlog as {fix: unknown[]};
    const start = {ident: 'KTST', type: 'apt', pos_lat: '37.5', pos_long: '-122.25', stage: 'CLB'};
    const r = ok({...ofp, navlog: {fix: [start, ...nav.fix]}});
    expect(r.plan.points.map((p) => p.ident)).toEqual(['KTST', 'DEPAR', 'ENRUT', 'KNOC']);
  });

  it('keeps vor and ndb kinds in the plan only', () => {
    const nav = ofp.navlog as {fix: Record<string, unknown>[]};
    const fix = nav.fix.map((f) => (f.ident === 'ENRUT' ? {...f, type: 'vor'} : f));
    const r = ok({...ofp, navlog: {fix}});
    expect(r.plan.points[2].kind).toBe('vor');
    expect(r.navlog[2].kind).toBe('fix');
  });

  it('reads the transition level as a flight level', () => {
    const r = ok({...ofp, origin: {...(ofp.origin as object), trans_level: '18000'}});
    expect(r.origin.transLevelFl).toBe(180);
  });

  it('round-trips the plan through the .fms writer', () => {
    const pts = b.plan.points;
    const [first, last] = [pts[0], pts[pts.length - 1]];
    const plan: FmsWritePlan = {
      cycle: b.plan.cycle ?? '',
      origin: first,
      dest: last,
      sid: b.plan.sid,
      star: b.plan.star,
      cruiseAltitudeFt: b.plan.cruiseAltitudeFt ?? 0,
      legs: pts.slice(1, -1),
    };
    const back = parseFms(writeFms(plan, 'waypoints'));
    if ('error' in back) throw new Error(back.error);
    expect(back.points.map((p) => p.ident)).toEqual(pts.map((p) => p.ident));
    back.points.forEach((p, i) => {
      expect(p.lat).toBeCloseTo(pts[i].lat, 6);
      expect(p.lon).toBeCloseTo(pts[i].lon, 6);
    });
  });

  it('returns errors without throwing', () => {
    expect(fromSimbrief({fetch: {status: 'Error: Unknown UserID'}})).toEqual({error: 'Error: Unknown UserID'});
    expect(fromSimbrief(null)).toHaveProperty('error');
    expect(fromSimbrief('x')).toHaveProperty('error');
    expect(fromSimbrief({...ofp, navlog: {}})).toHaveProperty('error');
  });
});

describe('parseStepClimbs', () => {
  it('parses at/FL pairs', () => {
    expect(parseStepClimbs('KSFO/0360/53N140W/0380')).toEqual([{at: 'KSFO', fl: 360}, {at: '53N140W', fl: 380}]);
  });
  it('returns [] for empty', () => {
    expect(parseStepClimbs('')).toEqual([]);
  });
});

describe('simbriefUrl', () => {
  it('asks by username, escaped', () => {
    const u = simbriefUrl('brian vo&x');
    expect(u).toContain('username=brian%20vo%26x');
    expect(u).toContain('json=1');
  });
  it('asks by Pilot ID when the id is all digits', () => {
    const u = simbriefUrl('681728');
    expect(u).toContain('userid=681728');
    expect(u).not.toContain('username');
  });
  it('trims', () => {
    expect(simbriefUrl('  name ')).toContain('username=name&');
  });
});

describe('fetchSimbrief', () => {
  const reply = (status: number, body: () => Promise<unknown>) => (async () => ({status, json: body})) as unknown as typeof fetch;
  it('reads the OFP', async () => {
    const r = await fetchSimbrief('681728', reply(200, async () => ofp));
    expect('error' in r).toBe(false);
  });
  it("reports SimBrief's own error from a 400", async () => {
    const r = await fetchSimbrief('x', reply(400, async () => ({fetch: {status: 'Error: Unknown UserID'}})));
    expect(r).toEqual({error: 'Error: Unknown UserID'});
  });
  it('reports an unreadable answer', async () => {
    const r = await fetchSimbrief('x', reply(200, () => Promise.reject(new SyntaxError('<html>'))));
    expect(r).toEqual({error: "SimBrief's answer couldn't be read."});
  });
  it('reports an unreachable SimBrief', async () => {
    const r = await fetchSimbrief('x', (() => Promise.reject(new TypeError('offline'))) as typeof fetch);
    expect(r).toEqual({error: "Couldn't reach SimBrief."});
  });
});
