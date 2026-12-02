import {describe, expect, it} from 'vitest';
import type {PickedFile} from './resolve.ts';
import {MissingXplaneDataError, missingXplaneFiles, readXplaneCycle, resolveXplaneFolder} from './xplane.ts';

const picked = (...paths: string[]): PickedFile[] => paths.map((path) => ({path, file: new File(['x'], path.split('/').pop()!)}));
const withText = (path: string, text: string): PickedFile => ({path, file: new File([text], path.split('/').pop()!)});

describe('resolveXplaneFolder', () => {
  it('takes Custom Data picked itself', () => {
    const f = resolveXplaneFolder(picked('earth_nav.dat', 'earth_fix.dat', 'airspaces/airspace.txt', '1200 atc data/Earth nav data/atc.dat', 'CIFP/KSFO.dat'));
    expect(f.base).toBe('');
    expect(f.fixDat).toBeDefined();
    expect(f.airspaceTxt).toBeDefined();
    expect(f.atcDat).toBeDefined();
    expect(f.cifp.get('KSFO')).toBeDefined();
  });

  it('finds Custom Data inside the X-Plane 12 folder', () => {
    const f = resolveXplaneFolder(picked('Custom Data/earth_nav.dat', 'Resources/default data/earth_nav.dat'));
    expect(f.base).toBe('Custom Data/');
  });

  it('falls back to default data when Custom Data has no earth_nav.dat', () => {
    const f = resolveXplaneFolder(picked('Custom Data/earth_fix.dat', 'Resources/default data/earth_nav.dat'));
    expect(f.base).toBe('Resources/default data/');
    expect(f.fixDat).toBeUndefined();
  });

  it('never mixes the two: a file missing from the chosen base stays missing', () => {
    const f = resolveXplaneFolder(picked('Custom Data/earth_nav.dat', 'Resources/default data/earth_nav.dat', 'Resources/default data/earth_aptmeta.dat'));
    expect(f.aptmetaDat).toBeUndefined();
    expect(missingXplaneFiles(f)).toContain('earth_aptmeta.dat');
  });

  it('refuses a folder without earth_nav.dat, naming it', () => {
    const files = picked('Charts.bin', 'charts.dbf', 'ctypes.dbf', 'Airports.dbf');
    expect(() => resolveXplaneFolder(files)).toThrow(MissingXplaneDataError);
    expect(() => resolveXplaneFolder(files)).toThrow(/earth_nav\.dat/);
  });

  it('accepts a folder holding both chart and X-Plane files', () => {
    expect(() => resolveXplaneFolder(picked('Charts.bin', 'earth_nav.dat'))).not.toThrow();
  });

  it('matches names ignoring case', () => {
    const f = resolveXplaneFolder(picked('CUSTOM DATA/EARTH_NAV.DAT', 'custom data/Airspaces/AIRSPACE.TXT', 'Custom Data/cifp/ksfo.DAT'));
    expect(f.base).toBe('Custom Data/');
    expect(f.airspaceTxt).toBeDefined();
    expect(f.cifp.get('KSFO')).toBeDefined();
  });

  it('takes CIFP files only directly under the CIFP folder', () => {
    const f = resolveXplaneFolder(picked('earth_nav.dat', 'CIFP/KSFO.dat', 'CIFP/readme.txt', 'CIFP/sub/KOAK.dat'));
    expect([...f.cifp.keys()]).toEqual(['KSFO']);
  });

  it('lists the part-1 files that are missing', () => {
    const f = resolveXplaneFolder(picked('earth_nav.dat', 'earth_fix.dat', 'earth_awy.dat', 'earth_hold.dat', 'earth_msa.dat', 'earth_mora.dat', 'earth_aptmeta.dat'));
    expect(missingXplaneFiles(f)).toEqual(['airspace.txt', 'atc.dat', 'apt.dat']);
  });

  it('finds apt.dat in the X-Plane 12 layout, whatever the case', () => {
    const f = resolveXplaneFolder(picked('Custom Data/earth_nav.dat', 'global scenery/GLOBAL AIRPORTS/Earth Nav Data/APT.DAT'));
    expect(f.aptDat).toBeDefined();
    expect(missingXplaneFiles(f)).not.toContain('apt.dat');
    const fromDefault = resolveXplaneFolder(picked('Resources/default data/earth_nav.dat', 'Global Scenery/Global Airports/Earth nav data/apt.dat'));
    expect(fromDefault.aptDat).toBeDefined();
  });

  it('has no apt.dat when Custom Data itself is picked', () => {
    const f = resolveXplaneFolder(picked('earth_nav.dat', 'Global Scenery/Global Airports/Earth nav data/apt.dat'));
    expect(f.base).toBe('');
    expect(f.aptDat).toBeUndefined();
    expect(missingXplaneFiles(f).at(-1)).toBe('apt.dat');
  });

  it('names the reason in place of apt.dat when the folder carries one', () => {
    const f = {...resolveXplaneFolder(picked('earth_nav.dat')), aptDatMissing: 'not yet'};
    expect(missingXplaneFiles(f).at(-1)).toBe('not yet');
  });
});

describe('readXplaneCycle', () => {
  it('reads the cycle from cycle.json', async () => {
    const f = resolveXplaneFolder([...picked('earth_nav.dat'), withText('cycle.json', '{"cycle": "2611"}')]);
    expect(await readXplaneCycle(f)).toBe('2611');
  });

  it('falls back to cycle_info.txt', async () => {
    const f = resolveXplaneFolder([...picked('earth_nav.dat'), withText('cycle_info.txt', 'Data provider: test\nAIRAC cycle    : 2611\n')]);
    expect(await readXplaneCycle(f)).toBe('2611');
  });

  it('falls back when cycle.json is unreadable or has no cycle', async () => {
    const f = resolveXplaneFolder([...picked('earth_nav.dat'), withText('cycle.json', 'not json'), withText('cycle_info.txt', 'airac 2612')]);
    expect(await readXplaneCycle(f)).toBe('2612');
  });

  it('gives undefined with neither file', async () => {
    expect(await readXplaneCycle(resolveXplaneFolder(picked('earth_nav.dat')))).toBeUndefined();
  });
});
