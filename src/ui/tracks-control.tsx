// The oceanic-tracks control: an opt-in switch (off by default) and, while on, what is being shown.

import {tracksSummary} from '../wx/oceanic-tracks.ts';
import type {UseOceanicTracks} from './use-oceanic-tracks.ts';

export function tracksLabel(t: Pick<UseOceanicTracks, 'status' | 'tracks' | 'source'>): string {
  if (t.status === 'loading') return 'Loading tracks…';
  if (t.status === 'unavailable') return 'Tracks unavailable';
  // The stand-in source has only the North Atlantic: say so, since the Pacific's absence then means nothing.
  if (t.status === 'ready') return `${tracksSummary(t.tracks)}${t.source === 'VATSIM' ? ' (North Atlantic only: the Pacific source could not be reached)' : ''}`;
  return '';
}

export function TracksControl({tracks}: {tracks: UseOceanicTracks}) {
  const label = tracksLabel(tracks);
  return (
    <div className="map-switch tracks-control">
      <label title="Fetches today's North Atlantic and Pacific tracks from FlyCharts (flycharts.app). Off, nothing is asked for.">
        <input type="checkbox" checked={tracks.on} onChange={(e) => tracks.setOn(e.target.checked)} />
        Oceanic tracks
      </label>
      {tracks.on && label && <span className="tracks-label">{label}</span>}
    </div>
  );
}
