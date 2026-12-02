import {describe, expect, it} from 'vitest';
import {MissingDataError, resolveDataFolder, type PickedFile} from './resolve.ts';

const file = (path: string): PickedFile => ({path, file: new File(['x'], path.split('/').at(-1)!)});

const tc = ['Charts.bin', 'charts.dbf', 'ctypes.dbf', 'Airports.dbf', 'jeppesen.tfl', 'jeppesen.tls', 'lssdef.tcl', 'VFRCharts.bin'];

function tree(prefix: string, fonts = true): PickedFile[] {
  const files = tc.map((n) => file(`${prefix}TerminalCharts/${n}`));
  if (fonts) files.push(file(`${prefix}Fonts/FONT11.JTF`), file(`${prefix}Fonts/JEPPESEN.TTF`), file(`${prefix}Fonts/readme.txt`));
  files.push(file(`${prefix}Text/notes.txt`));
  return files;
}

describe('resolveDataFolder', () => {
  it('finds files when the Jeppesen folder is picked', () => {
    const folder = resolveDataFolder([file('FliteDeck3/EnrouteData/airport.dat'), ...tree('Common/')]);
    expect(folder.chartsBin.name).toBe('Charts.bin');
    expect(folder.chartsDbf.name).toBe('charts.dbf');
    expect(folder.ctypesDbf.name).toBe('ctypes.dbf');
    expect(folder.airportsDbf.name).toBe('Airports.dbf');
    expect(folder.tfl?.name).toBe('jeppesen.tfl');
    expect(folder.tls?.name).toBe('jeppesen.tls');
    expect(folder.symbols?.name).toBe('lssdef.tcl');
    expect(folder.fonts.map((f) => f.name)).toEqual(['FONT11.JTF', 'JEPPESEN.TTF']);
  });

  it('finds the chart NOTAMs (each table with its memo file) and the country names', () => {
    const extra = ['notams.dbf', 'notams.dbt', 'vfrntms.dbf', 'vfrntms.dbt', 'country.dbf'].map((n) => file(`Common/TerminalCharts/${n}`));
    const folder = resolveDataFolder([...tree('Common/'), ...extra]);
    expect(folder.notams?.map((n) => [n.table.name, n.memo.name, n.source])).toEqual([
      ['notams.dbf', 'notams.dbt', 'terminal'],
      ['vfrntms.dbf', 'vfrntms.dbt', 'vfr'],
    ]);
    expect(folder.countryDbf?.name).toBe('country.dbf');
    // A table without its memo file is left out.
    expect(resolveDataFolder([...tree('Common/'), file('Common/TerminalCharts/notams.dbf')]).notams).toEqual([]);
  });

  it('finds the VFR charts when VFRCharts.bin, vfrchrts.dbf and vfrapts.dbf are all beside the charts', () => {
    const vfr = ['vfrchrts.dbf', 'vfrapts.dbf'].map((n) => file(`Common/TerminalCharts/${n}`));
    const folder = resolveDataFolder([...tree('Common/'), ...vfr]);
    expect(folder.vfr?.chartsBin.name).toBe('VFRCharts.bin');
    expect(folder.vfr?.chartsDbf.name).toBe('vfrchrts.dbf');
    expect(folder.vfr?.airportsDbf.name).toBe('vfrapts.dbf');
  });

  it('leaves the VFR charts out when any of their three files is missing', () => {
    expect(resolveDataFolder(tree('Common/')).vfr).toBeUndefined();
  });

  it('finds every navigation-database cycle: each folder with J3N.xml, Airport.J3N and Runway.J3N', () => {
    const nav = (dir: string) => ['J3N.xml', 'Airport.J3N', 'Runway.J3N'].map((n) => file(`${dir}/${n}`));
    const folder = resolveDataFolder([...tree('Common/'), ...nav('Common/C2E4/Data1/J3N'), ...nav('Common/J3N4'), file('Common/C2E4/Data2/J3N/J3N.xml')]);
    expect(folder.nav?.map((c) => [c.xml.name, c.airport.name, c.runway.name])).toEqual([
      ['J3N.xml', 'Airport.J3N', 'Runway.J3N'],
      ['J3N.xml', 'Airport.J3N', 'Runway.J3N'],
    ]);
    expect(resolveDataFolder(tree('Common/')).nav).toEqual([]);
    const withComm = resolveDataFolder([...tree('Common/'), ...nav('Common/J3N4'), file('Common/J3N4/AirportComm.J3N'), file('Common/J3N4/ILS.J3N'), file('Common/J3N4/LowUseApt.J3N')]);
    expect([withComm.nav[0]?.comm?.name, withComm.nav[0]?.ils?.name, withComm.nav[0]?.lowUse?.name]).toEqual(['AirportComm.J3N', 'ILS.J3N', 'LowUseApt.J3N']);
    expect(resolveDataFolder([...tree('Common/'), ...nav('Common/J3N4'), file('Common/J3N4/GridMORA.J3N')]).nav[0]?.mora?.name).toBe('GridMORA.J3N');
  });

  it('pairs each airspace table with its boundary file, leaving out a table without one', () => {
    const nav = ['J3N.xml', 'Airport.J3N', 'Runway.J3N', 'CtrlArsp.J3N', 'CtrlArsp.J3G', 'SUArsp.J3N'].map((n) => file(`Common/J3N4/${n}`));
    const [cycle] = resolveDataFolder([...tree('Common/'), ...nav]).nav;
    expect(cycle?.airspace.map((a) => [a.table.name, a.boundaries.name])).toEqual([['CtrlArsp.J3N', 'CtrlArsp.J3G']]);
  });

  it('finds files when the Common folder is picked', () => {
    expect(resolveDataFolder(tree('')).chartsBin.name).toBe('Charts.bin');
  });

  it('finds files when the TerminalCharts folder itself is picked', () => {
    const folder = resolveDataFolder(tc.map((n) => file(n)));
    expect(folder.airportsDbf.name).toBe('Airports.dbf');
    expect(folder.fonts).toEqual([]);
  });

  it('matches names case-insensitively', () => {
    const folder = resolveDataFolder(['CHARTS.BIN', 'Charts.DBF', 'CTYPES.dbf', 'airports.dbf'].map((n) => file(`common/terminalcharts/${n}`)));
    expect(folder.chartsBin.name).toBe('CHARTS.BIN');
  });

  it('treats fonts and the .tfl/.tls files as optional', () => {
    const folder = resolveDataFolder(['Charts.bin', 'charts.dbf', 'ctypes.dbf', 'Airports.dbf'].map((n) => file(`TerminalCharts/${n}`)));
    expect(folder.fonts).toEqual([]);
    expect(folder.tfl).toBeUndefined();
    expect(folder.tls).toBeUndefined();
    expect(folder.symbols).toBeUndefined();
  });

  it('names every missing required file', () => {
    const files = ['charts.dbf', 'Airports.dbf'].map((n) => file(`Common/TerminalCharts/${n}`));
    try {
      resolveDataFolder(files);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(MissingDataError);
      expect((err as MissingDataError).missing).toEqual(['Charts.bin', 'ctypes.dbf']);
    }
  });

  it('reports all required files for an unrelated folder', () => {
    expect(() => resolveDataFolder([file('Photos/a.jpg')])).toThrow(MissingDataError);
    try {
      resolveDataFolder([]);
    } catch (err) {
      expect((err as MissingDataError).missing).toEqual(['Charts.bin', 'charts.dbf', 'ctypes.dbf', 'Airports.dbf']);
    }
  });
});
