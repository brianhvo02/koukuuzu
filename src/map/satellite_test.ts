import {describe, expect, it} from 'vitest';
import {blendShare, cloudsCredit, FEATHER_DEG, featherWeight, satellitesFor, cloudsLabel, gibsSlotFallback, GIBS_PROBE_HEADER, limbFade, meteosatTime, satelliteFor, satelliteTileUrl, SATELLITES, seamWeight, subPointAngle, type SatId} from './satellite.ts';
import type {Tile} from './imagery.ts';

// A z6 tile whose centre is at the given longitude, on the equator-ish row (row 32 sits just south of the equator).
function tileAt(lon: number, z = 6, row = 31): Tile {
  const n = 2 ** z;
  return {z, row, col: Math.floor(((lon + 180) / 360) * n)};
}

describe('satelliteFor', () => {
  it('picks the satellite with the nearest sub-point', () => {
    expect(satelliteFor(tileAt(-80))).toBe('goes-east');
    expect(satelliteFor(tileAt(-140))).toBe('goes-west');
    expect(satelliteFor(tileAt(150))).toBe('himawari');
    expect(satelliteFor(tileAt(5))).toBe('mtg');
    expect(satelliteFor(tileAt(60))).toBe('iodc');
  });
  it('handles map world copies', () => {
    const t = tileAt(150);
    expect(satelliteFor({...t, col: t.col + 64})).toBe('himawari');
    expect(satelliteFor({...t, col: t.col - 64})).toBe('himawari');
  });
  it('draws nothing beyond 70 degrees of every sub-point', () => {
    expect(satelliteFor({z: 6, row: 0, col: 10})).toBeUndefined();
  });
});

describe('featherWeight', () => {
  it('is 1 inside a share, 0 outside, and halves at each boundary (halfway between sub-points)', () => {
    expect(featherWeight('mtg', 0)).toBe(1);
    expect(featherWeight('mtg', 100)).toBe(0);
    expect(featherWeight('mtg', 22.75)).toBeCloseTo(0.5, 9);
    expect(featherWeight('iodc', 22.75)).toBeCloseTo(0.5, 9);
    expect(featherWeight('mtg', 22.75 + FEATHER_DEG)).toBe(0);
    expect(featherWeight('mtg', 22.75 - FEATHER_DEG)).toBe(1);
  });
  it('sums to 1 across every boundary, the antimeridian included', () => {
    const pairs = [['goes-west', 'goes-east', -106.2], ['goes-east', 'mtg', -37.6], ['mtg', 'iodc', 22.75], ['iodc', 'himawari', 93.1], ['himawari', 'goes-west', -178.25]] as const;
    for (const [a, b, at] of pairs) {
      for (const d of [-3, -1, 0, 2.5]) {
        const lon = ((at + d + 540) % 360) - 180;
        expect(featherWeight(a, lon) + featherWeight(b, lon)).toBeCloseTo(1, 9);
      }
    }
  });
});

describe('featherWeight with the satellites drawn', () => {
  it('keeps full weight across a boundary whose neighbour is not drawn', () => {
    // 91 E is west of the IODC/Himawari boundary (93.1 E).
    expect(featherWeight('himawari', 91)).toBeLessThan(0.5);
    expect(featherWeight('himawari', 91, ['himawari'])).toBe(1);
    expect(featherWeight('himawari', 91, ['iodc', 'himawari'])).toBe(featherWeight('himawari', 91));
    // Its other boundary still applies while its neighbour there is drawn.
    expect(featherWeight('himawari', -170, ['himawari', 'goes-west'])).toBe(0);
  });
});

describe('satellitesFor', () => {
  it('gives a tile inside a share its satellite alone, and a tile across a boundary both', () => {
    // Zoom 4, row 6 (about 22-41 N): column 4 (112.5-90 W) is GOES-East's; column 8 (0-22.5 E) reaches MTG/IODC's band.
    expect(satellitesFor({z: 4, row: 6, col: 4})).toEqual(['goes-east']);
    expect(satellitesFor({z: 4, row: 6, col: 8}).sort()).toEqual(['iodc', 'mtg']);
    // A world copy's column, normalised.
    expect(satellitesFor({z: 4, row: 6, col: 8 + 16}).sort()).toEqual(['iodc', 'mtg']);
  });
  it('gives a polar tile the satellites that see its nearest point within 70 degrees, and none beyond', () => {
    // Zoom 3, row 1 (66.5-79 N), 45-22.5 W: its centre is beyond every disk, its south-east corner within MTG's.
    expect(satellitesFor({z: 3, row: 1, col: 3})).toContain('mtg');
    expect(satellitesFor({z: 3, row: 0, col: 3})).toEqual([]);
  });
});

