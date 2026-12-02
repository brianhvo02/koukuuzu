import type {StationKind} from '../online/model.ts';
import {coversAirport, type PlacedStation} from '../online/vatspy.ts';
import {formatMhz, isComFrequency} from '../sim/tuning.ts';
import {TuneButton} from './chart-list.tsx';
import type {UseOnline} from './use-online.ts';
import type {Tuning} from './use-tuning.ts';

const ORDER: StationKind[] = ['atis', 'del', 'gnd', 'twr', 'app'];

/** The airport's controllers: ATIS, DEL, GND, TWR, APP, then each centre or FSS whose sectors lie over the airport's VATSpy position. */
export function atcRows(stations: readonly PlacedStation[], icao: string, airport?: {lat: number; lon: number; fir: string}): PlacedStation[] {
  const here = stations.filter((s) => s.airport === icao && ORDER.includes(s.kind)).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  const over = airport ? stations.filter((s) => coversAirport(s, airport)) : [];
  return [...here, ...over];
}

/** What the list says when it has no rows: the feed's state first, then the sector data's, else nobody is on. */
export function atcEmptyNote(o: Pick<UseOnline, 'status'> & {atc: Pick<UseOnline['atc'], 'mapData'>}): string {
  if (o.status === 'loading') return 'Loading controllers.';
  if (o.status === 'unavailable') return 'VATSIM unavailable.';
  if (o.atc.mapData === 'loading') return 'Loading sector data…';
  if (o.atc.mapData === 'unavailable') return 'Sector data unavailable.';
  return 'No controllers online here.';
}

export function OnlineAtc({icao, online, tuning}: {icao: string; online: UseOnline; tuning?: Tuning | null}) {
  if (!online.atc.on) {
    return (
      <section className="online-atc" aria-label="Online ATC (VATSIM)">
        <h3>Online ATC (VATSIM)</h3>
        <p className="online-atc-note">Switch on VATSIM ATC on the map to see online controllers.</p>
      </section>
    );
  }
  const rows = atcRows(online.stations, icao, online.airportOf(icao));
  return (
    <section className="online-atc" aria-label="Online ATC (VATSIM)">
      <h3>Online ATC (VATSIM)</h3>
      {rows.length === 0 ? (
        <p className="online-atc-note">{atcEmptyNote(online)}</p>
      ) : (
        <ul>
          {rows.map((s) => {
            const m = Number(s.frequency);
            return (
              <li key={s.callsign}>
                <span className="service">{s.callsign}</span>
                {s.kind === 'atis' && s.atisLetter && <> information {s.atisLetter}</>}{' '}
                {tuning && isComFrequency(m) ? (
                  <TuneButton tune={{kind: 'com', radio: tuning.radio, mhz: m}} onTune={tuning.tune}>
                    {formatMhz(m)}
                  </TuneButton>
                ) : (
                  s.frequency
                )}
                {s.kind === 'atis' && s.text && (
                  <details>
                    <summary>ATIS text</summary>
                    <p>{s.text}</p>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
