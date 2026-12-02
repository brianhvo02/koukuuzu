// The map's colours, from the page's CSS custom properties (each with its default), so a theme
// or a test can restyle a layer.

import type {MapColors} from '../map/paint.ts';

export function mapColors(el: Element): MapColors {
  const css = getComputedStyle(el);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    paper: v('--paper', '#fff'),
    ink: v('--ink', '#16202a'),
    pencil: v('--pencil', '#5a6976'),
    selected: v('--magenta', '#a8106f'),
    vor: v('--vor', '#1d5a86'),
    ndb: v('--ndb', '#7a5230'),
    classB: v('--class-b', '#2b5d9b'),
    classC: v('--class-c', '#2c7a7b'),
    specialUse: v('--special-use', '#6a4c93'),
    sector: v('--sector', '#6b7f3a'),
    obstacle: v('--obstacle', '#2b2b2b'),
    hold: v('--hold', v('--pencil', '#5a6976')),
    msa: v('--msa', '#2f5f5a'),
    procedure: v('--procedure', '#1f6fb2'),
    flightLine: v('--flight-line', '#8b3fd1'),
    sea: v('--sea', '#dde8f0'),
    land: v('--land', '#f4f0e4'),
    border: v('--border-line', '#a39886'),
    mora: v('--mora', 'rgb(90 105 118 / 0.45)'),
    font: v('--ui', 'sans-serif'),
  };
}
