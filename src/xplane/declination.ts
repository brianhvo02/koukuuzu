// The magnetic variation used for X-Plane's holds and MSAs: the World Magnetic Model, today, at the surface.

import {declination} from 'kyouyuu/geo/magnetic';
import type {LatLon} from '../map/projection.ts';

/** Declination at a position today, degrees, east positive; latitude is held just short of the poles, where the model is undefined. */
export function declinationNow(p: LatLon): number {
  return declination(Math.max(-89.9, Math.min(89.9, p.lat)), p.lon);
}
