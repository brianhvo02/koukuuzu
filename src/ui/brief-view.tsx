import {useState, type ReactNode} from 'react';
import type {BriefAirport, BriefAlternate, Briefing, Limit, NavlogFix} from '../flightplan/briefing.ts';
import {formatDuration, formatFl, formatQty, formatUtc, httpsUrl, MISSING, navAltitude, overLimit} from './brief-format.ts';
import {briefingSource, sourceText} from './source-text.ts';

interface Props {
  briefing: Briefing;
  /** The ident of the route point being flown to, marked in the nav log. */
  activeIdent?: string;
  /** The Charts/Map/Brief switch, in the bar at the top. */
  switcher?: ReactNode;
}

// SimBrief's printed plan names its images relative to its OFP directory.
const OFP_BASE = 'https://www.simbrief.com/ofp/flightplans/';

function text(v: string | number | undefined): string {
  return v === undefined || v === '' ? MISSING : String(v);
}

function feet(ft?: number): string {
  return ft === undefined ? MISSING : `${Math.round(ft).toLocaleString('en-US')} ft`;
}

/** Local time beside UTC: "2300 (UTC−8)". */
function local(ms: number | undefined, offsetH: number | undefined): string {
  if (ms === undefined || offsetH === undefined) return MISSING;
  const t = formatUtc(ms + offsetH * 3_600_000).slice(0, 4);
  const sign = offsetH < 0 ? '−' : '+';
  return `${t} (UTC${sign}${Math.abs(offsetH)})`;
}

function wind(dir?: number, kt?: number): string {
  if (dir === undefined || kt === undefined) return MISSING;
  return `${String(Math.round(dir)).padStart(3, '0')}/${Math.round(kt)}`;
}

function temp(c?: number): string {
  if (c === undefined) return MISSING;
  return `${c < 0 ? '−' : ''}${Math.abs(Math.round(c))}°`;
}

function num(n?: number): string {
  return n === undefined ? MISSING : Math.round(n).toLocaleString('en-US');
}

/** With its sign, for a deviation or a wind component: "+3", "−5". */
function signed(n: number | undefined, unit: string): string {
  if (n === undefined) return MISSING;
  const r = Math.round(n);
  return `${r < 0 ? '−' : '+'}${Math.abs(r)}${unit}`;
}

/** Degrees as a bearing: 7 → "007°". */
function degrees(n?: number): string {
  return n === undefined ? MISSING : `${String(Math.round(n) % 360).padStart(3, '0')}°`;
}

function nm(n?: number): string {
  return n === undefined ? MISSING : `${num(n)} NM`;
}

function position(lat: number, lon: number): string {
  return `${Math.abs(lat).toFixed(4)}° ${lat < 0 ? 'S' : 'N'} ${Math.abs(lon).toFixed(4)}° ${lon < 0 ? 'W' : 'E'}`;
}

/** A section with its heading, named by it (a region for assistive tech and for tests). */
function Section({id, title, className, children}: {id: string; title: string; className?: string; children: ReactNode}) {
  return (
    <section className={`brief-section${className ? ` ${className}` : ''}`} aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      {children}
    </section>
  );
}

