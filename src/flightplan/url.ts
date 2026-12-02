import {parseFms} from './fms.ts';
import type {ParsedPlan} from './fms.ts';

/** base64url (no padding) of the UTF-8 .fms text: the `?plan=` contract shared with Kouro. */
export function encodePlanParam(fmsText: string): string {
  const bytes = new TextEncoder().encode(fmsText);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodePlanParam(param: string): string {
  let b64 = param.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  b64 += '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder('utf-8', {fatal: true}).decode(bytes);
}

/** The flight plan carried by a `?plan=` param: null if absent, `{error}` if undecodable or not a valid .fms. Never throws. */
export function planFromUrl(search: string): ParsedPlan | {error: string} | null {
  const q = search.includes('?') ? search.slice(search.indexOf('?')) : search;
  const param = new URLSearchParams(q.split('#')[0]).get('plan');
  if (param === null) return null;
  let text: string;
  try {
    text = decodePlanParam(param.trim());
  } catch {
    return {error: 'The flight plan in the link could not be decoded.'};
  }
  return parseFms(text);
}
