// The VATSIM switches in the map's corner (traffic and controllers), with what is shown while on.

import {asOfText} from '../online/traffic.ts';
import type {UseOnline} from './use-online.ts';

export const ONLINE_CREDIT = 'Traffic: VATSIM · Sectors: VATSpy Data Project (CC BY-SA 4.0)';

/** The line beside a switch: the count while fresh, `as of hh:mmZ` while old, else loading or unavailable. */
export function onlineLabel(o: Pick<UseOnline, 'status' | 'asOf'>, count: number, what: 'aircraft' | 'controllers'): string {
  if (o.status === 'loading') return 'Loading VATSIM…';
  if (o.status === 'unavailable') return 'VATSIM unavailable';
  if (o.status === 'stale') return o.asOf === undefined ? 'VATSIM unavailable' : asOfText(o.asOf);
  if (o.status === 'ready') return what === 'aircraft' ? `${count} aircraft in view` : `${count} ${count === 1 ? 'controller' : 'controllers'} online`;
  return '';
}

/** The sector data's state while it isn't ready: the controllers can't be counted without it. */
function sectorDataText(mapData: UseOnline['atc']['mapData']): string | undefined {
  return mapData === 'loading' ? 'Loading sector data…' : mapData === 'unavailable' ? 'Sector data unavailable' : undefined;
}

/** The lines beside the switches: old, coming or gone said once for both; a fresh picture counted per switch, controllers only once the sector data is in. */
export function controlLabels(online: Pick<UseOnline, 'status' | 'asOf' | 'stations'> & {traffic: {on: boolean}; atc: Pick<UseOnline['atc'], 'on' | 'mapData'>}, aircraftInView: number): string[] {
  const sectors = online.atc.on ? sectorDataText(online.atc.mapData) : undefined;
  if (online.status !== 'ready') {
    const shared = onlineLabel(online, 0, 'aircraft');
    return [shared, online.atc.mapData === 'unavailable' ? sectors : undefined].filter((l): l is string => Boolean(l));
  }
  const controllers = online.stations.filter((s) => s.kind !== 'atis').length;
  return [online.traffic.on && onlineLabel(online, aircraftInView, 'aircraft'), online.atc.on && (sectors ?? onlineLabel(online, controllers, 'controllers'))].filter((l): l is string => Boolean(l));
}

export function OnlineControl({online, aircraftInView}: {online: UseOnline; aircraftInView: number}) {
  const labels = controlLabels(online, aircraftInView);
  return (
    <div className="map-switch online-control">
      <span className="online-control-name">VATSIM</span>
      <label title="Online aircraft on the VATSIM network, asked for every 15 seconds while the map shows. Off, nothing is asked for.">
        <input type="checkbox" checked={online.traffic.on} onChange={(e) => online.traffic.setOn(e.target.checked)} />
        Traffic
      </label>
      <label title="Online controllers on the VATSIM network: airport tags and centre sectors. Off, nothing is asked for.">
        <input type="checkbox" checked={online.atc.on} onChange={(e) => online.atc.setOn(e.target.checked)} />
        ATC
      </label>
      {labels.length > 0 && <span className="online-label">{labels.join(' · ')}</span>}
    </div>
  );
}
