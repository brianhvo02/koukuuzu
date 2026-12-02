// The Info tab's notes: a plain text box per airport, saved in this browser as it is typed.

import {useState} from 'react';
import {loadNotes, NOTE_MAX, saveNotes, withNote} from './notes.ts';

export function AirportNotes({icao}: {icao: string}) {
  // Read when the airport is shown (the parent keys this by airport), then kept here as it is typed.
  const [text, setText] = useState(() => loadNotes()[icao] ?? '');
  const change = (next: string) => {
    setText(next);
    // Merged into what is stored now, so a note typed for another airport in another tab is not lost.
    saveNotes(withNote(loadNotes(), icao, next));
  };
  return (
    <section className="airport-notes" aria-label="Notes">
      <label htmlFor="airport-notes">Notes</label>
      <textarea id="airport-notes" value={text} maxLength={NOTE_MAX} rows={Math.min(10, Math.max(3, text.split('\n').length + 1))} placeholder={`Clearance, gate, taxi route… Kept for ${icao} in this browser.`} spellCheck={false} onChange={(e) => change(e.target.value)} />
      {text !== '' && (
        <button type="button" className="notes-clear" onClick={() => change('')}>
          Clear notes
        </button>
      )}
    </section>
  );
}
