import {describe, expect, it} from 'vitest';
import type {OnlineAircraft} from '../online/model.ts';
import type {PlacedStation} from '../online/vatspy.ts';
import {project} from './projection.ts';
import {WORLD_LAT} from './imagery.ts';
import {detailAt} from './detail.ts';
import {ATC_TAG_MIN_PX_PER_NM, aircraftHitPx, arrowHalfAt, aircraftLabel, anchorTraffic, paintAircraft, paintSectorLabels, paintSectors, paintTags, placeRingNear, sectorLabel, sectorLabelAt, stationTags} from './paint-online.ts';

/** A context that records what is written, rotated and filled; every other call is accepted. */
function recorder(o: {roundRect?: boolean} = {}) {
  const paths: string[] = [];
  const texts: {text: string; x: number; y: number; fill: string}[] = [];
  const rotations: number[] = [];
  const fills: {style: string; alpha: number}[] = [];
  const rules: (string | undefined)[] = [];
  const strokes: {style: string}[] = [];
  const state = {strokeStyle: '', fillStyle: '', globalAlpha: 1, font: '', lineWidth: 1, textAlign: 'start', textBaseline: 'alphabetic', lineJoin: 'miter'};
  const ctx: unknown = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return (target as Record<string, unknown>)[key];
      if (key === 'canvas') return {width: 800, height: 600};
      if (key === 'rotate') return (r: number) => void rotations.push(r);
      if (key === 'fillText') return (text: string, x: number, y: number) => void texts.push({text, x, y, fill: state.fillStyle});
      if (key === 'fill') return (rule?: string) => void (fills.push({style: state.fillStyle, alpha: state.globalAlpha}), rules.push(rule));
      if (key === 'stroke') return () => void strokes.push({style: state.strokeStyle});
      if (key === 'measureText') return (t: string) => ({width: t.length * 6});
      if (key === 'roundRect') return o.roundRect === false ? undefined : () => void paths.push('roundRect');
      if (key === 'rect') return () => void paths.push('rect');
      if (key === 'arcTo') return () => void paths.push('arcTo');
      return () => {};
    },
    set(target, key: string, value) {
      (target as Record<string, unknown>)[key] = value;
      return true;
    },
  });
  return {ctx: ctx as CanvasRenderingContext2D, texts, rotations, fills, rules, strokes, paths};
}

const plane = (callsign: string, extra: Partial<OnlineAircraft> = {}): OnlineAircraft => ({callsign, lat: 40, lon: -73, altitudeFt: 35_000, groundspeedKt: 450, headingDeg: 30, ...extra});
const station = (callsign: string, kind: PlacedStation['kind'], extra: Partial<PlacedStation> = {}): PlacedStation => ({callsign, kind, frequency: '118.300', airport: 'KTST', lat: 40, lon: -73, ...extra});

describe('aircraftLabel', () => {
  it('writes the callsign and the level, a flight level at or above the transition and feet below it', () => {
    expect(aircraftLabel(plane('TST1'))).toBe('TST1 FL350');
    expect(aircraftLabel(plane('TST1', {altitudeFt: 4500}), 5000)).toBe('TST1 4,500');
    expect(aircraftLabel(plane('TST1', {altitudeFt: 6000}), 5000)).toBe('TST1 FL060');
  });
});

