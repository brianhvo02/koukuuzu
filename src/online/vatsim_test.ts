import {describe, expect, it} from 'vitest';
import {parseVatsim} from './vatsim.ts';

const feed = {
  general: {update_timestamp: '2026-11-20T12:00:30.123456Z'},
  pilots: [
    {cid: 9999999, name: 'SECRET NAME', callsign: 'TST123', server: 'SECRETSRV', pilot_rating: 3, military_rating: 0, latitude: 37.5, longitude: -122.3, altitude: 35000, groundspeed: 450, heading: 270, transponder: '2000',
      flight_plan: {flight_rules: 'I', aircraft_short: 'B738', departure: 'KTST', arrival: 'KNOC', alternate: 'KVFR', altitude: '35000', route: 'DCT'}},
    {cid: 9999999, name: 'SECRET NAME', callsign: 'TST456', latitude: 10, longitude: 20, altitude: 0, groundspeed: 0, heading: null, flight_plan: null},
    {callsign: 'TST789', latitude: 'x', longitude: 20},
    {callsign: 'TST790', latitude: 10},
  ],
  controllers: [2, 3, 4, 5, 6, 1, 0].map((facility) => ({cid: 9999999, name: 'SECRET NAME', callsign: `TST_${facility}`, frequency: '121.400', facility, rating: 5, server: 'SECRETSRV', text_atis: facility === 4 ? ['SECRET NAME on tower', 'line two'] : null})),
  atis: [
    {cid: 9999999, name: 'SECRET NAME', callsign: 'KTST_ATIS', frequency: '118.000', facility: 4, rating: 1, server: 'SECRETSRV', atis_code: 'B', text_atis: ['TST ATIS INFORMATION A', 'WIND CALM']},
    {callsign: 'KNOC_ATIS', frequency: '119.000', facility: 4, atis_code: null, text_atis: ['NOC ATIS INFORMATION C', 'WIND CALM']},
  ],
};

describe('parseVatsim', () => {
  it('parses pilots', () => {
    expect(parseVatsim(feed)!.aircraft[0]).toEqual({callsign: 'TST123', lat: 37.5, lon: -122.3, altitudeFt: 35000, groundspeedKt: 450, headingDeg: 270, squawk: '2000', plan: {type: 'B738', from: 'KTST', to: 'KNOC', alternate: 'KVFR', level: '35000', route: 'DCT', rules: 'IFR'}});
  });
  it("drops members' names, ids and ratings", () => {
    const text = JSON.stringify(parseVatsim(feed));
    for (const s of ['SECRET NAME', '9999999', 'rating', 'server', 'SECRETSRV']) expect(text).not.toContain(s);
  });
  it('maps facilities', () => {
    const snap = parseVatsim(feed)!;
    expect(snap.stations.filter((s) => s.kind !== 'atis').map((s) => s.kind)).toEqual(['del', 'gnd', 'twr', 'app', 'ctr', 'fss']);
    // A controller's info lines are not kept (they often carry the member's name); only an ATIS keeps its text.
    expect(snap.stations.find((s) => s.callsign === 'TST_4')).toEqual({callsign: 'TST_4', kind: 'twr', frequency: '121.400'});
    const atis = snap.stations.filter((s) => s.kind === 'atis');
    expect(atis[0]).toEqual({callsign: 'KTST_ATIS', kind: 'atis', frequency: '118.000', text: 'TST ATIS INFORMATION A WIND CALM', atisLetter: 'B'});
    expect(atis[1]!.atisLetter).toBe('C');
  });
  it('tolerates missing fields', () => {
    const snap = parseVatsim(feed)!;
    expect(snap.aircraft.map((a) => a.callsign)).toEqual(['TST123', 'TST456']);
    expect(snap.aircraft[1]!.headingDeg).toBe(0);
    expect(snap.aircraft[1]!.plan).toBeUndefined();
    expect(parseVatsim('x')).toBeUndefined();
    expect(parseVatsim({})).toBeUndefined();
  });
  it('reads the feed time', () => {
    expect(parseVatsim(feed)!.at).toBe(Date.parse('2026-11-20T12:00:30.123456Z'));
    expect(parseVatsim({...feed, general: {update_timestamp: '2030-01-01T12:00:00.1234567Z'}})!.at).toBe(Date.parse('2030-01-01T12:00:00.123Z'));
    expect(parseVatsim(feed)!.network).toBe('vatsim');
  });
});
