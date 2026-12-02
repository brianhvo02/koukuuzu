// The airport's ATIS as broadcast: the FAA's digital ATIS, which about 75 larger US airports have, read
// from atis.info's public API (the service behind datis.clowd.io; it allows any origin, so the browser
// asks it directly). Airports without one answer {"error": …}, which is simply no ATIS.

export const ATIS_URL = 'https://atis.info/api/';

export interface Atis {
  /** One broadcast for the airport, or separate ones for arrivals and departures. */
  type: 'combined' | 'arr' | 'dep';
  /** The information letter, when given. */
  code?: string;
  /** The text as broadcast. */
  text: string;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
const ORDER: Atis['type'][] = ['combined', 'arr', 'dep'];

/** The service's JSON as broadcasts, arrivals before departures; none for anything else. Never throws. */
export function parseAtis(json: unknown): Atis[] {
  if (!Array.isArray(json)) return [];
  const out: Atis[] = [];
  for (const row of json as unknown[]) {
    if (typeof row !== 'object' || row === null) continue;
    const r = row as Record<string, unknown>;
    const text = str(r['datis']);
    if (!text) continue;
    const type = r['type'] === 'arr' || r['type'] === 'dep' ? r['type'] : 'combined';
    const code = str(r['code']);
    out.push({type, text, ...(code && /^[A-Z]$/i.test(code) ? {code: code.toUpperCase()} : {})});
  }
  return out.sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type));
}

/** "ATIS information G", "Arrival ATIS information K", "Departure ATIS". */
export function atisTitle(atis: Atis): string {
  const kind = atis.type === 'arr' ? 'Arrival ATIS' : atis.type === 'dep' ? 'Departure ATIS' : 'ATIS';
  return atis.code ? `${kind} information ${atis.code}` : kind;
}