describe('stationTags', () => {
  it('lists delivery, ground, tower and approach in that order, then the ATIS letter', () => {
    const tags = stationTags([station('KTST_ATIS', 'atis', {atisLetter: 'B'}), station('KTST_APP', 'app'), station('KTST_TWR', 'twr'), station('KTST_GND', 'gnd'), station('KTST_DEL', 'del')]);
    expect(tags.get('KTST')).toBe('C G T A · B');
  });

  it('gives a tower alone as T and an ATIS alone as its letter', () => {
    expect(stationTags([station('KTST_TWR', 'twr')]).get('KTST')).toBe('T');
    expect(stationTags([station('KTST_ATIS', 'atis', {atisLetter: 'B'})]).get('KTST')).toBe('B');
  });

  it('keeps airports apart, writes a letter once however many stations share it, and leaves centres out', () => {
    const tags = stationTags([station('KTST_TWR', 'twr'), station('KTST_1_TWR', 'twr'), station('KOTH_GND', 'gnd', {airport: 'KOTH'}), station('ZTS_CTR', 'ctr', {airport: undefined, lat: undefined, lon: undefined, sectors: []})]);
    expect(tags.get('KTST')).toBe('T');
    expect(tags.get('KOTH')).toBe('G');
    expect(tags.size).toBe(2);
  });
});

describe('sectorLabel', () => {
  it('is the callsign and the frequency', () => {
    expect(sectorLabel(station('ZTS_CTR', 'ctr', {frequency: '132.150'}))).toBe('ZTS_CTR 132.150');
  });
});

describe('paintAircraft', () => {
  const place = (lat: number, lon: number) => ({x: (lon + 73) * 100 + 400, y: (40 - lat) * 100 + 300});
  const o = {color: 'traffic', font: 'sans-serif', labels: true, bearingDeg: 0};

  it('returns one hit point per aircraft drawn, where the placer puts it', () => {
    const {ctx} = recorder();
    const hits = paintAircraft(ctx, [plane('TST1'), plane('TST2', {lat: 41, lon: -72})], place, o);
    expect(hits.map((h) => [h.aircraft.callsign, h.x, h.y])).toEqual([
      ['TST1', 400, 300],
      ['TST2', 500, 200],
    ]);
  });

  it('writes each label when labels are on, and nothing when off', () => {
    const on = recorder();
    paintAircraft(on.ctx, [plane('TST1')], place, o);
    expect(on.texts.map((t) => t.text)).toEqual(['TST1 FL350']);
    const off = recorder();
    paintAircraft(off.ctx, [plane('TST1')], place, {...o, labels: false});
    expect(off.texts).toEqual([]);
  });

  it('fills the arrows in the traffic colour', () => {
    const {ctx, fills} = recorder();
    paintAircraft(ctx, [plane('TST1')], place, o);
    expect(fills.some((f) => f.style === 'traffic')).toBe(true);
  });

  it('turns the arrow to the heading less the map bearing (track-up)', () => {
    const north = recorder();
    paintAircraft(north.ctx, [plane('TST1', {headingDeg: 30})], place, o);
    expect(north.rotations).toEqual([(30 * Math.PI) / 180]);
    const up = recorder();
    paintAircraft(up.ctx, [plane('TST1', {headingDeg: 30})], place, {...o, bearingDeg: 90});
    expect(up.rotations).toEqual([((30 - 90) * Math.PI) / 180]);
  });

  it('with a view, skips aircraft placed beyond its margin (neither drawn nor measured)', () => {
    const {ctx, texts} = recorder();
    // TST1 at 400,300; TST2 at 400+1000; TST3 just past the right edge but inside the margin.
    const hits = paintAircraft(ctx, [plane('TST1'), plane('TST2', {lon: -63}), plane('TST3', {lon: -68.5})], place, {...o, view: {width: 800, height: 600, margin: 100}});
    expect(hits.map((h) => h.aircraft.callsign)).toEqual(['TST1', 'TST3']);
    expect(texts.map((t) => t.text)).toEqual(['TST1 FL350', 'TST3 FL350']);
  });

  it('leaves out a label that would overlap one already written', () => {
    const {ctx, texts} = recorder();
    paintAircraft(ctx, [plane('TST1'), plane('TST2', {lat: 40.001})], place, o);
    expect(texts.map((t) => t.text)).toEqual(['TST1 FL350']);
  });
});

