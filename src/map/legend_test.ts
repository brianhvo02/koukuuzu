import {describe, expect, it} from 'vitest';
import {KEY_SIZE, legendEntries} from './legend.ts';

describe('the map key', () => {
  it('names each symbol once, in groups, each a scene with something in it', () => {
    const entries = legendEntries();
    const labels = entries.map((e) => e.label);
    expect(new Set(labels).size).toBe(labels.length);
    expect([...new Set(entries.map((e) => e.group))]).toEqual(['Airports and navaids', 'Airspace', 'Hazards and procedures']);
    for (const label of ['Airport with charts in the folder', 'VORTAC', 'NDB', 'Class B', 'Restricted, prohibited, warning, danger', 'Obstacle, lit', 'Holding pattern', 'Minimum sector altitude (MSA)', 'Chosen SID or STAR']) {
      expect(labels).toContain(label);
    }
    const airspaceLabels = entries.filter((e) => e.group === 'Airspace').map((e) => e.label);
    expect(airspaceLabels.indexOf('Control zone (CTR)')).toBe(airspaceLabels.indexOf('Class D') + 1);
    expect(airspaceLabels.indexOf('Class A')).toBe(airspaceLabels.indexOf('Control zone (CTR)') + 1);
    expect(airspaceLabels.indexOf('ATC centre sector')).toBe(airspaceLabels.indexOf('Flight information region') + 1);
    for (const e of entries) {
      const things = [...Object.values(e.scene), ...(e.procedure ? [e.procedure.lines] : [])].reduce((n: number, list) => n + (list as unknown[]).length, 0);
      expect(things, e.label).toBeGreaterThan(0);
    }
  });

  it('leaves out what only an X-Plane folder has when none is open', () => {
    const without = legendEntries(false).map((e) => e.label);
    for (const label of ['Control zone (CTR)', 'Class A', 'ATC centre sector', 'Minimum sector altitude (MSA)']) {
      expect(without).not.toContain(label);
      expect(legendEntries(true).map((e) => e.label)).toContain(label);
    }
    expect(without).not.toContain('Feet; may be a flight level here');
    const mark = legendEntries(true).find((e) => e.label === 'Feet; may be a flight level here');
    expect(mark?.group).toBe('Airspace');
    expect(mark?.scene.airspaces[0]?.limits).toBe('9,500?');
    expect(without).toContain('Class D');
    const approach = ['Approach in your flight plan', 'Missed approach', 'Final approach fix', 'At or above 3,000', 'At or below 3,000', 'At 3,000'];
    for (const label of approach) {
      expect(without).not.toContain(label);
      expect(legendEntries(true).map((e) => e.label)).toContain(label);
    }
    expect(without).toContain('Chosen SID or STAR');
  });

  it('draws at a zoom that shows every symbol in full (waypoints and holds from 8 px/NM) without heights beside obstacles', () => {
    expect(KEY_SIZE.scale).toBeGreaterThanOrEqual(8);
    expect(KEY_SIZE.scale).toBeLessThan(16);
  });
});