describe('times', () => {
  it('meteosatTime is the newest whole hour at least 70 minutes old (an hour with a 10-minute margin)', () => {
    expect(meteosatTime(Date.parse('2030-01-01T05:00:30Z'))).toBe('2030-01-01T03:00:00Z');
    expect(meteosatTime(Date.parse('2030-01-01T05:09:59Z'))).toBe('2030-01-01T03:00:00Z');
    expect(meteosatTime(Date.parse('2030-01-01T05:10:00Z'))).toBe('2030-01-01T04:00:00Z');
    expect(meteosatTime(Date.parse('2030-01-01T05:59:59Z'))).toBe('2030-01-01T04:00:00Z');
    // Across midnight and the year end.
    expect(meteosatTime(Date.parse('2030-01-01T00:30:00Z'))).toBe('2029-12-31T23:00:00Z');
    expect(meteosatTime(Date.parse('2030-01-01T01:05:00Z'))).toBe('2029-12-31T23:00:00Z');
    expect(meteosatTime(Date.parse('2030-01-01T01:10:00Z'))).toBe('2030-01-01T00:00:00Z');
    expect(meteosatTime(Date.parse('2030-01-01T00:09:59Z'))).toBe('2029-12-31T22:00:00Z');
  });
  it('gibsSlotFallback is the newest 10-minute slot at least 60 minutes old', () => {
    expect(gibsSlotFallback(Date.parse('2030-01-01T05:07:00Z'))).toBe('2030-01-01T04:00:00Z');
    expect(gibsSlotFallback(Date.parse('2030-01-01T05:17:00Z'))).toBe('2030-01-01T04:10:00Z');
    expect(gibsSlotFallback(Date.parse('2030-01-01T00:05:00Z'))).toBe('2029-12-31T23:00:00Z');
  });
});

describe('satelliteTileUrl', () => {
  const times = {gibs: '2030-01-01T03:30:00Z', meteosat: '2030-01-01T02:00:00Z'};
  it('builds GIBS WMTS urls', () => {
    expect(satelliteTileUrl({z: 4, row: 5, col: 3}, 'goes-east', times)).toBe('https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/GOES-East_ABI_Band13_Clean_Infrared/default/2030-01-01T03:30:00Z/GoogleMapsCompatible_Level6/4/5/3.png');
    expect(satelliteTileUrl({z: 2, row: 1, col: 0}, 'goes-west', times)).toContain('/GOES-West_ABI_Band13_Clean_Infrared/default/2030-01-01T03:30:00Z/GoogleMapsCompatible_Level6/2/1/0.png');
    expect(satelliteTileUrl({z: 2, row: 1, col: 0}, 'himawari', times)).toContain('/Himawari_AHI_Band13_Clean_Infrared/');
  });
  it('builds EUMETView WMS urls with the tile bounds in metres', () => {
    expect(satelliteTileUrl({z: 1, row: 0, col: 1}, 'mtg', times)).toBe('https://view.eumetsat.int/geoserver/ows?service=WMS&request=GetMap&version=1.3.0&layers=mtg_fd:ir105_hrfi&styles=&crs=EPSG:3857&bbox=0,0,20037508.342789244,20037508.342789244&width=256&height=256&format=image/png&transparent=true&time=2030-01-01T02:00:00Z');
    const iodc = satelliteTileUrl({z: 1, row: 1, col: 0}, 'iodc', times);
    expect(iodc).toContain('layers=msg_iodc:ir108&');
    expect(iodc).toContain('bbox=-20037508.342789244,-20037508.342789244,0,0&');
  });
});