/** A two-column table: what, and how much. A row marked `true` starts a new group. */
function Rows({rows}: {rows: readonly (readonly [string, string, boolean?])[]}) {
  return (
    <div className="brief-table-wrap">
      <table className="brief-table">
        <tbody>
          {rows.map(([label, value, gap], i) => (
            <tr key={`${i}-${label}`} className={gap ? 'brief-break' : undefined}>
              <th scope="row">{label}</th>
              <td className="num">{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Summary({briefing}: {briefing: Briefing}) {
  const {aircraft, basis, source} = briefing;
  const craft = aircraft ? [aircraft.icao, aircraft.name, aircraft.registration].filter(Boolean).join(' · ') : undefined;
  const items: [string, string | undefined][] = [
    ['Aircraft', craft],
    ['Callsign', briefing.callsign],
    ['Source', sourceText(briefingSource(source))],
    ['AIRAC', source.airac],
    ['Fuel model', basis?.fuelModel],
    ['Winds', basis?.windsSource],
    ['Winds run', basis?.windsRun],
    ['Confidence', basis?.confidence],
  ];
  const routeNm = briefing.distances?.routeNm;
  return (
    <header className="brief-summary">
      <h2 className="brief-route">
        {briefing.origin.icao} → {briefing.dest.icao}
      </h2>
      <p className="brief-places">
        {[briefing.origin.name, briefing.dest.name].filter(Boolean).join(' to ')}
        {routeNm !== undefined && <span className="brief-distance"> · {num(routeNm)} NM</span>}
      </p>
      <dl className="brief-facts">
        {items
          .filter(([label, v]) => v !== undefined || label === 'Aircraft' || label === 'Callsign')
          .map(([label, v]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{text(v)}</dd>
            </div>
          ))}
      </dl>
    </header>
  );
}

function Fuel({briefing}: {briefing: Briefing}) {
  const {fuel, units} = briefing;
  const q = (n?: number) => formatQty(n, units);
  const rows: [string, string, boolean?][] = [
    ['Taxi', q(fuel.taxi)],
    ['Trip', q(fuel.trip)],
    ['Contingency', q(fuel.contingency)],
    ['Alternate', q(fuel.alternate)],
    ['Final reserve', q(fuel.finalReserve)],
    ['ETOPS', q(fuel.etops)],
    ['Extra', q(fuel.extra)],
    ...(fuel.extras ?? []).map((e): [string, string] => [e.label, q(e.fuel)]),
    ['Min take-off', q(fuel.minTakeoff)],
    ['Take-off', q(fuel.takeoff)],
    ['Block', q(fuel.block)],
    ['Landing', q(fuel.landing)],
    ['Max tanks', q(fuel.maxTanks), true],
    ['Average flow', fuel.avgFlowPerHour === undefined ? MISSING : `${q(fuel.avgFlowPerHour)}/h`],
  ];
  return (
    <Section id="brief-fuel" title="Fuel">
      <Rows rows={rows} />
    </Section>
  );
}

function Weights({briefing}: {briefing: Briefing}) {
  const {weights, units} = briefing;
  const q = (n?: number) => formatQty(n, units);
  const plain: [string, string][] = [
    ['OEW', q(weights.oew)],
    ['Payload', q(weights.payload)],
    ['Passengers', num(weights.pax ?? briefing.passengers)],
    ['Cargo', q(weights.cargo)],
  ];
  const limits: [string, Limit | undefined][] = [
    ['Zero-fuel weight', weights.zfw],
    ['Take-off weight', weights.tow],
    ['Landing weight', weights.ldw],
  ];
  return (
    <Section id="brief-weights" title="Weights">
      <div className="brief-table-wrap">
        <table className="brief-table">
          <thead>
            <tr>
              <td />
              <th scope="col" className="num">
                Planned
              </th>
              <th scope="col" className="num">
                Max
              </th>
            </tr>
          </thead>
          <tbody>
            {plain.map(([label, value]) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                <td className="num">{value}</td>
                <td />
              </tr>
            ))}
            {limits.map(([label, l]) => {
              const over = overLimit(l);
              return (
                <tr key={label} className={over ? 'over-limit' : undefined}>
                  <th scope="row">{label}</th>
                  <td className="num">
                    {q(l?.planned)}
                    {over && <span className="brief-over"> over</span>}
                  </td>
                  <td className="num">{q(l?.max)}</td>
                </tr>
              );
            })}
            <tr>
              <th scope="row">Ramp</th>
              <td className="num">{q(weights.ramp)}</td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function Times({briefing}: {briefing: Briefing}) {
  const {times} = briefing;
  const o = times.originUtcOffsetH;
  const d = times.destUtcOffsetH;
  const sched = times.sched;
  const clock: [string, number | undefined, number | undefined, number | undefined][] = [
    ['Out', times.out, o, sched?.out],
    ['Off', times.off, o, sched?.off],
    ['On', times.on, d, sched?.on],
    ['In', times.in, d, sched?.in],
  ];
  const spans: [string, number | undefined][] = [
    ['En route', times.enrouteS],
    ['Block', times.blockS],
    ['Taxi out', times.taxiOutS],
    ['Taxi in', times.taxiInS],
    ['Endurance', times.enduranceS],
  ];
  return (
    <Section id="brief-times" title="Times">
      <div className="brief-table-wrap">
        <table className="brief-table">
          <thead>
            <tr>
              <td />
              <th scope="col" className="num">
                UTC
              </th>
              <th scope="col" className="num">
                Local
              </th>
              <th scope="col" className="num">
                Scheduled
              </th>
            </tr>
          </thead>
          <tbody>
            {clock.map(([label, ms, off, at]) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                <td className="num">{formatUtc(ms)}</td>
                <td className="num">{local(ms, off)}</td>
                <td className="num">{formatUtc(at)}</td>
              </tr>
            ))}
            {spans.map(([label, s], i) => (
              <tr key={label} className={i === 0 ? 'brief-break' : undefined}>
                <th scope="row">{label}</th>
                <td className="num">{formatDuration(s)}</td>
                <td />
                <td />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function Cruise({briefing}: {briefing: Briefing}) {
  const {cruise, distances, avgWind} = briefing;
  const steps = cruise.steps.map((s) => `${formatFl(s.fl * 100)} at ${s.at}`).join(' → ');
  const rows: [string, string, boolean?][] = [
    ['Initial level', formatFl(cruise.initialFl === undefined ? undefined : cruise.initialFl * 100)],
    ['Mach', cruise.mach === undefined ? MISSING : cruise.mach.toFixed(2)],
    ['TAS', cruise.tasKt === undefined ? MISSING : `${num(cruise.tasKt)} kt`],
    ['Cost index', text(cruise.costIndex)],
    ['Route distance', nm(distances?.routeNm), true],
    ['Air distance', nm(distances?.airNm)],
    ['Great circle', nm(distances?.gcNm)],
    ['Average wind', wind(avgWind?.dirDeg, avgWind?.speedKt), true],
    ['Wind component', signed(avgWind?.componentKt, ' kt')],
    ['ISA deviation', signed(avgWind?.isaDevC, '°')],
  ];
  return (
    <Section id="brief-cruise" title="Cruise">
      <Rows rows={rows} />
      <p className="brief-steps">
        <span className="brief-label">Steps</span> {steps || MISSING}
      </p>
    </Section>
  );
}

function Navlog({briefing, activeIdent}: {briefing: Briefing; activeIdent?: string}) {
  // A route can name a fix twice; the first is the one marked.
  const active = activeIdent === undefined ? -1 : briefing.navlog.findIndex((f) => f.ident === activeIdent);
  return (
    <Section id="brief-navlog" title="Nav log" className="brief-wide">
      <div className="brief-table-wrap">
        <table className="brief-table brief-navlog">
          <caption>
            Fuel in {briefing.units}; time from take-off.
          </caption>
          <thead>
            <tr>
              <th scope="col">Fix</th>
              <th scope="col">Via</th>
              <th scope="col" className="num">
                Alt
              </th>
              <th scope="col" className="num">
                Wind
              </th>
              <th scope="col" className="num">
                OAT
              </th>
              <th scope="col" className="num">
                GS
              </th>
              <th scope="col" className="num">
                Leg NM
              </th>
              <th scope="col" className="num">
                Time
              </th>
              <th scope="col" className="num">
                Fuel on board
              </th>
            </tr>
          </thead>
          <tbody>
            {briefing.navlog.map((f, i) => (
              <NavRow key={`${i}-${f.ident}`} index={i} fix={f} briefing={briefing} active={i === active} />
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

/** Everything else the log knows about a fix, beyond its row. */
function fixDetails(f: NavlogFix, units: Briefing['units']): [string, string][] {
  const q = (n?: number) => formatQty(n, units);
  return [
    ['Name', text(f.name)],
    ['Position', position(f.lat, f.lon)],
    ['Track true', degrees(f.trackTrue)],
    ['Track mag', degrees(f.trackMag)],
    ['Heading true', degrees(f.headingTrue)],
    ['Heading mag', degrees(f.headingMag)],
    ['IAS', f.iasKt === undefined ? MISSING : `${num(f.iasKt)} kt`],
    ['TAS', f.tasKt === undefined ? MISSING : `${num(f.tasKt)} kt`],
    ['Mach', f.mach === undefined ? MISSING : f.mach.toFixed(2)],
    ['Wind component', signed(f.windComponentKt, ' kt')],
    ['ISA deviation', signed(f.isaDevC, '°')],
    ['Leg time', formatDuration(f.legS)],
    ['Fuel flow', f.fuelFlow === undefined ? MISSING : `${q(f.fuelFlow)}/h`],
    ['Leg fuel', q(f.legFuel)],
    ['Fuel used', q(f.fuelUsed)],
    ['Min fuel on board', q(f.fuelMinOnboard)],
    ['FIR', text(f.fir)],
    ['MORA', feet(f.moraFt)],
    ['Tropopause', feet(f.tropopauseFt)],
    ['Shear', text(f.shear)],
  ];
}

function NavRow({index, fix: f, briefing, active}: {index: number; fix: NavlogFix; briefing: Briefing; active: boolean}) {
  // The rest of the fix's values and the forecast at each level over it, folded away so the log stays scannable.
  const [open, setOpen] = useState(false);
  const aloft = f.windsAloft ?? [];
  const detailsId = `brief-fix-${index}`;
  const marker = f.kind === 'toc' || f.kind === 'tod';
  const cls = [active ? 'active' : '', marker ? 'brief-marker' : ''].filter(Boolean).join(' ') || undefined;
  return (
    <>
      <tr className={cls} aria-current={active ? 'true' : undefined} title={f.name && f.name !== f.ident ? f.name : undefined}>
        <th scope="row">
          {f.ident}
          <button type="button" className="brief-fix-toggle" aria-expanded={open} aria-controls={open ? detailsId : undefined} aria-label={`Details for ${f.ident}`} title="Details" onClick={() => setOpen((o) => !o)}>
            {open ? '▾' : '▸'}
          </button>
        </th>
        <td>{text(f.via)}</td>
        <td className="num">{navAltitude(f, briefing.origin, briefing.dest)}</td>
        <td className="num">{wind(f.windDirDeg, f.windKt)}</td>
        <td className="num">{temp(f.oatC)}</td>
        <td className="num">{num(f.gsKt)}</td>
        <td className="num">{num(f.legNm)}</td>
        <td className="num">{formatDuration(f.totalS)}</td>
        <td className="num">{num(f.fuelPlanOnboard)}</td>
      </tr>
      {open && (
        <tr className="brief-fix-details" id={detailsId}>
          <td colSpan={9}>
            <dl className="brief-fix-facts" aria-label={`Details for ${f.ident}`}>
              {fixDetails(f, briefing.units).map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            {aloft.length > 0 && (
              <table className="brief-table brief-aloft-table" aria-label={`Winds aloft at ${f.ident}`}>
                <thead>
                  <tr>
                    <th scope="col" className="num">
                      Level
                    </th>
                    <th scope="col" className="num">
                      Wind
                    </th>
                    <th scope="col" className="num">
                      OAT
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {aloft.map((w) => (
                    <tr key={w.altitudeFt}>
                      <td className="num">{formatFl(w.altitudeFt)}</td>
                      <td className="num">{wind(w.dirDeg, w.kt)}</td>
                      <td className="num">{temp(w.oatC)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

function Alternate({alt, units}: {alt: BriefAlternate; units: Briefing['units']}) {
  const rows: [string, string][] = [
    ['Runway', text(alt.runway)],
    ['Route', text(alt.route)],
    ['Distance', alt.distanceNm === undefined ? MISSING : `${num(alt.distanceNm)} NM`],
    ['Fuel', formatQty(alt.fuel, units)],
    ['Time', formatDuration(alt.timeS)],
    ['Elevation', feet(alt.elevationFt)],
  ];
  return (
    <div className="brief-alternate">
      <h4>
        {alt.icao}
        {alt.name && <span className="brief-name"> {alt.name}</span>}
      </h4>
      <Rows rows={rows} />
    </div>
  );
}

function Weather({airports}: {airports: BriefAirport[]}) {
  const reports = airports.filter((a) => a.metar || a.taf);
  if (reports.length === 0) return null;
  return (
    <Section id="brief-weather" title="Weather at planning" className="brief-wide">
      {reports.map((a) => (
        <div key={a.icao} className="brief-wx">
          <h4>{a.icao}</h4>
          {a.metar && <pre className="brief-pre">{a.metar}</pre>}
          {a.taf && <pre className="brief-pre">{a.taf}</pre>}
        </div>
      ))}
    </Section>
  );
}

function Ofp({briefing}: {briefing: Briefing}) {
  const doc = briefing.document;
  const html = doc?.html;
  const simbrief = briefing.source.kind === 'simbrief';
  if (html === undefined && !simbrief) return null;
  const pdfUrl = httpsUrl(doc?.pdfUrl);
  const pdf = pdfUrl && (
    <a className="brief-pdf" href={pdfUrl} target="_blank" rel="noreferrer">
      PDF
    </a>
  );
  return (
    <Section id="brief-ofp" title="OFP" className="brief-wide">
      {html === undefined ? (
        <p className="brief-note">The printed plan was too large to keep in this browser. {pdf}</p>
      ) : (
        <>
          <p className="brief-note">{simbrief ? 'SimBrief’s printed plan.' : 'The planner’s printed plan.'} {pdf}</p>
          {/* An empty sandbox: the plan is shown, never run, in an origin of its own. SimBrief's images are relative to its OFP directory. */}
          <iframe className="brief-ofp" title={simbrief ? 'SimBrief OFP' : 'Printed plan'} sandbox="" srcDoc={simbrief ? `<base href="${OFP_BASE}">${html}` : html} />
        </>
      )}
    </Section>
  );
}

/** The briefing laid out as a sheet: summary, fuel, weights, times, cruise, nav log, alternates, weather, ATC plan, OFP. */
export function BriefView({briefing, activeIdent, switcher}: Props) {
  return (
    <main className="chart-view brief-view">
      <div className="view-bar">{switcher}</div>
      <div className="brief-scroll">
        <article className="brief-sheet">
          <Summary briefing={briefing} />
          <div className="brief-grid">
            <Fuel briefing={briefing} />
            <Weights briefing={briefing} />
            <Times briefing={briefing} />
            <Cruise briefing={briefing} />
            <Navlog briefing={briefing} activeIdent={activeIdent} />
            <Section id="brief-alternates" title="Alternates" className="brief-wide">
              {briefing.alternates.length === 0 ? (
                <p className="brief-note">None planned.</p>
              ) : (
                <div className="brief-alternates">
                  {briefing.alternates.map((a, i) => (
                    <Alternate key={`${i}-${a.icao}`} alt={a} units={briefing.units} />
                  ))}
                </div>
              )}
            </Section>
            <Weather airports={[briefing.origin, briefing.dest]} />
            <Section id="brief-atc" title="ATC flight plan" className="brief-wide">
              {briefing.atcFlightPlan ? <pre className="brief-pre">{briefing.atcFlightPlan}</pre> : <p className="brief-note">{MISSING}</p>}
            </Section>
            <Ofp briefing={briefing} />
          </div>
        </article>
      </div>
    </main>
  );
}
