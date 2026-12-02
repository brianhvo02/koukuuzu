// The chart list's tabs: one for the airport's information, then one for each category of chart the
// folder has for it, under the short names pilots use for them.

/** The Info tab's key; chart tabs are keyed by their category. */
export const INFO_TAB = 'info';

const SHORT: readonly (readonly [RegExp, string])[] = [
  [/approach/i, 'APP'],
  [/arrival|\bstar\b/i, 'STAR'],
  [/departure|\bsid\b/i, 'SID'],
  [/airport|taxi/i, 'APT'],
  [/airspace/i, 'ASP'],
  [/\bvfr\b/i, 'VFR'],
];

/** A category's tab label: its usual abbreviation, or the name itself (sentence case) when it has none. */
export function tabLabel(category: string): string {
  const short = SHORT.find(([re]) => re.test(category))?.[1];
  if (short) return short;
  const lower = category.trim().toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/**
 * The tab to show: the open chart's category when it is one of this airport's, else the airport's own
 * charts (the diagram, where you are when you pick an airport), else the first category, else Info.
 */
export function defaultTab(categories: readonly string[], openCategory?: string): string {
  if (openCategory !== undefined && categories.includes(openCategory)) return openCategory;
  return categories.find((c) => /airport/i.test(c)) ?? categories[0] ?? INFO_TAB;
}

/** The tabs in flight order: airspace, airport, SID, STAR, approach, then VFR and any other category in the order given. */
const FLIGHT_ORDER = ['ASP', 'APT', 'SID', 'STAR', 'APP', 'VFR'];
export function orderCategories(categories: readonly string[]): string[] {
  const rank = (c: string) => {
    const i = FLIGHT_ORDER.indexOf(tabLabel(c));
    return i < 0 ? FLIGHT_ORDER.length : i;
  };
  return [...categories].sort((a, b) => rank(a) - rank(b));
}
