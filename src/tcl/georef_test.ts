import {describe, expect, it} from 'vitest';
import {angleBytes} from '../../test/fixtures/build.ts';
import {chartToLatLon, decodeGeoref, latLonToChart, onPlate, readAngle, type InfoItem} from './georef.ts';

const angle = angleBytes;
const i32 = (...v: number[]) => [...new Uint8Array(new Int32Array(v).buffer)];
const f32 = (...v: number[]) => [...new Uint8Array(new Float32Array(v).buffer)];
const item = (id: number, bytes: number[]): InfoItem => ({id, bytes: new Uint8Array(bytes)});
const dms = (d: number, m: number, s: number) => Math.sign(d || 1) * (Math.abs(d) + m / 60 + s / 3600);

// The ILS 4L chart at Kennedy: the chart is tangent at the airport, and its plan view runs
// from 40°27'56.9"N 74°02'11.3"W to 40°46'31.9"N 73°30'59.4"W.
const arp = {lat: dms(40, 38, 23.74), lon: -dms(73, 46, 43.29)};
const sw = {lat: dms(40, 27, 56.9), lon: -dms(74, 2, 11.3)};
const ne = {lat: dms(40, 46, 31.9), lon: -dms(73, 30, 59.4)};
const kennedy = [
  // Unit scale, then the left and top of the picture in the y-up units of the items below.
  item(150, f32(2.444, -2484, 3474)),
  item(102, [0x11, 0x01, ...angle(arp.lat), ...angle(arp.lat), ...angle(arp.lon), ...new Array(12).fill(0), ...f32(5)]),
  item(103, [...i32(-2355, -2085, 2395, 1628), ...angle(sw.lat), ...angle(sw.lon), ...angle(ne.lat), ...angle(ne.lon)]),
  // The profile view below the plan view, and the "not to scale" holding inset in it.
  item(104, i32(-2355, -3398, 2395, -2085)),
  item(105, i32(632, 574, 1563, 1628)),
  // The whole picture.
  item(110, i32(-2484, 3474, 2404, -4912)),
];

describe('readAngle', () => {
  it('degrees, minutes, seconds and ten-thousandths, signed by the degrees', () => {
    expect(readAngle(new Uint8Array([0x28, 0x00, 0x26, 0x17, 0xe8, 0x1c]), 0)).toBeCloseTo(dms(40, 38, 23.74), 9);
    expect(readAngle(new Uint8Array([0xb7, 0xff, 0x2e, 0x2b, 0x54, 0x0b]), 0)).toBeCloseTo(-dms(73, 46, 43.29), 9);
    expect(readAngle(new Uint8Array([0xdf, 0xff, 0x38, 0x2e, 0x00, 0x00]), 0)).toBeCloseTo(-dms(33, 56, 46), 9);
    // A real −1°: 1°39'07"S (FOON).
    expect(readAngle(new Uint8Array([0xff, 0xff, 0x27, 0x07, 0x00, 0x00]), 0)).toBeCloseTo(-dms(1, 39, 7), 9);
  });

  it('west of Greenwich or south of the equator by less than a degree: −1 degrees and the rest stored below zero', () => {
    // EGLL 0°27'41"W, EGGW 0°22'06"W, ANYN 0°32'40.92"S, DGLE 0°51'58.61"W.
    expect(readAngle(new Uint8Array([0xff, 0xff, 0xe0, 0xed, 0x00, 0x00]), 0)).toBeCloseTo(-dms(0, 27, 41), 7);
    expect(readAngle(new Uint8Array([0xff, 0xff, 0xdb, 0xcb, 0xf1, 0xd8]), 0)).toBeCloseTo(-dms(0, 22, 6), 7);
    expect(readAngle(new Uint8Array([0xff, 0xff, 0xe5, 0xed, 0xe1, 0xfc]), 0)).toBeCloseTo(-dms(0, 32, 40.92), 7);
    expect(readAngle(new Uint8Array([0xff, 0xff, 0xf8, 0xff, 0xc4, 0xf0]), 0)).toBeCloseTo(-dms(0, 51, 58.61), 7);
    // The minutes can be 0 too: 0°59'26.9"W, the west edge of the LFCY airport diagram.
    expect(readAngle(new Uint8Array([0xff, 0xff, 0x00, 0xdf, 0x18, 0xfc]), 0)).toBeCloseTo(-dms(0, 59, 26.9), 7);
  });

  it('reads back what the fixture writes, either side of 0', () => {
    for (const v of [0.4614, -0.4614, -0.9908, -1.0637, 40.6399, -73.7787, -33.946]) expect(readAngle(new Uint8Array(angleBytes(v)), 0)).toBeCloseTo(v, 7);
  });
});

