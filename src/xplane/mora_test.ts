import {describe, expect, it} from 'vitest';
import type {MoraGrid} from 'kyouyuu/xplane/mora';
import {MORA_UNKNOWN} from '../nav/mora.ts';
import {moraAt} from '../nav/mora.ts';
import {xplaneMoraGrid} from './mora.ts';

const grid = (cells: Record<string, number>): MoraGrid => ({get: (lat, lon) => cells[`${lat},${lon}`] ?? null});

describe('xplaneMoraGrid', () => {
  it('puts a 4500 ft cell at +4/-150 at the right index as 45', () => {
    const g = xplaneMoraGrid(grid({'4,-150': 4500}));
    expect(g[(4 + 90) * 360 + -150 + 180]).toBe(45);
    expect(moraAt(g, 4.5, -149.5)).toBe(45);
  });

  it('rounds to hundreds of feet and leaves cells without a figure unknown', () => {
    const g = xplaneMoraGrid(grid({'0,0': 1260, '-90,-180': 3000}));
    expect(g[90 * 360 + 180]).toBe(13);
    expect(g[0]).toBe(30);
    expect(g[1]).toBe(MORA_UNKNOWN);
    expect(g).toHaveLength(360 * 180);
  });
});