describe('placeRingNear', () => {
  it('places a ring crossing 180° whole, on the world copy nearest the centre (no jump across the canvas)', () => {
    const ring = [
      {lat: 50, lon: 170},
      {lat: 50, lon: -170},
      {lat: 40, lon: -170},
      {lat: 40, lon: 170},
    ];
    // 0.1 px per NM: the ring is 120 px across; a copy of it on the wrong world would be 2,160 px away.
    const toXY = (x: number, y: number) => ({x: x * 0.1 + 400, y: y * 0.1 + 300});
    // Point by point (each on its own nearest copy), a ring far from the centre would split across the canvas.
    for (const centre of [{lat: 45, lon: 178}, {lat: 45, lon: -175}, {lat: 45, lon: 0}, {lat: 45, lon: 60}, {lat: 45, lon: -100}]) {
      const pts = placeRingNear(ring, centre, toXY);
      for (let i = 0; i < pts.length; i++) {
        const next = pts[(i + 1) % pts.length]!;
        expect(Math.abs(next.x - pts[i]!.x)).toBeLessThan(400);
      }
    }
    // Near 180° the ring straddles the centre's longitude.
    for (const centre of [{lat: 45, lon: 178}, {lat: 45, lon: -175}]) {
      const xs = placeRingNear(ring, centre, toXY).map((p) => p.x);
      expect(Math.min(...xs)).toBeLessThan(400);
      expect(Math.max(...xs)).toBeGreaterThan(400);
    }
  });

  it('agrees with the map projection for a ring away from 180°', () => {
    const centre = {lat: 40, lon: -73};
    const pts = placeRingNear([{lat: 41, lon: -74}, {lat: 41, lon: -72}, {lat: 39, lon: -72}], centre, (x, y) => ({x, y}));
    const p = project(41, -74, centre);
    expect(pts[0]!.x).toBeCloseTo(p.x, 6);
    expect(pts[0]!.y).toBeCloseTo(p.y, 6);
  });
});

describe('paintSectors', () => {
  it('outlines and lightly fills each sector ring, labelled with callsign and frequency', () => {
    const {ctx, texts, fills, strokes} = recorder();
    const s = station('ZTS_CTR', 'ctr', {frequency: '132.150', airport: undefined, lat: undefined, lon: undefined, sectors: [{name: 'Test', polygons: [[[{lat: 41, lon: -74}, {lat: 41, lon: -72}, {lat: 39, lon: -72}]]]}]});
    const labels = paintSectors(ctx, [s, station('KTST_TWR', 'twr')], (ring) => ring.map((p) => ({x: p.lon * 10 + 1000, y: -p.lat * 10 + 600})), {color: 'atc', font: 'sans-serif', width: 800, height: 600});
    paintSectorLabels(ctx, labels, [], {color: 'atc', font: 'sans-serif'});
    expect(fills).toEqual([{style: 'atc', alpha: 0.06}]);
    expect(strokes.some((st) => st.style === 'atc')).toBe(true);
    expect(texts.filter((t) => t.fill === 'atc').map((t) => t.text)).toEqual(['ZTS_CTR 132.150']);
  });
});

describe('paintSectors with holes', () => {
  it('fills a polygon and its holes as one path, even-odd, and outlines it once', () => {
    const {ctx, fills, rules} = recorder();
    const outer = [{lat: 41, lon: -74}, {lat: 41, lon: -72}, {lat: 39, lon: -72}];
    const hole = [{lat: 40.5, lon: -73.5}, {lat: 40.5, lon: -73}, {lat: 40, lon: -73}];
    const s = station('ZTS_CTR', 'ctr', {airport: undefined, lat: undefined, lon: undefined, sectors: [{name: 'Test', polygons: [[outer, hole]]}]});
    paintSectors(ctx, [s], (ring) => ring.map((p) => ({x: p.lon * 10 + 1000, y: -p.lat * 10 + 600})), {color: 'atc', font: 'sans-serif', width: 800, height: 600});
    expect(fills).toHaveLength(1);
    expect(rules).toEqual(['evenodd']);
  });
  it('skips a polygon wholly off screen, and draws one near the edge', () => {
    const {ctx, fills} = recorder();
    const sq = (x: number) => [{lat: 0, lon: x}, {lat: 0, lon: x + 10}, {lat: 10, lon: x + 10}, {lat: 10, lon: x}];
    const mk = (cs: string, x: number) => station(cs, 'ctr', {airport: undefined, lat: undefined, lon: undefined, sectors: [{name: 'T', polygons: [[sq(x)]]}]});
    paintSectors(ctx, [mk('ZAA_CTR', 100), mk('ZBB_CTR', 5000), mk('ZCC_CTR', 805)], (ring) => ring.map((p) => ({x: p.lon, y: p.lat})), {color: 'atc', font: 'sans-serif', width: 800, height: 600});
    expect(fills).toHaveLength(2);
  });
});