describe('decodeGeoref', () => {
  const g = decodeGeoref(kennedy)!;

  it('the plan view and the insets in it, in chart units (y down from the top)', () => {
    expect(g.plan.x).toBeCloseTo((-2355 + 2484) / 2.444, 3);
    expect(g.plan.y).toBeCloseTo((3474 - 1628) / 2.444, 3);
    expect(g.plan.x + g.plan.width).toBeCloseTo((2395 + 2484) / 2.444, 3);
    expect(g.plan.y + g.plan.height).toBeCloseTo((3474 + 2085) / 2.444, 3);
    // The holding inset is cut out; the profile view only touches the plan view and the whole picture isn't an inset.
    expect(g.insets).toHaveLength(1);
    expect(g.insets[0]!.y).toBeCloseTo((3474 - 1628) / 2.444, 3);
  });

  it('the plan view corners are where item 103 says', () => {
    const {plan} = g;
    const bottomLeft = chartToLatLon(g, plan.x, plan.y + plan.height);
    const topRight = chartToLatLon(g, plan.x + plan.width, plan.y);
    expect(bottomLeft.lat).toBeCloseTo(sw.lat, 7);
    expect(bottomLeft.lon).toBeCloseTo(sw.lon, 7);
    expect(topRight.lat).toBeCloseTo(ne.lat, 7);
    expect(topRight.lon).toBeCloseTo(ne.lon, 7);
  });

  it("matches the chart's own graticule: 40°30'N and 74°00'W cross where the chart ticks them", () => {
    // Measured on the rendered chart: the 40-30 tick 2.05' above the bottom edge, the 74-00 tick 2.19' east of the left edge.
    const at = latLonToChart(g, 40.5, -74);
    const unitsPerNm = 200 / 2.444;
    expect((g.plan.y + g.plan.height - at.y) / unitsPerNm).toBeCloseTo(2.05, 1);
    expect((at.x - g.plan.x) / unitsPerNm).toBeCloseTo(2.19 * Math.cos((40.5 * Math.PI) / 180), 1);
  });

  it('latLonToChart undoes chartToLatLon', () => {
    const p = chartToLatLon(g, 700, 1500);
    const back = latLonToChart(g, p.lat, p.lon);
    expect(back.x).toBeCloseTo(700, 6);
    expect(back.y).toBeCloseTo(1500, 6);
  });

  it('onPlate: inside the plan view and outside the insets, edges included', () => {
    const {x, y, width, height} = g.plan;
    const inset = g.insets[0]!;
    expect(onPlate(g, x + width / 2, y + height / 2)).toBe(true);
    expect(onPlate(g, x - 1, y + height / 2)).toBe(false);
    expect(onPlate(g, x + width / 2, y + height + 1)).toBe(false);
    expect(onPlate(g, x, y)).toBe(true);
    expect(onPlate(g, x + width, y + height)).toBe(true);
    // An inset only has to be inside the plan view to be excluded from it.
    const inside = {x: inset.x + inset.width / 2, y: inset.y + inset.height / 2};
    expect(onPlate(g, inside.x, inside.y)).toBe(false);
  });

  it('a Lambert chart (type 0x12): origin, central meridian and two standard parallels', () => {
    const lambert = [
      item(150, f32(4, 0, 4000)),
      item(102, [0x12, 0x01, ...new Array(6).fill(0), ...angle(42), ...angle(-dms(87, 55, 0)), ...angle(42.5), ...angle(41.5), ...f32(13)]),
      // 48 NM square: 0.8° of latitude, 1.076° of longitude at 42°N.
      item(103, [...i32(0, 0, 4000, 4000), ...angle(41.6), ...angle(-88.438), ...angle(42.4), ...angle(-87.362)]),
    ];
    const l = decodeGeoref(lambert)!;
    expect(l.projection).toEqual({kind: 'lambert', origin: {lat: 42, lon: -dms(87, 55, 0)}, parallels: [42.5, 41.5]});
    const topRight = chartToLatLon(l, l.plan.x + l.plan.width, l.plan.y);
    expect(topRight.lat).toBeCloseTo(42.4, 7);
    expect(topRight.lon).toBeCloseTo(-87.362, 7);
  });

  it("is undefined when the georeference contradicts itself: the projection's origin far from the plan view, or a plan view far from square", () => {
    // LPAZ 10-3F has its origin at 25°E for a plan view at 25°W.
    const farOrigin = kennedy.map((i) => (i.id === 102 ? item(102, [0x11, 0x01, ...angle(arp.lat), ...angle(arp.lat), ...angle(-arp.lon), ...new Array(12).fill(0), ...f32(5)]) : i));
    expect(decodeGeoref(farOrigin)).toBeUndefined();
    // Corners that make the plan view three times wider on the earth than it is tall.
    const stretched = kennedy.map((i) => (i.id === 103 ? item(103, [...i32(-2355, -2085, 2395, 1628), ...angle(sw.lat), ...angle(sw.lon), ...angle(ne.lat), ...angle(ne.lon + 1)]) : i));
    expect(decodeGeoref(stretched)).toBeUndefined();
  });

  it('is undefined for a chart without a georeference or with a projection not yet understood', () => {
    expect(decodeGeoref(kennedy.filter((i) => i.id !== 103))).toBeUndefined();
    expect(decodeGeoref([])).toBeUndefined();
    expect(decodeGeoref(kennedy.map((i) => (i.id === 102 ? item(102, [0x02, 0x01, ...i.bytes.subarray(2)]) : i)))).toBeUndefined();
  });
});
