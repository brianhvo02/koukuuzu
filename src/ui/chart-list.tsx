import {useEffect, useState, type KeyboardEvent, type ReactNode} from 'react';
import type {ChartGroup, ChartRecord} from '../catalog/catalog.ts';
import {notamValidity, type ChartNotam} from '../catalog/notams.ts';
import {formatPosition, formatVariation} from '../nav/format.ts';
import type {AirportInfo, AirportNotams} from '../worker/api.ts';
import {AirportNotes} from './airport-notes.tsx';
import {TransitionLines} from './airport-meta.tsx';
import {defaultTab, INFO_TAB, orderCategories, tabLabel} from './chart-tabs.ts';
import {actsAtOnce, formatMhz as mhz, isComFrequency, isNavFrequency, isSquawk, tuneLabel, type Tune} from '../sim/tuning.ts';
import {PinIcon} from './pinboard.tsx';
import {RecommendedStar} from './recommended-star.tsx';
import {chartsPinnedFirst, pinKey, type Pin} from './pins.ts';
import {TuneStatus} from './tune-status.tsx';
import type {Tuning} from './use-tuning.ts';

interface Props {
  icao: string;
  /** Airport name and city, under the code. */
  place?: string;
  /** From the navigation database, when the folder has one. */
  info?: AirportInfo | null;
  groups: ChartGroup[];
  selected?: string;
  onOpen: (chart: ChartRecord) => void;
  /** The chart NOTAMs for the airport and its country. */
  notams?: AirportNotams | null;
  /** The airport's weather section, shown first on the Info tab. */
  weather?: ReactNode;
  /** Online ATC (VATSIM) for the airport, right after the weather. */
  onlineAtc?: ReactNode;
  /** The tab shown, whenever it changes (and for a new airport). */
  onTabChange?: (tab: string) => void;
  /** Whether a chart is on the pinboard, and the control that puts it there or takes it off. */
  isPinned?: (chart: ChartRecord) => boolean;
  onTogglePin?: (chart: ChartRecord) => void;
  /** The pinned charts in the order pinned: each tab lists them first. */
  pins?: readonly Pin[];
  /** The approach charts the loaded plan points to, in order: starred, and first after the pinned in the APP tab. */
  recommended?: readonly ChartRecord[];
  /** Given while the sim is connected: the frequencies and ILS then set the aircraft's standby radios. */
  tuning?: Tuning | null;
  /** False without a Jeppesen folder: no chart tabs, only the airport's information. */
  charts?: boolean;
  /** The airport's details from X-Plane, shown when the navigation database has none. */
  meta?: ReactNode;
}

