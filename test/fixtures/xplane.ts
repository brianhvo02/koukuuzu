// Synthetic X-Plane navigation files for the unit tests, hand-written in each file's layout (no real data).

import {resolveXplaneFolder} from '../../src/folder/xplane.ts';

// Everything sits round a made-up KTST at 37.5N 122.25W.
export const XPLANE_TEXTS: Record<string, string> = {
  'cycle.json': '{"cycle": "2611"}',
  'earth_aptmeta.dat': ['I', '1200 Version - test', '', 'KTST K2 37.4 -122.2 412 C 7001 X 18000 FL180', 'KXPO K2 37.6 -122.1 20 P 2000 X -1 -1', '99'].join('\n'),
  'airspaces/airspace.txt': [
    'AC D', 'AN TEST FIELD', 'AL GND', 'AH 2500 MSL', 'DP 37:25:00 N 122:20:00 W', 'DP 37:35:00 N 122:20:00 W', 'DP 37:35:00 N 122:10:00 W', 'DP 37:25:00 N 122:10:00 W',
    'AC CTR', 'AN TEST CTR', 'AL GND', 'AH 1500 MSL', 'DP 37:28:00 N 122:17:00 W', 'DP 37:32:00 N 122:17:00 W', 'DP 37:32:00 N 122:13:00 W',
    'AC E', 'AN TEST E', 'AL 700 MSL', 'AH 17999 MSL', 'DP 37:00:00 N 123:00:00 W', 'DP 38:00:00 N 123:00:00 W', 'DP 38:00:00 N 122:00:00 W',
    'AC A', 'AN TEST A', 'AL 18000 MSL', 'AH 60000 MSL', 'DP 37:00:00 N 123:00:00 W', 'DP 38:00:00 N 123:00:00 W', 'DP 38:00:00 N 122:00:00 W',
  ].join('\n'),
  '1200 atc data/Earth nav data/atc.dat': [
    'A', '1200', 'ATCFILE', '',
    'CONTROLLER', 'NAME Test Center', 'FACILITY_ID ZTS', 'ROLE ctr', 'FREQ 12780',
    'AIRSPACE_POLYGON_BEGIN 0 60000', 'POINT 37 -123', 'POINT 38 -123', 'POINT 38 -122', 'POINT 37 -122', 'AIRSPACE_POLYGON_END', 'CONTROLLER_END',
    'CONTROLLER', 'NAME Test Tower', 'FACILITY_ID KTST', 'ROLE twr', 'FREQ 11830',
    'AIRSPACE_POLYGON_BEGIN 0 2500', 'POINT 37.4 -122.3', 'POINT 37.6 -122.3', 'POINT 37.6 -122.2', 'AIRSPACE_POLYGON_END', 'CONTROLLER_END',
    '99',
  ].join('\n'),
  'earth_nav.dat': [
    'I', '1150 Version - test', '',
    '3 37.60000000 -122.30000000 100 11350 130 15.000 XTS ENRT K2 XTEST VOR/DME',
    '12 37.60000000 -122.30000000 100 11350 130 0.000 XTS ENRT K2 XTEST VOR/DME',
    '2 37.45000000 -122.40000000 0 350 50 0.000 XN ENRT K2 XNDB NDB',
    '99',
  ].join('\n'),
  'earth_fix.dat': ['I', '1101 Version - test', '', '37.55000000 -122.35000000 XFIXA ENRT K2', '37.40000000 -122.10000000 XFIXB ENRT K2', '99'].join('\n'),
  'earth_awy.dat': ['I', '1100 Version - test', '', 'XFIXA K2 11 XFIXB K2 11 N 1 50 180 V99', '99'].join('\n'),
  'earth_hold.dat': ['I', '1140 Version - test', '', 'XFIXA K2 ENRT 11 90 1.0 0 R 5000 12000 0', '99'].join('\n'),
  'earth_msa.dat': ['I', '1150 Version - test', '', '11 XFIXA K2 KTST M 000 040 25 180 060 25 000 000 0', '11 XFIXB K2 KTST M 000 000 25 000 000 0', '99'].join('\n'),
  'earth_mora.dat': ['I', '1150 Version - test', '', `+37 -123 ${['045', '050', ...Array<string>(28).fill('000')].join(' ')}`, '99'].join('\n'),
};

export const APT_DAT_TEXT = ['I', '1200 Version - test', '', '1 412 0 0 KTST Test Intl', '1302 city Testville', '1302 icao_code KTST', '1302 datum_lat 37.4', '1302 datum_lon -122.2', '100 45.72 1 0 0.25 1 2 1 10 37.5 -122.16 0 0 3 0 1 0 28 37.5 -122.14 0 0 3 0 1 0', '1050 118250 TEST ATIS', '99'].join('\n');

/** A picked X-Plane folder of synthetic texts (plus the earth_nav.dat every folder has); `drop` leaves files out ('apt.dat' too), `replace` swaps texts. */
export function xplaneFolder(options: {drop?: string[]; replace?: Record<string, string>} = {}) {
  const texts = {...XPLANE_TEXTS, ...options.replace};
  const files = Object.entries(texts)
    .filter(([path]) => !options.drop?.includes(path))
    .map(([path, text]) => ({path, file: new File([text], path.split('/').pop()!)}));
  const folder = resolveXplaneFolder(files);
  return options.drop?.includes('apt.dat') ? folder : {...folder, aptDat: new File([APT_DAT_TEXT], 'apt.dat', {lastModified: 1})};
}
