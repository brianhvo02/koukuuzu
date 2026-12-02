// The Info tab's weather: an opt-in switch, then the airport's METAR and TAF as issued and the wind's
// components on each runway end, best headwind first.

import {ageText, runwayWinds, tafLines} from '../wx/airport-wx.ts';
import {atisTitle} from '../wx/atis.ts';
import type {RunwayPair} from '../nav/airport.ts';
import type {UseAirportWx} from './use-airport-wx.ts';

import type {SimWeather} from '../sim/sim-weather.ts';
import {isQnh, tuneLabel, type Tune} from '../sim/tuning.ts';
import {TuneStatus} from './tune-status.tsx';
import type {Tuning} from './use-tuning.ts';

const kt = (n: number) => `${Math.round(Math.abs(n))} kt`;
const deg = (n: number) => `${String(Math.round(n) % 360).padStart(3, '0')}°`;

/** The sim's weather at the aircraft as label and value rows. */
function simRows(sim: SimWeather): [string, string][] {
  // No surface wind from the sim (high up, with no surface layer reported): say so rather than show the wind aloft.
  const rows: [string, string][] = [['Wind', !sim.wind ? 'Not reported at this height' : sim.wind.kt < 0.5 ? 'Calm' : `${deg(sim.wind.dirDeg)} true at ${kt(sim.wind.kt)}`]];
  if (sim.visibilitySm !== undefined) rows.push(['Visibility', sim.visibilitySm >= 10 ? '10 SM or more' : `${sim.visibilitySm.toFixed(sim.visibilitySm < 3 ? 1 : 0)} SM`]);
  if (sim.tempC !== undefined) rows.push(['Temperature', `${Math.round(sim.tempC)} °C${sim.dewC !== undefined ? `, dewpoint ${Math.round(sim.dewC)} °C` : ''}`]);
  if (sim.qnhHpa !== undefined) rows.push(['QNH', `${Math.round(sim.qnhHpa)} hPa (${(sim.qnhHpa / 33.8639).toFixed(2)} inHg)`]);
  rows.push(['Clouds', sim.clouds.length ? sim.clouds.map((c) => `${c.cover} ${(Math.round(c.baseFtMsl / 100) * 100).toLocaleString('en-US')} ft`).join(', ') : 'None']);
  return rows;
}

/**
 * `sim` is the simulator's weather under the aircraft, given only while the aircraft is at this airport.
 * When it has a surface wind, that drives the runway table, since it is the wind that will be flown in;
 * otherwise the METAR's does.
 */
export function AirportWeather({weather, runways, sim, tuning, now = Date.now()}: {weather: UseAirportWx; runways?: readonly RunwayPair[]; sim?: SimWeather | null; tuning?: Tuning | null; now?: number}) {
  const {on, setOn, status, wx, atis, refresh} = weather;
  const ends = runways?.flatMap((r) => r.ends) ?? [];
  const simWind = sim?.wind;
  const wind = simWind ? {dirDeg: simWind.dirDeg, speedKt: simWind.kt < 0.5 ? 0 : simWind.kt} : wx?.wind;
  const winds = runwayWinds(ends, wind);
  const source = simWind ? 'the sim' : 'the METAR';
  // The altimeter can be set from the airport's QNH. The sim's own pressure here comes first, as with the wind: it is
  // the air the aircraft is in, and the real-world METAR differs from it unless the sim runs live weather. The button
  // names its source either way.
  const simQnh = sim?.qnhHpa !== undefined && isQnh(sim.qnhHpa) ? sim.qnhHpa : undefined;
  const metarQnh = status === 'ready' && wx?.qnhHpa !== undefined && isQnh(wx.qnhHpa) ? wx.qnhHpa : undefined;
  const qnh = simQnh ?? metarQnh;
  const qnhSource = simQnh !== undefined ? 'the sim' : 'the METAR';
  const altimeter: Tune | null = tuning && qnh !== undefined ? {kind: 'altimeter', hpa: qnh} : null;
  return (
    <section className="airport-weather" aria-label="Weather">
      {sim && (
        <div className="wx-sim">
          <p className="wx-title">In the sim, under the aircraft</p>
          <dl>
            {simRows(sim).map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      <div className="airport-weather-head">
        <label title="Looks up this airport's METAR and TAF from NOAA, through this site, and its ATIS from atis.info where it has a digital one. Off, nothing is asked for.">
          <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} /> METAR and TAF
        </label>
        {on && wx?.category && <span className={`wx-category wx-${wx.category.toLowerCase()}`}>{wx.category}</span>}
        {on && status !== 'off' && status !== 'loading' && (
          <button type="button" className="wx-refresh" onClick={refresh}>
            Refresh
          </button>
        )}
      </div>
      {atis.map((a) => (
        <div key={a.type} className="wx-atis">
          <p className="wx-title">{atisTitle(a)}</p>
          <p className="wx-raw">{a.text}</p>
        </div>
      ))}
      {status === 'loading' && <p className="note">Loading weather…</p>}
      {status === 'none' && <p className="note">No weather report for this airport.</p>}
      {status === 'unavailable' && <p className="caution">Weather couldn't be loaded. Check the connection, then Refresh.</p>}
      {status === 'ready' && wx && (
        <>
          <p className="wx-raw wx-metar">{wx.metar}</p>
          <p className="note">Observed {ageText(wx.observedMs, now)}</p>
        </>
      )}
      {tuning && altimeter && (
        <div className="tune-bar">
          <button
            type="button"
            className="tune-altimeter"
            title={simQnh !== undefined ? 'Sets both altimeters at once, to the pressure in the sim at this airport.' : 'Sets both altimeters at once, to the real-world METAR. The sim may have a different pressure unless it runs live weather.'}
            onClick={() => tuning.tune(altimeter)}
          >
            Set {tuneLabel(altimeter)}, from {qnhSource}
          </button>
          <TuneStatus tuning={tuning} about="altimeter" control={false} />
        </div>
      )}
      {winds.length > 0 && (
        <table className="wx-runways" aria-label="Wind on each runway">
          <caption>Runway wind, from {source}</caption>
          <tbody>
            {winds.map((w, i) => (
              <tr key={w.ident} className={i === 0 ? 'best' : undefined}>
                <th scope="row">{w.ident}</th>
                <td>{Math.round(Math.abs(w.headKt)) === 0 ? 'no headwind' : `${kt(w.headKt)} ${w.headKt >= 0 ? 'headwind' : 'tailwind'}`}</td>
                <td>{w.from === 'none' ? 'no crosswind' : `${kt(w.crossKt)} from ${w.from}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {wind && winds.length === 0 && ends.length > 0 && <p className="note">{wind.dirDeg === 'VRB' ? 'Wind variable, so no runway components.' : `Calm, from ${source}: no runway components.`}</p>}
      {status === 'ready' && wx?.taf && (
        <p className="wx-raw wx-taf">
          {tafLines(wx.taf).map((line) => (
            <span key={line}>{line}</span>
          ))}
        </p>
      )}
    </section>
  );
}
