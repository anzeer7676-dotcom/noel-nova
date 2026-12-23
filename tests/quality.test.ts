import { describe, expect, it } from 'vitest';
import {
  AutoQualityGovernor,
  QUALITY_PROFILES,
  nextLowerTier,
  particleCountFor,
  resolveInitialTier,
} from '../src/core/quality';

describe('quality profiles', () => {
  it('uses more particles for higher tiers and fewer on mobile', () => {
    expect(particleCountFor('high', false)).toBeGreaterThan(particleCountFor('medium', false));
    expect(particleCountFor('medium', false)).toBeGreaterThan(particleCountFor('low', false));
    expect(particleCountFor('high', true)).toBeLessThan(particleCountFor('high', false));
    expect(QUALITY_PROFILES.high.particleCountDesktop).toBe(82000);
  });

  it('resolves manual and automatic starting tiers', () => {
    expect(resolveInitialTier('low', false)).toBe('low');
    expect(resolveInitialTier('auto', false)).toBe('high');
    expect(resolveInitialTier('auto', true)).toBe('medium');
    expect(nextLowerTier('high')).toBe('medium');
    expect(nextLowerTier('medium')).toBe('low');
    expect(nextLowerTier('low')).toBe('low');
  });

  it('downgrades only after collecting a slow-frame window', () => {
    const governor = new AutoQualityGovernor();
    for (let frame = 0; frame < 89; frame += 1) {
      expect(governor.observe(48)).toBeNull();
    }
    expect(governor.observe(48)).toBe('low');
  });

  it('keeps the current tier when frames remain fast', () => {
    const governor = new AutoQualityGovernor();
    for (let frame = 0; frame < 120; frame += 1) {
      expect(governor.observe(16)).toBeNull();
    }
  });
});
