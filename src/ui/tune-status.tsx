// The tune bar's status lines: how the last tune went, the question when another device has sim control, and
// (behind a Kuukou server) who has control now.

import type {TuneNote, Tuning} from './use-tuning.ts';

/** `control` false leaves out the sim-control line, for a second bar on the same page. */
export function TuneStatus({tuning, about, control: showControl = true}: {tuning: Tuning; about: TuneNote['about']; control?: boolean}) {
  const {note, takeover, control} = tuning;
  return (
    <>
      <p className={note?.about === about && !note.ok ? 'tune-note caution' : 'tune-note'} role="status">
        {note?.about === about ? note.text : ''}
      </p>
      {/* A polite live region, not role=status: the tune note above stays the one status on the page. */}
      <div aria-live="polite">
        {takeover?.about === about && (
          <p className="tune-takeover">
            <span>{takeover.text}</span>
            <button type="button" onClick={tuning.takeControl}>
              Take control
            </button>
          </p>
        )}
        {showControl && control && <p className={control.caution ? 'tune-control caution' : 'tune-control'}>{control.text}</p>}
      </div>
    </>
  );
}