describe('paintSectors with a shared ring', () => {
  const shared = [{lat: 41, lon: -74}, {lat: 41, lon: -72}, {lat: 39, lon: -72}];
  const sharedPolygon = [shared];
  const ctr = (callsign: string, frequency: string, polygon = sharedPolygon) => station(callsign, 'ctr', {frequency, airport: undefined, lat: undefined, lon: undefined, sectors: [{name: 'Test', polygons: [polygon]}]});
  const place = (ring: readonly {lat: number; lon: number}[]) => ring.map((p) => ({x: p.lon * 10 + 1000, y: -p.lat * 10 + 600}));
  const o = {color: 'atc', font: 'sans-serif', width: 800, height: 600};
  it('fills and strokes a polygon once and writes one label for the stations sharing it, the first in callsign order with the count', () => {
    const {ctx, texts, fills} = recorder();
    const list = [ctr('ZTS_301_CTR', '133.000'), ctr('ZTS_30_CTR', '132.150'), ctr('ZTS_391_CTR', '134.000'), ctr('ZTS_32_CTR', '135.000')];
    paintSectorLabels(ctx, paintSectors(ctx, list, place, o), [], o);
    expect(fills).toHaveLength(1);
    expect(texts.filter((t) => t.fill === 'atc').map((t) => t.text)).toEqual(['ZTS_301_CTR 133.000 +3']);
  });
  it('labels stations on different rings separately', () => {
    const {ctx, texts, fills} = recorder();
    paintSectorLabels(ctx, paintSectors(ctx, [ctr('ZTS_CTR', '132.150'), ctr('ZTO_CTR', '128.000', [[{lat: 21, lon: -74}, {lat: 21, lon: -72}, {lat: 19, lon: -72}]])], place, o), [], o);
    expect(fills).toHaveLength(2);
    expect(texts.filter((t) => t.fill === 'atc').map((t) => t.text).sort()).toEqual(['ZTO_CTR 128.000', 'ZTS_CTR 132.150']);
  });
});

describe('paintSectorLabels de-collision', () => {
  const o = {color: 'atc', font: 'sans-serif', width: 800, height: 600};
  const ctr = (callsign: string, ring: {lat: number; lon: number}[]) => station(callsign, 'ctr', {airport: undefined, lat: undefined, lon: undefined, sectors: [{name: 'T', polygons: [[ring]]}]});
  const place = (ring: readonly {lat: number; lon: number}[]) => ring.map((p) => ({x: p.lon, y: p.lat}));
  const ringAt = (x: number, y: number) => [{lat: y, lon: x}, {lat: y + 100, lon: x + 200}, {lat: y + 100, lon: x - 200}];
  it('leaves out a label that overlaps a tag box, keeping the outline', () => {
    const {ctx, texts, fills} = recorder();
    const labels = paintSectors(ctx, [ctr('ZTS_CTR', ringAt(400, 100))], place, o);
    expect(labels).toHaveLength(1);
    paintSectorLabels(ctx, labels, [{x: labels[0]!.x - 10, y: labels[0]!.y - 10, w: 20, h: 13}], o);
    expect(fills).toHaveLength(1);
    expect(texts.filter((t) => t.fill === 'atc')).toEqual([]);
  });
  it('leaves out a label that overlaps one already written, keeping the first', () => {
    const {ctx, texts} = recorder();
    const labels = paintSectors(ctx, [ctr('ZTS_CTR', ringAt(400, 100)), ctr('ZTO_CTR', ringAt(405, 102))], place, o);
    expect(labels).toHaveLength(2);
    paintSectorLabels(ctx, labels, [], o);
    expect(texts.filter((t) => t.fill === 'atc')).toHaveLength(1);
  });
});