describe('limbFade', () => {
  it('is 1 to 60 degrees from the sub-point, half at 65 and 0 from 70', () => {
    expect(limbFade(0)).toBe(1);
    expect(limbFade(60)).toBe(1);
    expect(limbFade(65)).toBeCloseTo(0.5, 9);
    expect(limbFade(70)).toBe(0);
    expect(limbFade(85)).toBe(0);
    expect(limbFade(180)).toBe(0);
  });
  it('fades the edge of Himawari\'s view over eastern Siberia, which a fade by latitude alone left nearly full', () => {
    // 65 N 160 E is about 66.5 degrees from Himawari's sub-point (140.7 E).
    expect(subPointAngle('himawari', 160, 65)).toBeCloseTo(66.5, 0);
    expect(limbFade(subPointAngle('himawari', 160, 65))).toBeLessThan(0.4);
    expect(seamWeight('himawari', 160, 65)).toBeLessThan(0.4);
    // 59 N 175 E: within 60 degrees of latitude (full by latitude alone), 65 degrees from the sub-point; 66 N 178 E: beyond 70.
    expect(seamWeight('himawari', 175, 59)).toBeLessThan(0.6);
    expect(seamWeight('himawari', 178, 66)).toBe(0);
  });
  it('measures the angle the short way round, in any world copy', () => {
    expect(subPointAngle('himawari', 140.7, 0)).toBeCloseTo(0, 9);
    expect(subPointAngle('goes-west', 170, 0)).toBeCloseTo(52.8, 9);
    expect(subPointAngle('goes-west', 170 - 360, 0)).toBeCloseTo(52.8, 9);
    expect(subPointAngle('mtg', 0, -65)).toBeCloseTo(65, 9);
  });
});

describe('seamWeight', () => {
  const sats = ['goes-east', 'goes-west', 'himawari', 'mtg', 'iodc'] as const satisfies readonly SatId[];
  it('draws nothing more than 70 degrees from the sub-point of the satellite it comes from, the poles included', () => {
    for (let lat = -88; lat <= 88; lat += 4) {
      for (let lon = -180; lon < 180; lon += 1.5) {
        for (const sat of sats) if (subPointAngle(sat, lon, lat) >= 70) expect(seamWeight(sat, lon, lat)).toBe(0);
      }
    }
  });
  it('fills in a seam from the satellite still within 60 degrees where the other has begun to fade', () => {
    // 26 E 57 N, in the MTG/IODC band (18.75-26.75 E) on IODC's side: IODC is 59 degrees away, MTG 60.7 (faded).
    expect(limbFade(subPointAngle('iodc', 26, 57))).toBe(1);
    expect(limbFade(subPointAngle('mtg', 26, 57))).toBeLessThan(1);
    expect(seamWeight('mtg', 26, 57) + seamWeight('iodc', 26, 57)).toBeCloseTo(1, 9);
    // MTG's share shrinks below its plain feather weight, IODC's grows above.
    expect(seamWeight('mtg', 26, 57)).toBeLessThan(featherWeight('mtg', 26));
    expect(seamWeight('iodc', 26, 57)).toBeGreaterThan(featherWeight('iodc', 26));
  });
  it('sums to the fade of the nearer satellite across every seam, matching each satellite alone at the band edges', () => {
    const pairs = [['goes-west', 'goes-east', -106.2], ['goes-east', 'mtg', -37.6], ['mtg', 'iodc', 22.75], ['iodc', 'himawari', 93.1], ['himawari', 'goes-west', -178.25]] as const;
    for (const [a, b, at] of pairs) {
      for (let lat = -72; lat <= 72; lat += 3) {
        for (const d of [-FEATHER_DEG, -3, -1, 0, 2.5, FEATHER_DEG]) {
          const lon = ((at + d + 540) % 360) - 180;
          const nearer = Math.max(limbFade(subPointAngle(a, lon, lat)), limbFade(subPointAngle(b, lon, lat)));
          expect(seamWeight(a, lon, lat) + seamWeight(b, lon, lat)).toBeCloseTo(nearer, 9);
        }
        const [west, east] = [((at - FEATHER_DEG + 540) % 360) - 180, ((at + FEATHER_DEG + 540) % 360) - 180];
        expect(seamWeight(a, west, lat)).toBeCloseTo(limbFade(subPointAngle(a, west, lat)), 9);
        expect(seamWeight(b, west, lat)).toBe(0);
        expect(seamWeight(b, east, lat)).toBeCloseTo(limbFade(subPointAngle(b, east, lat)), 9);
        expect(seamWeight(a, east, lat)).toBe(0);
      }
    }
  });
  it('changes smoothly: no step between neighbouring pixels anywhere at zoom 6', () => {
    // A zoom-6 pixel is 0.022 degrees of longitude: across the whole fade band the weight moves less than 1/255 a pixel.
    const step = 360 / 2 ** 6 / 256;
    for (const sat of sats) {
      for (let lat = 50; lat <= 75; lat += 0.5) {
        for (let lon = -180; lon < 180; lon += 0.25) expect(Math.abs(seamWeight(sat, lon + step, lat) - seamWeight(sat, lon, lat))).toBeLessThan(1 / 255);
      }
    }
  });
  it('keeps the feather rule for a satellite not drawn: its neighbour takes the whole weight', () => {
    // 91 E 20 N, west of the IODC/Himawari boundary (93.1 E): Himawari alone when IODC is not drawn.
    expect(seamWeight('himawari', 91, 20, ['himawari'])).toBeCloseTo(limbFade(subPointAngle('himawari', 91, 20)), 9);
    expect(seamWeight('himawari', 91, 20)).toBeLessThan(0.5);
  });
});

