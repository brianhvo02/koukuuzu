// Typed notes, one per airport, kept in this browser (localStorage `koukuuzu.notes`): a clearance, a gate,
// a taxi route. Nothing leaves the page.

const KEY = 'koukuuzu.notes';
/** A note is cut at this length, so one airport cannot fill the browser's storage. */
export const NOTE_MAX = 4000;

export type Notes = Readonly<Record<string, string>>;

/** The stored notes, by airport; anything malformed is dropped. Never throws. */
export function parseNotes(raw: string | null): Notes {
  if (!raw) return {};
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return {};
  const out: Record<string, string> = {};
  for (const [icao, text] of Object.entries(json)) if (typeof text === 'string' && text !== '') out[icao] = text.slice(0, NOTE_MAX);
  return out;
}

/** The notes with one airport's set; an empty note is taken out rather than kept. */
export function withNote(notes: Notes, icao: string, text: string): Notes {
  const {[icao]: _old, ...rest} = notes;
  return text === '' ? rest : {...rest, [icao]: text.slice(0, NOTE_MAX)};
}

export function loadNotes(): Notes {
  try {
    return parseNotes(localStorage.getItem(KEY));
  } catch {
    return {};
  }
}

export function saveNotes(notes: Notes): void {
  try {
    if (Object.keys(notes).length) localStorage.setItem(KEY, JSON.stringify(notes));
    else localStorage.removeItem(KEY);
  } catch {
    // Not kept; the note still shows until the page is closed.
  }
}