describe('placeRingNear with a fixed turn', () => {
  it('puts a hole on its outer ring\'s world copy even when its own middle favours another', () => {
    const centre = {lat: 0, lon: 0};
    const toXY = (x: number, y: number) => ({x, y});
    // Outer ring spans 100..300 (middle 200: the copy at -160); the hole 170..190 alone would pick 180 -> -180 side differently.
    const outer = [{lat: 10, lon: 100}, {lat: 10, lon: -60}, {lat: -10, lon: -60}, {lat: -10, lon: 100}];
    const hole = [{lat: 1, lon: 170}, {lat: 1, lon: -170}, {lat: -1, lon: -170}, {lat: -1, lon: 170}];
    const o = placeRingNear(outer, centre, toXY);
    const alone = placeRingNear(hole, centre, toXY);
    const held = placeRingNear(hole, centre, toXY, outer);
    const mid = (pts: {x: number}[]) => (Math.min(...pts.map((p) => p.x)) + Math.max(...pts.map((p) => p.x))) / 2;
    expect(Math.abs(mid(held) - mid(o))).toBeLessThan(Math.abs(mid(alone) - mid(o)) + 1e-9);
    expect(Math.abs(mid(held) - mid(o))).toBeLessThan(180 * 60);
  });
});

describe('placeRingNear at the poles', () => {
  it('holds a ring reaching ±90° to the map world, so every vertex stays finite', () => {
    const centre = {lat: 60, lon: 0};
    const toXY = (x: number, y: number) => ({x, y});
    for (const pole of [90, -90]) {
      const pts = placeRingNear([{lat: pole * 0.7, lon: -10}, {lat: pole * 0.7, lon: 10}, {lat: pole, lon: 10}, {lat: pole, lon: -10}], centre, toXY);
      expect(pts).toHaveLength(4);
      for (const p of pts) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
      expect(pts[2]!.y).toBeCloseTo(project(Math.sign(pole) * WORLD_LAT, 0, centre).y, 6);
    }
  });
});

describe('sectorLabelAt', () => {
  const box = (x0: number, y0: number, x1: number, y1: number) => [{x: x0, y: y0}, {x: x1, y: y0}, {x: x1, y: y1}, {x: x0, y: y1}];
  it('writes at the topmost vertex inside the view', () => {
    expect(sectorLabelAt([{x: 300, y: 100}, {x: 500, y: 400}, {x: 100, y: 400}], 800, 600, 40)).toEqual({x: 300, y: 97});
  });
  it('skips a vertex above the view (as a polar ring\'s top) for one inside it', () => {
    expect(sectorLabelAt([{x: 400, y: -1e6}, {x: 600, y: 300}, {x: 200, y: 200}], 800, 600, 40)).toEqual({x: 200, y: 197});
  });
  it('clamps the top into the view when the view lies inside the ring', () => {
    const at = sectorLabelAt(box(-1000, -5000, 1000, 1000), 800, 600, 40)!;
    expect(at.x).toBeGreaterThanOrEqual(44);
    expect(at.x).toBeLessThanOrEqual(756);
    expect(at.y).toBeGreaterThanOrEqual(16);
    expect(at.y).toBeLessThanOrEqual(596);
  });
  it('is undefined for a ring wholly off screen', () => {
    expect(sectorLabelAt(box(900, 100, 1000, 200), 800, 600, 40)).toBeUndefined();
    expect(sectorLabelAt(box(100, -300, 200, -100), 800, 600, 40)).toBeUndefined();
  });
});

