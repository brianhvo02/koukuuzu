// What the map reads and draws at a zoom (CSS px per nautical mile): small things wait until
// there's room for them. The worker uses it to choose what to send, the painter what to label.

export function detailAt(pxPerNm: number) {
  return {
    /** Below this only airports with charts. */
    allAirports: pxPerNm >= 1.5,
    runways: pxPerNm >= 3,
    /** ILS feathers and extended centrelines: from where a 10 NM feather is long enough to read. */
    approaches: pxPerNm >= 4,
    vors: pxPerNm >= 0.4,
    ndbs: pxPerNm >= 2,
    airways: pxPerNm >= 1.5,
    airspace: pxPerNm >= 4,
    waypoints: pxPerNm >= 8,
    holds: pxPerNm >= 8,
    /** Obstacles at least this tall above ground (feet): the tallest first, then shorter ones as there's room. */
    obstacleAgl: pxPerNm >= 30 ? 100 : pxPerNm >= 8 ? 200 : pxPerNm >= 4 ? 400 : pxPerNm >= 2 ? 1000 : Infinity,
  };
}
