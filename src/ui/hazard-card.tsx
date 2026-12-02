// A weather hazard's card, opened by a tap on its area: what it is, its altitudes, when it stands, and its text.

import {useEffect} from 'react';
import type {Hazard} from '../wx/hazards.ts';
import {utcStamp} from './winds-control.tsx';

/** `flip`: opened on the right half of the map, so the card hangs to the left of the tap and stays on screen. */
export function HazardCard({hazard, flip = false, onClose}: {hazard: Hazard; flip?: boolean; onClose: () => void}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <section className={flip ? 'hazard-card flip' : 'hazard-card'} role="dialog" aria-label={hazard.label}>
      <div className="hazard-card-head">
        <h2>{hazard.label}</h2>
        <button type="button" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>
      <p className="hazard-card-valid">
        Valid {utcStamp(hazard.validFrom)} to {utcStamp(hazard.validTo)}
      </p>
      {hazard.text && <pre className="hazard-card-text">{hazard.text}</pre>}
    </section>
  );
}
