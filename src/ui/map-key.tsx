// The map's key: every symbol, each drawn by the map's own painter into a small canvas.

import {useEffect, useMemo, useRef} from 'react';
import {detailAt} from '../map/detail.ts';
import {effectiveShow} from '../map/layers.ts';
import {KEY_SIZE, legendEntries, type LegendEntry} from '../map/legend.ts';
import {paintMap} from '../map/paint.ts';
import {mapColors} from './map-colors.ts';

// The key draws at a fixed zoom with no ground, so Auto at that zoom is what each symbol shows.
const KEY_SHOW = effectiveShow(detailAt(KEY_SIZE.scale), {msa: 'on'}, KEY_SIZE.scale);

function Symbol({entry}: {entry: LegendEntry}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = KEY_SIZE.width * dpr;
    canvas.height = KEY_SIZE.height * dpr;
    const view = {scale: KEY_SIZE.scale, offsetX: KEY_SIZE.width / 2, offsetY: KEY_SIZE.height / 2, dpr, fitScale: KEY_SIZE.scale};
    paintMap(ctx, entry.scene, view, mapColors(canvas), KEY_SHOW, undefined, undefined, entry.procedure ? [entry.procedure] : [], undefined, 'full');
  }, [entry]);
  return <canvas ref={ref} className="map-key-symbol" style={{width: KEY_SIZE.width, height: KEY_SIZE.height}} aria-hidden="true" />;
}

export function MapKey({onClose, xplane}: {onClose: () => void; xplane: boolean}) {
  const entries = useMemo(() => legendEntries(xplane), [xplane]);
  const groups = [...new Set(entries.map((e) => e.group))];
  return (
    <aside className="map-key" aria-label="Map key">
      <div className="map-key-head">
        <h2>Key</h2>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
      {groups.map((group) => (
        <section key={group}>
          <h3>{group}</h3>
          <ul>
            {entries
              .filter((e) => e.group === group)
              .map((e) => (
                <li key={e.label}>
                  <Symbol entry={e} />
                  <span>{e.label}</span>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </aside>
  );
}
