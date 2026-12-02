import {describe, expect, it} from 'vitest';
import {parseChoice, resolveTheme} from './theme.ts';

describe('theme', () => {
  it('reads a stored choice, and treats anything else as Auto', () => {
    expect(parseChoice('dark')).toBe('dark');
    expect(parseChoice('light')).toBe('light');
    expect(parseChoice('auto')).toBe('auto');
    expect(parseChoice(null)).toBe('auto');
    expect(parseChoice('sepia')).toBe('auto');
  });

  it('Auto follows the computer; Light and Dark override it', () => {
    expect(resolveTheme('auto', true)).toBe('dark');
    expect(resolveTheme('auto', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
});
