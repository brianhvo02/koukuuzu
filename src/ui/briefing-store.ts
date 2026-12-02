// The loaded briefing, kept in this browser (localStorage `koukuuzu.briefing`) beside the stored plan, so a reload
// brings the Brief view back. The printed OFP's HTML is the bulky part: when storage refuses the whole briefing it is
// saved without it (the PDF link stays), and when even that fails nothing is kept.

import {isBriefing, withoutDocumentHtml, type Briefing} from '../flightplan/briefing.ts';

const KEY = 'koukuuzu.briefing';

/** What was kept: everything, everything but the OFP's HTML, or nothing. */
export type Stored = 'full' | 'without-document' | 'none';

/** The saved briefing, or null when there is none or it doesn't have the briefing's shape. */
export function loadStoredBriefing(): Briefing | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isBriefing(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Saves the briefing (null removes it) and says how much of it was kept. */
export function storeBriefing(b: Briefing | null): Stored {
  try {
    if (!b) {
      localStorage.removeItem(KEY);
      return 'none';
    }
  } catch {
    return 'none';
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(b));
    return 'full';
  } catch {
    // Too big: try again without the OFP's HTML.
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(withoutDocumentHtml(b)));
    return 'without-document';
  } catch {
    // Not even that: leave no older briefing behind to be shown with this plan.
    try {
      localStorage.removeItem(KEY);
    } catch {
      // Nothing more to do.
    }
    return 'none';
  }
}
