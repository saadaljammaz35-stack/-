export const palette = {
  ink: '#0B1F2A',
  ink2: '#12303D',
  pulse: '#2EE6C5',
  teal: '#0B8A78',
  tealDark: '#087565',
  tealBright: '#19B39C',
  white: '#FFFFFF',
} as const;

export interface ThemeColors {
  background: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  text: string;
  textMuted: string;
  textSubtle: string;
  primary: string;
  primaryPressed: string;
  onPrimary: string;
  primarySoft: string;
  accent: string;
  success: string;
  successSoft: string;
  danger: string;
  dangerSoft: string;
  warning: string;
  warningSoft: string;
  /** The dark "hero" surface used by the balance and payment cards in both themes. */
  hero: string;
  heroAlt: string;
  onHero: string;
  onHeroMuted: string;
  overlay: string;
  tabBar: string;
}

export const lightColors: ThemeColors = {
  background: '#F4F6F7',
  surface: '#FFFFFF',
  surfaceAlt: '#EDF1F2',
  border: '#E1E7E9',
  text: '#0B1F2A',
  textMuted: '#536670',
  textSubtle: '#84949B',
  primary: palette.teal,
  primaryPressed: palette.tealDark,
  onPrimary: palette.white,
  primarySoft: '#DFF3EF',
  accent: palette.pulse,
  success: '#138A4B',
  successSoft: '#E2F5EA',
  danger: '#C8322B',
  dangerSoft: '#FBE7E5',
  warning: '#B8650A',
  warningSoft: '#FCF0DF',
  hero: palette.ink,
  heroAlt: palette.ink2,
  onHero: palette.white,
  onHeroMuted: '#9FB6BF',
  overlay: 'rgba(11, 31, 42, 0.55)',
  tabBar: '#FFFFFF',
};

export const darkColors: ThemeColors = {
  background: '#06141B',
  surface: '#0D1E26',
  surfaceAlt: '#132A34',
  border: '#1B3541',
  text: '#E9F2F3',
  textMuted: '#9BB1B8',
  textSubtle: '#6C838B',
  primary: palette.tealBright,
  primaryPressed: '#139C87',
  onPrimary: '#03201B',
  primarySoft: '#0E302B',
  accent: palette.pulse,
  success: '#3CCB7F',
  successSoft: '#0F2E20',
  danger: '#F2675F',
  dangerSoft: '#3A1614',
  warning: '#F0A44B',
  warningSoft: '#352410',
  hero: '#102C38',
  heroAlt: '#173A49',
  onHero: palette.white,
  onHeroMuted: '#9FB6BF',
  overlay: 'rgba(0, 0, 0, 0.6)',
  tabBar: '#0D1E26',
};

export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
  huge: 48,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 22,
  pill: 999,
} as const;

export const fonts = {
  regular: 'IBMPlexSansArabic_400Regular',
  medium: 'IBMPlexSansArabic_500Medium',
  semibold: 'IBMPlexSansArabic_600SemiBold',
  bold: 'IBMPlexSansArabic_700Bold',
} as const;

export type FontWeight = keyof typeof fonts;

export const typography = {
  display: { fontSize: 34, lineHeight: 44, weight: 'bold' },
  title: { fontSize: 26, lineHeight: 36, weight: 'bold' },
  heading: { fontSize: 19, lineHeight: 28, weight: 'semibold' },
  body: { fontSize: 15, lineHeight: 24, weight: 'regular' },
  bodyStrong: { fontSize: 15, lineHeight: 24, weight: 'semibold' },
  label: { fontSize: 14, lineHeight: 20, weight: 'medium' },
  caption: { fontSize: 12.5, lineHeight: 18, weight: 'regular' },
} as const satisfies Record<string, { fontSize: number; lineHeight: number; weight: FontWeight }>;

export type TypographyVariant = keyof typeof typography;
