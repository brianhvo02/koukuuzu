import type {ParsedPlan} from '../flightplan/fms.ts';
import {bearingDeg, eteSeconds, formatBearing, formatDistanceNm, formatEte} from '../flightplan/next-waypoint.ts';
import {distanceNm} from '../sim/nearest.ts';

interface Props {
  plan: ParsedPlan;
  ownship: {lat: number; lon: number; groundspeedKt: number};
  /** The active route point's index (see useActiveWaypoint). */
  index: number;
}

/** Map readout: the active route waypoint with distance, bearing and time to it. */
export function NextWaypoint({plan, ownship, index}: Props) {
  const wp = plan.points[index];
  if (!wp) return null;
  const dist = distanceNm(ownship, wp);
  const brg = bearingDeg(ownship, wp);
  const ete = eteSeconds(dist, ownship.groundspeedKt);
  return (
    <dl className="next-waypoint" data-testid="next-waypoint">
      <div className="next-wp-ident">
        <dt>Next</dt>
        <dd>{wp.ident}</dd>
      </div>
      <div className="next-wp-field">
        <dt>Distance</dt>
        <dd>{formatDistanceNm(dist)} NM</dd>
      </div>
      <div className="next-wp-field">
        <dt>Bearing, true</dt>
        <dd>{formatBearing(brg)}°</dd>
      </div>
      <div className="next-wp-field">
        <dt>Time</dt>
        <dd>{formatEte(ete)}</dd>
      </div>
    </dl>
  );
}
