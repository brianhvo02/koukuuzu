// Night charts: a chart's colours with the lightness turned over and the hue kept, the way an EFB's
// night mode shows a plate. The white page becomes a near-black sheet, black linework becomes light,
// and blue water, magenta and brown stay recognisably blue, magenta and brown.

interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** The night sheet's lightness for a white page, and the lightness black ink is raised to. */
const PAGE_L = 0.12;
const INK_L = 0.92;

/** A colour for a night chart: same hue, lightness mirrored into [PAGE_L, INK_L]. Greys are tinted like the page. */
export function nightRgb(c: Rgb): Rgb {
  const [r, g, b] = [c.r / 255, c.g / 255, c.b / 255];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d > 1e-9) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) h = ((g - b) / d + 6) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  const nl = PAGE_L + (1 - l) * (INK_L - PAGE_L);
  // A neutral grey has no hue of its own: give it the page's faint blue so white lands exactly on NIGHT_PAGE's family.
  if (s < 0.04) {
    const t = Math.round(nl * 255);
    const lift = Math.round((1 - nl) * 12);
    return {r: Math.max(0, t - lift), g: t, b: Math.min(255, t + lift)};
  }
  const cc = (1 - Math.abs(2 * nl - 1)) * Math.min(1, s);
  const x = cc * (1 - Math.abs((h % 2) - 1));
  const m = nl - cc / 2;
  const [r1, g1, b1] = h < 1 ? [cc, x, 0] : h < 2 ? [x, cc, 0] : h < 3 ? [0, cc, x] : h < 4 ? [0, x, cc] : h < 5 ? [x, 0, cc] : [cc, 0, x];
  return {r: Math.round((r1 + m) * 255), g: Math.round((g1 + m) * 255), b: Math.round((b1 + m) * 255)};
}

const page = nightRgb({r: 255, g: 255, b: 255});
/** The night page itself (what white maps to): a blue-black, so it sits with the dark interface. */
export const NIGHT_PAGE = `rgb(${page.r} ${page.g} ${page.b})`;