describe('paintSectors in view', () => {
  it('labels a sector whose top is far above the view inside the view, and leaves an off-screen one unlabelled', () => {
    const {ctx, texts} = recorder();
    const tall = station('ZTS_CTR', 'ctr', {frequency: '132.150', airport: undefined, lat: undefined, lon: undefined, sectors: [{name: 'Tall', polygons: [[[{lat: 0, lon: 0}]]]}]});
    const away = station('ZTO_CTR', 'ctr', {frequency: '128.000', airport: undefined, lat: undefined, lon: undefined, sectors: [{name: 'Away', polygons: [[[{lat: 1, lon: 1}]]]}]});
    const placeRing = (ring: readonly {lat: number; lon: number}[]) => (ring[0]!.lat === 0 ? [{x: 100, y: -1e9}, {x: 700, y: -1e9}, {x: 700, y: 900}, {x: 100, y: 900}] : [{x: 2000, y: 0}, {x: 2100, y: 0}, {x: 2100, y: 100}]);
    paintSectorLabels(ctx, paintSectors(ctx, [tall, away], placeRing, {color: 'atc', font: 'sans-serif', width: 800, height: 600}), [], {color: 'atc', font: 'sans-serif'});
    const written = texts.filter((t) => t.fill === 'atc');
    expect(written.map((t) => t.text)).toEqual(['ZTS_CTR 132.150']);
    expect(written[0]!.y).toBeGreaterThanOrEqual(16);
    expect(written[0]!.y).toBeLessThanOrEqual(600);
  });
});

describe('paintTags', () => {
  it('draws the pill with four arcTo corners where roundRect is missing (Safari before 16), never square', () => {
    const old = recorder({roundRect: false});
    paintTags(old.ctx, new Map([['KTST', 'T']]), () => ({x: 10, y: 10}), {color: 'atc', font: 'sans-serif', pxPerNm: 10});
    expect(old.paths).toEqual(['arcTo', 'arcTo', 'arcTo', 'arcTo']);
    expect(old.texts.map((t) => t.text)).toEqual(['T']);
    const now = recorder();
    paintTags(now.ctx, new Map([['KTST', 'T']]), () => ({x: 10, y: 10}), {color: 'atc', font: 'sans-serif', pxPerNm: 10});
    expect(now.paths).toEqual(['roundRect']);
  });

  it('lays out no tag for an airport placed far outside the view', () => {
    const {ctx, texts} = recorder();
    const tags = new Map([['KNEA', 'T'], ['KFAR', 'G']]);
    const boxes = paintTags(ctx, tags, (icao) => (icao === 'KNEA' ? {x: 850, y: 300} : {x: 5000, y: 300}), {color: 'atc', font: 'sans-serif', pxPerNm: 10, view: {width: 800, height: 600, margin: 120}});
    expect(boxes.map((b) => b.icao)).toEqual(['KNEA']);
    expect(texts.map((t) => t.text)).toEqual(['T']);
  });

  it('writes each placed airport\'s tags, its ICAO first where the map draws no airport, and skips one it cannot place', () => {
    const {ctx, texts} = recorder();
    const tags = new Map([['KTST', 'T'], ['KOTH', 'G'], ['KFAR', 'C']]);
    paintTags(ctx, tags, (icao) => (icao === 'KTST' ? {x: 10, y: 10} : icao === 'KOTH' ? {x: 50, y: 50, named: true} : undefined), {color: 'atc', font: 'sans-serif', paper: 'paper', pxPerNm: 10});
    expect(texts.map((t) => t.text)).toEqual(['T', 'KOTH G']);
  });

  it('leaves out a named tag (an airport the map does not draw) that would overlap a tag already placed beside a drawn airport', () => {
    const {ctx, texts} = recorder();
    const tags = new Map([['KOTH', 'G'], ['KTST', 'T']]);
    paintTags(ctx, tags, (icao) => (icao === 'KTST' ? {x: 10, y: 10} : {x: 12, y: 11, named: true}), {color: 'atc', font: 'sans-serif', pxPerNm: 10});
    expect(texts.map((t) => t.text)).toEqual(['T']);
  });

  it('draws nothing zoomed out below ATC_TAG_MIN_PX_PER_NM, and the tags from it on, returning each pill with its airport', () => {
    const tags = new Map([['KTST', 'T'], ['KOTH', 'G']]);
    const place = (icao: string) => (icao === 'KTST' ? {x: 10, y: 10} : {x: 200, y: 200, named: true});
    const far = recorder();
    expect(paintTags(far.ctx, tags, place, {color: 'atc', font: 'sans-serif', pxPerNm: ATC_TAG_MIN_PX_PER_NM - 0.01})).toEqual([]);
    expect(far.texts).toEqual([]);
    expect(far.fills).toEqual([]);
    const near = recorder();
    const boxes = paintTags(near.ctx, tags, place, {color: 'atc', font: 'sans-serif', pxPerNm: ATC_TAG_MIN_PX_PER_NM});
    expect(near.texts.map((t) => t.text)).toEqual(['T', 'KOTH G']);
    expect(boxes.map((b) => b.icao)).toEqual(['KTST', 'KOTH']);
  });

  it('starts at the zoom where the map draws every airport', () => {
    expect(detailAt(ATC_TAG_MIN_PX_PER_NM).allAirports).toBe(true);
    expect(detailAt(ATC_TAG_MIN_PX_PER_NM - 0.01).allAirports).toBe(false);
  });
});

