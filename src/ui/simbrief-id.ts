// The SimBrief username or Pilot ID, kept in this browser (localStorage `koukuuzu.simbrief`) so the Brief view can
// fetch the latest OFP without asking again. Nothing leaves the page.

const KEY = 'koukuuzu.simbrief';

/** The saved username or Pilot ID, or '' when none (or storage is unavailable). */
export function loadSimbriefId(): string {
  try {
    return localStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveSimbriefId(id: string): void {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // Not kept; the field still holds it until the page is closed.
  }
}

export function forgetSimbriefId(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing to forget.
  }
}