describe('the weights across tile edges', () => {
  const sats = ['goes-east', 'goes-west', 'himawari', 'mtg', 'iodc'] as const satisfies readonly SatId[];
  const edgeLat = (z: number, r: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * r) / 2 ** z))) * 180) / Math.PI;
  /** A satellite's weight at a point as a tile draws it: by the tile's own satellites, nothing if it is not one of them. */
  const asDrawn = (sat: SatId, lon: number, lat: number, drawn: readonly SatId[]) => (drawn.includes(sat) ? seamWeight(sat, lon, lat, drawn) : 0);

  it('agree along every edge two neighbouring tiles share, zoom 2 to 5, the antimeridian included', () => {
    let worst = 0;
    for (const z of [2, 3, 4, 5]) {
      const n = 2 ** z;
      for (let row = 0; row < n; row++) {
        for (let col = 0; col < n; col++) {
          const here = satellitesFor({z, row, col});
          const west = (col / n) * 360 - 180;
          if (row + 1 < n) {
            const below = satellitesFor({z, row: row + 1, col});
            const lat = edgeLat(z, row + 1);
            for (let k = 0; k <= 32; k++) {
              const lon = west + (k / 32) * (360 / n);
              for (const sat of sats) worst = Math.max(worst, Math.abs(asDrawn(sat, lon, lat, here) - asDrawn(sat, lon, lat, below)));
            }
          }
          const east = satellitesFor({z, row, col: (col + 1) % n});
          const lon = ((((col + 1) / n) * 360 + 360) % 360) - 180;
          const [north, south] = [edgeLat(z, row), edgeLat(z, row + 1)];
          for (let k = 0; k <= 32; k++) {
            const lat = north + ((south - north) * k) / 32;
            for (const sat of sats) worst = Math.max(worst, Math.abs(asDrawn(sat, lon, lat, here) - asDrawn(sat, lon, lat, east)));
          }
        }
      }
    }
    expect(worst).toBeLessThan(1e-9);
  });

  it('agree between a tile and its parent, as when a parent stands in or a zoom-6 parent is cropped', () => {
    let worst = 0;
    for (const z of [3, 4, 5, 6]) {
      const n = 2 ** z;
      for (let row = 0; row < n; row++) {
        for (let col = 0; col < n; col++) {
          const child = satellitesFor({z, row, col});
          const parent = satellitesFor({z: z - 1, row: row >> 1, col: col >> 1});
          const west = (col / n) * 360 - 180;
          const [north, south] = [edgeLat(z, row), edgeLat(z, row + 1)];
          for (let i = 0; i <= 4; i++) {
            for (let j = 0; j <= 4; j++) {
              const [lon, lat] = [west + (i / 4) * (360 / n), north + ((south - north) * j) / 4];
              for (const sat of sats) worst = Math.max(worst, Math.abs(asDrawn(sat, lon, lat, child) - asDrawn(sat, lon, lat, parent)));
            }
          }
        }
      }
    }
    expect(worst).toBeLessThan(1e-9);
  });
});

