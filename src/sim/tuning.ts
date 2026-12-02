// Setting the aircraft's radios and altimeter from the app: what to write, to which of X-Plane's
// datarefs, in the units each one takes. Frequencies go to the standby side, so nothing the pilot is
// listening to or flying on changes until they swap it in themselves. A course and the altimeter have no
// standby side, nor has the transponder code: each is its own tune, never bundled with a frequency, and
// its label says so.

const RADIOS = 'sim/cockpit2/radios/actuators';
const GAUGES = 'sim/cockpit2/gauges/actuators';

/** Which of the aircraft's two radio sets a frequency goes to. */
export type RadioSet = 1 | 2;

export type Tune =
  | {kind: 'com'; radio: RadioSet; mhz: number}
  | {kind: 'nav'; radio: RadioSet; mhz: number}
  /** The course on a NAV radio's indicator, degrees magnetic. It applies at once: there is no standby course. */
  | {kind: 'course'; radio: RadioSet; courseDeg: number}
  | {kind: 'altimeter'; hpa: number}
  /** The transponder code: four digits, each 0 to 7. It applies at once. */
  | {kind: 'squawk'; code: string};

export interface DatarefWrite {
  name: string;
  value: number;
}

/**
 * The writes that carry out a tune. `standard` are X-Plane's own datarefs. Some aircraft keep the same
 * setting in datarefs of their own and overwrite X-Plane's from them; `own` names those, and when the
 * aircraft has every one of them they are written instead.
 */
export interface TuneWrites {
  standard: DatarefWrite[];
  own?: DatarefWrite[];
}

/** A sea-level pressure an altimeter can be set to, hPa. Anything outside is not a QNH and is never written. */
export function isQnh(hpa: number): boolean {
  return Number.isFinite(hpa) && hpa >= 850 && hpa <= 1100;
}

const HPA_PER_INHG = 33.8639;

export function hpaToInHg(hpa: number): number {
  return hpa / HPA_PER_INHG;
}

/** A transponder code as typed, when it is one: four digits, each 0 to 7. */
export function isSquawk(code: string): boolean {
  return /^[0-7]{4}$/.test(code);
}

/** The airband a COM radio tunes: 118.000 to 136.990 MHz. Database frequencies outside it (HF, UHF) are not offered. */
export function isComFrequency(mhz: number): boolean {
  return mhz >= 118 && mhz < 137;
}

/** The band a NAV radio tunes: 108.00 to 117.95 MHz. */
export function isNavFrequency(mhz: number): boolean {
  return mhz >= 108 && mhz < 118;
}

/** As charts write frequencies: 119.1, 128.725, 108.15. */
export function formatMhz(mhz: number): string {
  return String(Math.round(mhz * 1000) / 1000);
}

/**
 * The dataref writes that carry out a tune. COM is in kHz (8.33 spacing), NAV in tens of kHz, the
 * altimeter in inHg on both sides. An altimeter setting that is not a plausible QNH writes nothing.
 */
export function tuneWrites(tune: Tune): TuneWrites {
  switch (tune.kind) {
    case 'com':
      return {standard: [{name: `${RADIOS}/com${tune.radio}_standby_frequency_hz_833`, value: Math.round(tune.mhz * 1000)}]};
    case 'nav':
      return {standard: [{name: `${RADIOS}/nav${tune.radio}_standby_frequency_hz`, value: Math.round(tune.mhz * 100)}]};
    case 'course': {
      // The same selector under its two names: an HSI reads the course, a plain indicator the OBS.
      const value = ((Math.round(tune.courseDeg) % 360) + 360) % 360;
      return {
        standard: [
          {name: `${RADIOS}/nav${tune.radio}_course_deg_mag_pilot`, value},
          {name: `${RADIOS}/nav${tune.radio}_obs_deg_mag_pilot`, value},
        ],
      };
    }
    case 'squawk':
      // The dataref holds the code as the decimal number its digits spell: 0421 is 421.
      return {standard: isSquawk(tune.code) ? [{name: `${RADIOS}/transponder_code`, value: Number(tune.code)}] : []};
    case 'altimeter': {
      if (!isQnh(tune.hpa)) return {standard: []};
      const inHg = Math.round(hpaToInHg(tune.hpa) * 100) / 100;
      return {
        standard: [
          {name: `${GAUGES}/barometer_setting_in_hg_pilot`, value: inHg},
          {name: `${GAUGES}/barometer_setting_in_hg_copilot`, value: inHg},
        ],
        // The Aerobask Falcon 8X sets X-Plane's altimeters from these every frame, so a write to X-Plane's
        // is undone at once. They are in inHg whichever unit the cockpit shows (checked on the aircraft).
        own: [
          {name: 'aerobask/baro/1/presel', value: inHg},
          {name: 'aerobask/baro/2/presel', value: inHg},
        ],
      };
    }
  }
}

const course = (deg: number) => String(((Math.round(deg) % 360) + 360) % 360).padStart(3, '0');

/** What a tune does, in the words its button and its confirmation use: "COM1 standby 119.1". */
export function tuneLabel(tune: Tune): string {
  switch (tune.kind) {
    case 'com':
      return `COM${tune.radio} standby ${formatMhz(tune.mhz)}`;
    case 'nav':
      return `NAV${tune.radio} standby ${formatMhz(tune.mhz)}`;
    case 'course':
      return `NAV${tune.radio} course ${course(tune.courseDeg)}°`;
    case 'altimeter':
      return `altimeter ${Math.round(tune.hpa)} hPa (${hpaToInHg(tune.hpa).toFixed(2)} inHg)`;
    case 'squawk':
      return `squawk ${tune.code}`;
  }
}

/** Whether a tune changes something in use the moment it is set, rather than a standby the pilot swaps in. */
export function actsAtOnce(tune: Tune): boolean {
  return tune.kind === 'course' || tune.kind === 'altimeter' || tune.kind === 'squawk';
}

/** The WebSocket message that sets dataref values (dataref_set_values); the sim answers with a result carrying the same req_id. */
export function setPayload(reqId: number, writes: readonly {id: number; value: number}[]): unknown {
  return {req_id: reqId, type: 'dataref_set_values', params: {datarefs: writes.map(({id, value}) => ({id, value}))}};
}