export function ChartList({icao, place, info, groups, selected, onOpen, notams, weather, onlineAtc, onTabChange, isPinned, onTogglePin, pins = [], recommended = [], tuning, charts = true, meta}: Props) {
  const all = groups.flatMap((g) => g.charts);
  const open = all.find((c) => c.fileName === selected);
  const openCategory = groups.find((g) => g.charts.some((c) => c.fileName === selected))?.category;
  // Index numbers the airport's NOTAMs name, to mark those charts in the list.
  const named = new Set(notams?.airport.flatMap((n) => n.charts));

  // One tab for the airport's information, then one per category of chart. A new airport, or a chart
  // opened from elsewhere (the flight strip, a NOTAM), moves to the tab that holds it; otherwise the
  // tab is the viewer's.
  const categories = orderCategories(groups.map((g) => g.category));
  const categoryKey = categories.join('\n');
  const [tab, setTab] = useState(() => defaultTab(categories, openCategory));
  // Adjusted during render (React's pattern for state derived from a changed prop), so the right tab is
  // there on the first paint of a new airport.
  const [shownFor, setShownFor] = useState({icao, categoryKey, selected});
  if (shownFor.icao !== icao || shownFor.categoryKey !== categoryKey) {
    setShownFor({icao, categoryKey, selected});
    setTab(defaultTab(categories, openCategory));
  } else if (shownFor.selected !== selected) {
    setShownFor({icao, categoryKey, selected});
    if (openCategory !== undefined) setTab(openCategory);
  }
  // A chart opened from a NOTAM here stays on the tab the viewer is reading, so it is noted as already shown.
  const openIndex = (indexNo: string) => {
    const chart = all.find((c) => c.indexNo === indexNo);
    if (!chart) return;
    setShownFor({icao, categoryKey, selected: chart.fileName});
    onOpen(chart);
  };
  const current = !charts ? INFO_TAB : tab === INFO_TAB || categories.includes(tab) ? tab : defaultTab(categories, openCategory);
  useEffect(() => {
    onTabChange?.(current);
  }, [current, onTabChange]);
  const group = groups.find((g) => g.category === current);
  const tabs = [INFO_TAB, ...categories];
  // Pinned charts first; in the approaches, the plan's recommended ones next.
  const isApproach = group !== undefined && /approach/i.test(group.category);
  const shown = group ? chartsPinnedFirst(group.charts, pins, isApproach ? recommended : []) : [];
  const starred = new Set(isApproach ? recommended.map(pinKey) : []);
  const hasNotams = Boolean(notams && (notams.airport.length > 0 || notams.country));
  const tabId = (key: string) => `chart-tab-${tabs.indexOf(key)}`;
  // Arrow keys move along the tab bar, as tabs do.
  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = tabs[(tabs.indexOf(current) + step + tabs.length) % tabs.length]!;
    setTab(next);
    e.currentTarget.querySelector<HTMLElement>(`#${tabId(next)}`)?.focus();
  };

  const infoPanel = (
    <>
      {weather}
      {onlineAtc}
      <AirportNotes key={icao} icao={icao} />
      {hasNotams && notams && <Notams notams={notams} openChart={open?.indexNo} hasChart={(i) => all.some((c) => c.indexNo === i)} onOpenIndex={openIndex} />}
      {info ? <AirportDetails info={info} tuning={tuning} /> : meta}
      {charts && groups.length === 0 && <p className="sidebar-empty">No charts for this airport.</p>}
      {!hasNotams && !info && !meta && !weather && (!charts || groups.length > 0) && <p className="sidebar-empty">No airport information in this folder.</p>}
    </>
  );

  if (!charts) {
    return (
      <nav className="chart-list" aria-label={`Airport ${icao}`}>
        <h2>{icao}</h2>
        {place && <p className="airport-place">{place}</p>}
        <div className="chart-tabpanel">{infoPanel}</div>
      </nav>
    );
  }

  return (
    <nav className="chart-list" aria-label={`Charts for ${icao}`}>
      <h2>{icao}</h2>
      {place && <p className="airport-place">{place}</p>}
      <div className="chart-tabs" role="tablist" aria-label="Chart categories" onKeyDown={onTabKey}>
        {tabs.map((key) => {
          const count = key === INFO_TAB ? 0 : (groups.find((g) => g.category === key)?.charts.length ?? 0);
          return (
            <button
              key={key}
              type="button"
              role="tab"
              id={tabId(key)}
              aria-selected={key === current}
              aria-controls="chart-tabpanel"
              tabIndex={key === current ? 0 : -1}
              title={key === INFO_TAB ? 'Airport information and NOTAMs' : `${sentence(key)}: ${count} ${count === 1 ? 'chart' : 'charts'}`}
              onClick={() => setTab(key)}
            >
              {key === INFO_TAB ? 'Info' : tabLabel(key)}
              {key === INFO_TAB && notams && notams.airport.length > 0 && <span className="tab-mark" aria-label={`${notams.airport.length} NOTAMs`} />}
            </button>
          );
        })}
      </div>
      <div className="chart-tabpanel" role="tabpanel" id="chart-tabpanel" aria-labelledby={tabId(current)}>
        {current === INFO_TAB ? (
          infoPanel
        ) : (
          group && (
            <section>
              <h3>{group.category}</h3>
              <ul>
                {shown.map((c) => (
                  <li key={c.fileName} className={onTogglePin ? 'pinnable' : undefined}>
                    <button
                      type="button"
                      className={[c.available ? '' : 'unavailable', c.fileName === selected ? 'selected' : ''].join(' ')}
                      aria-current={c.fileName === selected ? 'true' : undefined}
                      onClick={() => onOpen(c)}
                    >
                      {starred.has(pinKey(c)) && <RecommendedStar />}
                      <span className="index-no">{c.indexNo}</span> {c.procId}
                      {named.has(c.indexNo) && <span className="notam-mark"> NOTAM</span>}
                      {!c.available && <span className="note"> (not in {c.source === 'vfr' ? 'VFRCharts.bin' : 'Charts.bin'})</span>}
                    </button>
                    {onTogglePin && c.available && (
                      <button type="button" className="pin-toggle" aria-pressed={Boolean(isPinned?.(c))} aria-label={`${isPinned?.(c) ? 'Unpin' : 'Pin'} chart ${c.indexNo}`} title={isPinned?.(c) ? 'Unpin' : 'Pin to the bar at the bottom'} onClick={() => onTogglePin(c)}>
                        <PinIcon />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )
        )}
      </div>
    </nav>
  );
}

/** "NOISE ABATEMENT" → "Noise abatement". */
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

const feet = (n: number) => `${n.toLocaleString('en-US')} ft`;
/** "NEW YORK" → "New York", as callsigns are spoken. */
const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s/-])\p{L}/gu, (m) => m.toUpperCase());
/** A value that sets the aircraft's radio when pressed: a standby frequency, or (said in its tooltip) a course, which applies at once. */
export function TuneButton({tune, onTune, children}: {tune: Tune; onTune: (tune: Tune) => void; children: ReactNode}) {
  return (
    <button type="button" className="tune" aria-label={`Set ${tuneLabel(tune)}`} title={actsAtOnce(tune) ? `Set ${tuneLabel(tune)} in the sim. This takes effect at once: a course has no standby.` : `Set ${tuneLabel(tune)} in the sim`} onClick={() => onTune(tune)}>
      {children}
    </button>
  );
}

/** A box for the transponder code given in a clearance, and the button that sets it in the sim. */
function Squawk({onTune}: {onTune: (tune: Tune) => void}) {
  const [code, setCode] = useState('');
  const valid = isSquawk(code);
  return (
    <form
      className="tune-squawk"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onTune({kind: 'squawk', code});
      }}
    >
      <label htmlFor="tune-squawk">Squawk</label>
      {/* Only the digits a transponder has: 0 to 7, four of them. */}
      <input id="tune-squawk" value={code} inputMode="numeric" autoComplete="off" size={4} maxLength={4} placeholder="0000" onChange={(e) => setCode(e.target.value.replace(/[^0-7]/g, '').slice(0, 4))} />
      <button type="submit" className="tune-set" disabled={!valid} title="Sets the transponder code in the sim. This takes effect at once.">
        Set squawk
      </button>
    </form>
  );
}

