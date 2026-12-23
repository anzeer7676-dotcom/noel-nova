export type QualityTier = 'low' | 'medium' | 'high';
export type QualityPreference = 'auto' | QualityTier;

export interface QualityProfile {
  tier: QualityTier;
  label: string;
  particleCountDesktop: number;
  particleCountMobile: number;
  pixelRatio: number;
  snowCount: number;
  bloom: boolean;
}

export const QUALITY_PROFILES: Record<QualityTier, QualityProfile> = {
  low: {
    tier: 'low',
    label: '流畅',
    particleCountDesktop: 22000,
    particleCountMobile: 12000,
    pixelRatio: 0.9,
    snowCount: 460,
    bloom: false,
  },
  medium: {
    tier: 'medium',
    label: '标准',
    particleCountDesktop: 46000,
    particleCountMobile: 24000,
    pixelRatio: 1.15,
    snowCount: 900,
    bloom: true,
  },
  high: {
    tier: 'high',
    label: '繁花',
    particleCountDesktop: 82000,
    particleCountMobile: 38000,
    pixelRatio: 1.4,
    snowCount: 1500,
    bloom: true,
  },
};

export function isQualityPreference(value: string): value is QualityPreference {
  return value === 'auto' || value === 'low' || value === 'medium' || value === 'high';
}

export function resolveInitialTier(preference: QualityPreference, mobile: boolean): QualityTier {
  if (preference !== 'auto') return preference;
  return mobile ? 'medium' : 'high';
}

export function particleCountFor(tier: QualityTier, mobile: boolean): number {
  const profile = QUALITY_PROFILES[tier];
  return mobile ? profile.particleCountMobile : profile.particleCountDesktop;
}

export function nextLowerTier(tier: QualityTier): QualityTier {
  if (tier === 'high') return 'medium';
  return 'low';
}

export class AutoQualityGovernor {
  private readonly samples: number[] = [];
  private cooldown = 0;

  observe(frameMs: number): QualityTier | null {
    if (this.cooldown > 0) {
      this.cooldown -= 1;
      return null;
    }

    this.samples.push(frameMs);
    if (this.samples.length < 90) return null;

    const sorted = [...this.samples].sort((first, second) => first - second);
    const p75 = sorted[Math.floor(sorted.length * 0.75)] ?? 16;
    this.samples.length = 0;

    if (p75 > 40) {
      this.cooldown = 180;
      return 'low';
    }
    if (p75 > 25) {
      this.cooldown = 180;
      return 'medium';
    }
    return null;
  }
}
