export type ThemeId = 'emerald' | 'rose' | 'aurora' | 'violet';

export interface ThemeDefinition {
  id: ThemeId;
  name: string;
  caption: string;
  swatch: string;
  accent: string;
  accentTwo: string;
  palette: [string, string, string, string];
  ribbon: string;
  aurora: [string, string];
  ground: string;
  bloom: number;
}

export const THEMES: Record<ThemeId, ThemeDefinition> = {
  emerald: {
    id: 'emerald',
    name: '翡翠金松',
    caption: '永恒绿金',
    swatch: 'linear-gradient(135deg, #ffe08a 0%, #36e49a 100%)',
    accent: '#ffd875',
    accentTwo: '#54e6a8',
    palette: ['#35eda0', '#ffd36f', '#fff3d5', '#ff7589'],
    ribbon: '#ffe09a',
    aurora: ['#27c98d', '#ffbe5d'],
    ground: '#ffd36f',
    bloom: 0.28,
  },
  rose: {
    id: 'rose',
    name: '鎏金玫瑰',
    caption: '浪漫流金',
    swatch: 'linear-gradient(135deg, #ffcf8b 0%, #ff6fa8 100%)',
    accent: '#ffb5da',
    accentTwo: '#ff7a7f',
    palette: ['#ff73ab', '#ffd48d', '#fff1f5', '#b985ff'],
    ribbon: '#ffd5a1',
    aurora: ['#ff5c9d', '#ffb84d'],
    ground: '#ff91bf',
    bloom: 0.32,
  },
  aurora: {
    id: 'aurora',
    name: '极光冰蓝',
    caption: '极地星海',
    swatch: 'linear-gradient(135deg, #b8fbff 0%, #6291ff 100%)',
    accent: '#9cf5ff',
    accentTwo: '#7c9bff',
    palette: ['#64e8ff', '#7797ff', '#edffff', '#64ffcb'],
    ribbon: '#c5fbff',
    aurora: ['#42dcff', '#68f6b5'],
    ground: '#78dfff',
    bloom: 0.29,
  },
  violet: {
    id: 'violet',
    name: '紫夜圣歌',
    caption: '梦境霓虹',
    swatch: 'linear-gradient(135deg, #dcb6ff 0%, #ff68c6 100%)',
    accent: '#d9b3ff',
    accentTwo: '#ff74ce',
    palette: ['#b67aff', '#ff6ecb', '#f7edff', '#ffd37c'],
    ribbon: '#e5c3ff',
    aurora: ['#9957ff', '#ff4fb8'],
    ground: '#b77dff',
    bloom: 0.33,
  },
};

export const THEME_IDS: ThemeId[] = ['emerald', 'rose', 'aurora', 'violet'];

export function isThemeId(value: string): value is ThemeId {
  return value in THEMES;
}

export function nextThemeId(current: ThemeId, delta = 1): ThemeId {
  const index = THEME_IDS.indexOf(current);
  return THEME_IDS[(index + delta + THEME_IDS.length) % THEME_IDS.length] ?? 'emerald';
}