/** "11,870 × 200 ft, asphalt"; the width, the surface and an unknown (0) length are left out. */
function runwaySize(r: AirportInfo['runways'][number]): string {
  if (r.lengthFt === 0) return r.surface ?? '';
  const size = r.widthFt === 0 ? feet(r.lengthFt) : `${r.lengthFt.toLocaleString('en-US')} × ${feet(r.widthFt)}`;
  return r.surface ? `${size}, ${r.surface}` : size;
}

function AirportDetails({info, tuning}: {info: AirportInfo; tuning?: Tuning | null}) {
  const {airport, runways, cycle} = info;
  const tunable = tuning && (info.frequencies.some((f) => f.mhz.some(isComFrequency)) || info.ils.some((i) => isNavFrequency(i.mhz)));
  return (
    <section className="airport-details" aria-label="Airport details">
      <p>
        Elevation {feet(airport.elevationFt)}
        <br />
        {airport.magneticVariation !== undefined && (
          <>
            Variation {formatVariation(airport.magneticVariation)}
            <br />
          </>
        )}
        {formatPosition(airport.lat, airport.lon)}
      </p>
      {info.transition && <TransitionLines altitudeFt={info.transition.altitudeFt} levelFt={info.transition.levelFt} />}
      {runways.length > 0 && (
        <ul className="runways" aria-label="Runways">
          {runways.map((r) => (
            <li key={r.idents}>
              <span className="runway-ident">{r.idents}</span>
              {runwaySize(r) && ` ${runwaySize(r)}`}
            </li>
          ))}
        </ul>
      )}
      {tuning && (
        <div className="tune-bar">
          {tunable && (
            <fieldset className="tune-radio">
              <legend>Press a frequency to set the standby on</legend>
              {([1, 2] as const).map((n) => (
                <label key={n}>
                  <input type="radio" name="tune-radio" checked={tuning.radio === n} onChange={() => tuning.setRadio(n)} /> COM{n} and NAV{n}
                </label>
              ))}
            </fieldset>
          )}
          <Squawk onTune={tuning.tune} />
          <TuneStatus tuning={tuning} about="radio" />
        </div>
      )}
      {info.frequencies.length > 0 && (
        <ul className="frequencies" aria-label="Frequencies">
          {info.frequencies.map((f) => (
            <li key={`${f.service}-${f.callsign}`}>
              <span className="service">{[titleCase(f.callsign), f.service].filter(Boolean).join(' ')}</span>{' '}
              {f.mhz.map((m, n) => (
                <span key={m}>
                  {n > 0 && ', '}
                  {tuning && isComFrequency(m) ? (
                    <TuneButton tune={{kind: 'com', radio: tuning.radio, mhz: m}} onTune={tuning.tune}>
                      {mhz(m)}
                    </TuneButton>
                  ) : (
                    mhz(m)
                  )}
                </span>
              ))}
            </li>
          ))}
        </ul>
      )}
      {info.ils.length > 0 && (
        <ul className="ils" aria-label="ILS">
          {info.ils.map((i) => (
            <li key={`${i.runway}-${i.ident}`}>
              <span className="runway-ident">{i.runway}</span> {i.ident}{' '}
              {tuning && isNavFrequency(i.mhz) ? (
                <TuneButton tune={{kind: 'nav', radio: tuning.radio, mhz: i.mhz}} onTune={tuning.tune}>
                  {mhz(i.mhz)}
                </TuneButton>
              ) : (
                mhz(i.mhz)
              )}
              , course{' '}
              {tuning ? (
                <TuneButton tune={{kind: 'course', radio: tuning.radio, courseDeg: i.magneticCourse}} onTune={tuning.tune}>
                  {String(Math.round(i.magneticCourse)).padStart(3, '0')}°
                </TuneButton>
              ) : (
                `${String(Math.round(i.magneticCourse)).padStart(3, '0')}°`
              )}
              , glideslope {i.glideslope.toFixed(2)}°
            </li>
          ))}
        </ul>
      )}
      <p className="nav-cycle">
        {info.source === 'xplane' ? `X-Plane navigation data cycle ${cycle.cycle}` : `Navigation data cycle ${cycle.cycle}`}
        {info.fromAptDat && "; airport names and frequencies from X-Plane's global airports"}
      </p>
    </section>
  );
}

