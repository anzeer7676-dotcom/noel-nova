import { describe, expect, it } from 'vitest';
import { THEMES, THEME_IDS, isThemeId, nextThemeId } from '../src/core/themes';

describe('Christmas themes', () => {
  it('defines four unique festive themes with complete color palettes', () => {
    expect(new Set(THEME_IDS).size).toBe(4);
    for (const id of THEME_IDS) {
      const theme = THEMES[id];
      expect(theme.name.length).toBeGreaterThan(0);
      expect(theme.palette).toHaveLength(4);
      expect(theme.palette.every((color) => /^#[0-9a-f]{6}$/i.test(color))).toBe(true);
      expect(theme.bloom).toBeGreaterThan(0.2);
      expect(theme.bloom).toBeLessThan(0.45);
    }
  });

  it('validates and wraps theme identifiers', () => {
    expect(isThemeId('rose')).toBe(true);
    expect(isThemeId('unknown')).toBe(false);
    expect(nextThemeId('emerald', -1)).toBe('violet');
    expect(nextThemeId('violet', 1)).toBe('emerald');
  });
});