describe('arrowHalfAt', () => {
  it('draws the arrows smaller zoomed out below the tags\' zoom, full size from it', () => {
    expect(arrowHalfAt(ATC_TAG_MIN_PX_PER_NM - 0.01)).toBe(5);
    expect(arrowHalfAt(ATC_TAG_MIN_PX_PER_NM)).toBe(6.5);
  });
});

describe('aircraftHitPx', () => {
  it('gives a finger more room than a mouse', () => {
    expect(aircraftHitPx('mouse')).toBe(12);
    expect(aircraftHitPx('touch')).toBe(18);
    expect(aircraftHitPx('pen')).toBe(18);
  });
});

describe('anchorTraffic', () => {
  const hit = (callsign: string, x: number, y: number) => ({aircraft: {callsign, lat: 0, lon: 0, altitudeFt: 0, groundspeedKt: 0, headingDeg: 0}, x, y});
  const hits = [hit('TST1', 100, 200), hit('TST2', 700, 300), hit('TST3', -40, 100)];

  it('follows the aircraft drawn this frame, hanging right on the left half and left on the right half', () => {
    expect(anchorTraffic(hits, 'TST1', 800, 600, 330)).toEqual({x: 100, y: 200, flip: false});
    expect(anchorTraffic(hits, 'TST2', 800, 600, 330)).toEqual({x: 700, y: 300, flip: true});
  });

  it('moves the anchor in on a narrow map so the card stays whole', () => {
    expect(anchorTraffic([hit('TST1', 200, 100)], 'TST1', 375, 600, 310)).toEqual({x: 310, y: 100, flip: true});
    expect(anchorTraffic([hit('TST1', 150, 100)], 'TST1', 375, 600, 310)).toEqual({x: 65, y: 100, flip: false});
  });

  it('is undefined (the card closes) when the callsign is not drawn on screen this frame', () => {
    expect(anchorTraffic(hits, 'TST9', 800, 600, 330)).toBeUndefined();
    expect(anchorTraffic(hits, 'TST3', 800, 600, 330)).toBeUndefined();
  });
});