describe('blendShare', () => {
  it('gives each satellite of a three-way tile at most 1, together the largest fade, and nothing to one past 70 degrees', () => {
    // Zoom 2, 180-90 W and the equator to 66.5 N: GOES-East and GOES-West share it, and Himawari's band (west of 178.25 W)
    // reaches its west edge.
    const tile = {z: 2, row: 1, col: 0};
    const drawn = satellitesFor(tile);
    expect(drawn.sort()).toEqual(['goes-east', 'goes-west', 'himawari']);
    let blended = 0;
    for (let lat = 0; lat <= 66; lat += 3) {
      for (let lon = -180; lon <= -90; lon += 0.5) {
        const parts = drawn.map((id) => ({weight: featherWeight(id, lon, drawn), fade: limbFade(subPointAngle(id, lon, lat))}));
        const shares = drawn.map((_, i) => blendShare(i, parts));
        const most = Math.max(0, ...parts.filter((p) => p.weight > 0).map((p) => p.fade));
        for (const share of shares) expect(share).toBeLessThanOrEqual(1);
        expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(most, 9);
        drawn.forEach((id, i) => {
          if (subPointAngle(id, lon, lat) >= 70) expect(shares[i]).toBe(0);
        });
        if (parts.filter((p) => p.weight > 0).length > 1) blended++;
      }
    }
    expect(blended).toBeGreaterThan(0);
    // Three weighted at once, one of them past 70 degrees: the other two split the larger fade between them.
    const parts = [{weight: 0.25, fade: 1}, {weight: 0.5, fade: 0.4}, {weight: 0.25, fade: 0}];
    const shares = [0, 1, 2].map((i) => blendShare(i, parts));
    expect(shares[0]).toBeCloseTo((0.25 / 0.45) * 1, 9);
    expect(shares[1]).toBeCloseTo((0.2 / 0.45) * 1, 9);
    expect(shares[2]).toBe(0);
    // Nothing weighted, or every weighted fade gone: no share.
    expect(blendShare(0, [{weight: 0, fade: 1}])).toBe(0);
    expect(blendShare(0, [{weight: 1, fade: 0}, {weight: 0.5, fade: 0}])).toBe(0);
  });
});

describe('the seams', () => {
  it('give the satellite on each side of a seam, across its feather band, the nearer sub-point, so its fade is the larger', () => {
    // blendShare meets each satellite's own fade at the band's edges only if the satellite whose share it is there is
    // the nearer one (sub-points on the equator, so nearer in longitude is nearer at every latitude). A change to the
    // sub-points or FEATHER_DEG that breaks this breaks the seams' continuity.
    const sats = Object.keys(SATELLITES) as SatId[];
    const dist = (sat: SatId, lon: number) => Math.abs(((((lon - SATELLITES[sat].lon) % 360) + 540) % 360) - 180);
    const seams = new Set<string>();
    for (let lon = -180; lon < 180; lon += 0.05) {
      const weighted = sats.filter((id) => featherWeight(id, lon) > 0);
      expect(weighted.length).toBeGreaterThanOrEqual(1);
      expect(weighted.length).toBeLessThanOrEqual(2);
      if (weighted.length < 2) continue;
      const [a, b] = weighted as [SatId, SatId];
      seams.add([a, b].sort().join('/'));
      const [wa, wb] = [featherWeight(a, lon), featherWeight(b, lon)];
      if (Math.abs(wa - wb) < 1e-9) continue;
      const [mine, other] = wa > wb ? [a, b] : [b, a];
      expect(dist(mine, lon)).toBeLessThan(dist(other, lon));
      for (const lat of [0, 30, 55, 62, 66, 69]) expect(limbFade(subPointAngle(mine, lon, lat))).toBeGreaterThanOrEqual(limbFade(subPointAngle(other, lon, lat)));
    }
    expect(seams.size).toBe(5);
  });
});

describe('texts', () => {
  it('builds the label', () => {
    expect(cloudsLabel({gibs: '2030-01-01T03:30:00Z', meteosat: '2030-01-01T02:00:00Z'}, true)).toBe('IR 03:30Z · Meteosat 02:00Z');
    expect(cloudsLabel({gibs: '2030-01-01T03:30:00Z', meteosat: '2030-01-01T02:00:00Z'}, false)).toBe('IR 03:30Z');
    expect(cloudsLabel({meteosat: '2030-01-01T02:00:00Z'}, true)).toBe('Meteosat 02:00Z');
    expect(cloudsLabel({}, false)).toBe('');
  });
  it('builds the credit with the Meteosat year', () => {
    expect(cloudsCredit('2030-01-01T02:00:00Z')).toBe('Satellite: NASA GIBS (GOES, Himawari) · Contains modified EUMETSAT Meteosat data 2030');
    expect(cloudsCredit()).toBe('Satellite: NASA GIBS (GOES, Himawari)');
  });
  it('names the probe header', () => {
    expect(GIBS_PROBE_HEADER).toBe('layer-time-actual');
  });
});
