// The small card a tap on a procedure fix opens: its name and role, what the chart asks of it, how far to the runway.

import {useEffect} from 'react';
import type {ProcedureFix, ProcedureView} from '../worker/api.ts';

const ROLE_NAMES = {IAF: 'initial approach fix', IF: 'intermediate fix', FAF: 'final approach fix', MAP: 'missed approach point'} as const;

const feet = (n: number) => n.toLocaleString('en-US');

type CardFix = Pick<ProcedureFix, 'ident' | 'alt' | 'speedKt' | 'toThresholdNm'> & {role?: ProcedureFix['role']};

/** What the card says, line by line. `glideAngleDeg` is the approach's glide path (a magnitude), written at the FAF only. */
export function fixCardLines(fix: CardFix, glideAngleDeg?: number): string[] {
  const lines = [fix.role ? `${fix.ident}, ${ROLE_NAMES[fix.role]}` : fix.ident];
  const parts: string[] = [];
  const {alt} = fix;
  if (alt) {
    if (alt.kind === 'at-or-above') parts.push(`At or above ${feet(alt.ft)} ft`);
    else if (alt.kind === 'at-or-below') parts.push(`At or below ${feet(alt.ft)} ft`);
    else if (alt.kind === 'between' && alt.lowerFt !== undefined) parts.push(`Between ${feet(alt.lowerFt)} and ${feet(alt.ft)} ft`);
    // A between constraint missing its lower figure is only known from above.
    else if (alt.kind === 'between') parts.push(`At or below ${feet(alt.ft)} ft`);
    else parts.push(`At ${feet(alt.ft)} ft`);
  }
  if (fix.role === 'FAF' && glideAngleDeg !== undefined) parts.push(`glide path ${glideAngleDeg.toFixed(2)}°`);
  if (fix.speedKt !== undefined) parts.push(`${fix.speedKt} kt`);
  if (parts.length) lines.push(parts.join(' · '));
  if (fix.toThresholdNm !== undefined) lines.push(`${fix.toThresholdNm.toFixed(1)} NM to the runway`);
  return lines;
}

interface Props {
  fix: CardFix;
  kind: ProcedureView['kind'];
  /** The approach's glide path angle, when it has one. */
  glideAngleDeg?: number;
  onClose: () => void;
}

export function FixCard({fix, kind, glideAngleDeg, onClose}: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const [title, ...rest] = fixCardLines(fix, kind === 'APPROACH' ? glideAngleDeg : undefined);
  return (
    <div className="fix-card" role="dialog" aria-label={`Fix ${fix.ident}`} data-testid="fix-card">
      <strong>{title}</strong>
      {rest.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </div>
  );
}