function NotamItem({notam, onOpenChart, hasChart, onOpenIndex}: {notam: ChartNotam; onOpenChart: boolean; hasChart: (indexNo: string) => boolean; onOpenIndex: (indexNo: string) => void}) {
  const charts = notam.charts.filter(hasChart);
  return (
    <li className={onOpenChart ? 'on-open-chart' : undefined}>
      <p>{notam.text}</p>
      <p className="notam-meta">
        {[notamValidity(notam), notam.source === 'vfr' ? 'On the VFR charts.' : ''].filter(Boolean).join(' ')}
        {charts.map((c) => (
          <button key={c} type="button" className="notam-chart" aria-label={`Open ${c}`} onClick={() => onOpenIndex(c)}>
            {c}
          </button>
        ))}
      </p>
    </li>
  );
}

function Notams({notams, openChart, hasChart, onOpenIndex}: {notams: AirportNotams; openChart?: string; hasChart: (indexNo: string) => boolean; onOpenIndex: (indexNo: string) => void}) {
  // The open chart's NOTAMs first, and the section open when there are any.
  const onOpen = (n: ChartNotam) => openChart !== undefined && n.charts.includes(openChart);
  const airport = [...notams.airport].sort((a, b) => Number(onOpen(b)) - Number(onOpen(a)));
  const forOpen = airport.filter(onOpen).length;
  const country = notams.country && (
    <ul>
      {notams.country.notams.map((n, i) => (
        <NotamItem key={i} notam={n} onOpenChart={false} hasChart={() => false} onOpenIndex={onOpenIndex} />
      ))}
    </ul>
  );
  // Without NOTAMs of its own the airport shows its country's, under the country's name.
  if (airport.length === 0 && notams.country) {
    return (
      <section className="notams" aria-label="NOTAMs">
        <details>
          <summary>
            NOTAMs: {notams.country.name}, country-wide ({notams.country.notams.length})
          </summary>
          {country}
        </details>
      </section>
    );
  }
  return (
    <section className="notams" aria-label="NOTAMs">
      <details open={forOpen > 0 || undefined}>
        <summary>
          NOTAMs ({notams.airport.length}){forOpen > 0 && <span className="notam-mark">, {forOpen} on the open chart</span>}
        </summary>
        <ul>
          {airport.map((n, i) => (
            <NotamItem key={i} notam={n} onOpenChart={onOpen(n)} hasChart={hasChart} onOpenIndex={onOpenIndex} />
          ))}
        </ul>
        {notams.country && (
          <details className="notams-country">
            <summary>
              {notams.country.name}, country-wide ({notams.country.notams.length})
            </summary>
            {country}
          </details>
        )}
      </details>
    </section>
  );
}
