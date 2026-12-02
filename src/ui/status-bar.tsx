import type {AirportIndexStatus} from '../worker/api.ts';

interface Props {
  ident?: string;
  unknownRecords: number;
  debugUnknown: boolean;
  onToggleUnknown: () => void;
  missingFonts: boolean;
  /** Faces this chart uses whose font file didn't load. */
  fallbackFaces: readonly string[];
  /** jeppesen.tls missing or unreadable: dashed, dotted and hatched styles are drawn solid or left out. */
  missingLineStyles: boolean;
  /** lssdef.tcl missing or unreadable: symbol-styled lines are drawn as plain lines. */
  missingSymbols: boolean;
  /** Shown as a picker when the file holds more than one picture. */
  picture?: number;
  pictureCount?: number;
  onPicture: (picture: number) => void;
  /** The chart has records its file marks hidden; the toggle shows them. */
  hasHidden: boolean;
  showHidden: boolean;
  onToggleHidden: () => void;
  /** False without a Jeppesen folder: nothing is said about charts. */
  charts?: boolean;
  /** The open X-Plane folder's AIRAC cycle, and the part-1 files it lacks. */
  xplane?: {cycle?: string; missing: readonly string[]; cifpPermissionLost?: boolean};
  /** Where the apt.dat airport index stands. */
  airportIndex?: AirportIndexStatus;
  /** A line about the flight plan: a `?plan=` link held for the X-Plane folder. */
  planNote?: string;
  /** A flight plan error, said here while the flight plan controls are hidden. */
  planError?: string;
  /** A folder that could not be opened or changed. */
  folderError?: string;
}

export function StatusBar({ident, unknownRecords, debugUnknown, onToggleUnknown, missingFonts, fallbackFaces, missingLineStyles, missingSymbols, picture, pictureCount, onPicture, hasHidden, showHidden, onToggleHidden, charts = true, xplane, planNote, planError, folderError, airportIndex}: Props) {
  return (
    <footer className="status-bar" data-testid="status-bar">
      {charts && <span>{ident ?? 'No chart open'}</span>}
      {xplane && <span className="status-cycle">{xplane.cycle ? `X-Plane ${xplane.cycle}` : 'X-Plane folder'}</span>}
      {xplane?.cifpPermissionLost && <span className="caution">Reopen the X-Plane folder to see its procedures</span>}
      {xplane && xplane.missing.length > 0 && (
        <span className="caution">
          X-Plane folder lacks: {xplane.missing.join(', ')}
          {xplane.missing.includes('apt.dat') && ' (pick the X-Plane 12 folder for airport names and frequencies)'}
        </span>
      )}
      {xplane && airportIndex?.state === 'building' && <span role="status">Reading X-Plane airports…{airportIndex.fraction > 0 && ` ${Math.floor(airportIndex.fraction * 100)}%`}</span>}
      {xplane && airportIndex?.state === 'failed' && <span className="caution">Couldn't read X-Plane's apt.dat: {airportIndex.message}</span>}
      {planNote && <span role="status">{planNote}</span>}
      {folderError && (
        <span role="alert" className="error">
          {folderError}
        </span>
      )}
      {planError && (
        <span role="alert" className="caution">
          {planError}
        </span>
      )}
      {picture !== undefined && pictureCount !== undefined && pictureCount > 1 && (
        <select aria-label="Picture" value={picture} onChange={(e) => onPicture(Number(e.target.value))}>
          {Array.from({length: pictureCount}, (_, i) => (
            <option key={i + 1} value={i + 1}>
              Picture {i + 1} of {pictureCount}
            </option>
          ))}
        </select>
      )}
      {unknownRecords > 0 && (
        <button type="button" aria-pressed={debugUnknown} onClick={onToggleUnknown} title="Show or hide markers for records not decoded yet">
          {unknownRecords.toLocaleString()} unrecognised {unknownRecords === 1 ? 'record' : 'records'}
        </button>
      )}
      {hasHidden && (
        <label>
          <input type="checkbox" checked={showHidden} onChange={onToggleHidden} /> Show hidden text
        </label>
      )}
      {missingFonts && <span className="caution">Chart fonts not found, so text uses a fallback font.</span>}
      {fallbackFaces.length > 0 && (
        <span className="caution">
          {fallbackFaces.join(', ')} not loaded, so some text on this chart uses a fallback font.
        </span>
      )}
      {missingLineStyles && <span className="caution">Line styles not found (jeppesen.tls), so dashed lines are drawn solid and hatching is left out.</span>}
      {missingSymbols && <span className="caution">Line symbols not found (lssdef.tcl), so symbol lines are drawn plain.</span>}
      <span className="status-version" title="Kōkūzu version">v{__APP_VERSION__}</span>
    </footer>
  );
}
