export type ColorScheme = 'light' | 'dark';

/**
 * Official اقرأ (Iqra) Brand Identity System palette tokens
 * (single source of truth from the approved Brand Identity System board).
 */
export const brandColors = {
  deepEmerald: '#0A3A2A',
  deepNightEmerald: '#0B221A',
  darkEmeraldCard: '#144031',
  burnishedGold: '#D4AF6A',
  parchment: '#F7F4EE',
  scholarInk: '#141816',
  softSage: '#D8E3DF',
  warmWhite: '#FCFBF8',
  accessibleGoldLight: '#7B5B22',
} as const;

export interface ColorPalette {
  background: string;
  surface: string;
  surfaceSubtle: string;
  surfaceElevated: string;
  border: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentSubtle: string;
  onAccent: string;
  brandMark: string;
  goldAccent: string;
  highlight: string;
  warning: string;
  danger: string;
  offline: string;
  focusRing: string;
  sepiaBg: string;
  sepiaText: string;
}

/**
 * Light Mode palette built from the official Brand Identity System board.
 * All foreground/background pairs exceed WCAG 2.1 AA (>= 5.69:1).
 */
export const lightPalette: ColorPalette = {
  background: brandColors.parchment,
  surface: brandColors.warmWhite,
  surfaceSubtle: '#EDE8DE',
  surfaceElevated: '#FFFFFF',
  border: '#DFD9CD',
  borderStrong: '#C5BBA6',
  textPrimary: brandColors.scholarInk,
  textSecondary: '#3E4944',
  textMuted: '#525F59',
  accent: brandColors.deepEmerald,
  accentSubtle: brandColors.softSage,
  onAccent: brandColors.parchment,
  brandMark: brandColors.deepEmerald,
  goldAccent: brandColors.burnishedGold,
  highlight: brandColors.accessibleGoldLight,
  warning: '#7E510E',
  danger: '#9B2C2C',
  offline: '#525F59',
  focusRing: brandColors.deepEmerald,
  sepiaBg: '#EFE6D2',
  sepiaText: '#2B251B',
};

/**
 * Dark Mode palette (Deep Night Emerald canvas + Burnished Gold wordmark/accent).
 * All foreground/background pairs exceed WCAG 2.1 AA (>= 5.61:1).
 */
export const darkPalette: ColorPalette = {
  background: brandColors.deepNightEmerald,
  surface: '#103025',
  surfaceSubtle: brandColors.darkEmeraldCard,
  surfaceElevated: '#1A4A39',
  border: '#1F5441',
  borderStrong: '#2E6B55',
  textPrimary: brandColors.parchment,
  textSecondary: brandColors.softSage,
  textMuted: '#A3BDB3',
  accent: brandColors.burnishedGold,
  accentSubtle: '#1A4032',
  onAccent: brandColors.deepEmerald,
  brandMark: brandColors.burnishedGold,
  goldAccent: brandColors.burnishedGold,
  highlight: brandColors.burnishedGold,
  warning: '#E2B86B',
  danger: '#E88A8A',
  offline: '#98B2A8',
  focusRing: brandColors.burnishedGold,
  sepiaBg: '#EFE6D2',
  sepiaText: '#2B251B',
};

export const spacing = {
  none: 0,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  '2xl': 24,
  '3xl': 32,
  '4xl': 40,
  '5xl': 48,
} as const;

export const radii = {
  none: 0,
  sm: 6,
  md: 10,
  lg: 14,
  xl: 20,
  pill: 999,
} as const;

export const typography = {
  display: {
    fontSize: 28,
    lineHeight: 36,
    fontWeight: '600' as const,
    letterSpacing: -0.3,
  },
  title: {
    fontSize: 22,
    lineHeight: 30,
    fontWeight: '600' as const,
    letterSpacing: -0.2,
  },
  heading: {
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '600' as const,
    letterSpacing: 0,
  },
  readerBody: {
    fontSize: 17,
    lineHeight: 28,
    fontWeight: '400' as const,
    letterSpacing: 0,
  },
  body: {
    fontSize: 15,
    lineHeight: 24,
    fontWeight: '400' as const,
    letterSpacing: 0,
  },
  bodySmall: {
    fontSize: 13,
    lineHeight: 20,
    fontWeight: '400' as const,
    letterSpacing: 0,
  },
  label: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600' as const,
    letterSpacing: 0.1,
  },
  caption: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500' as const,
    letterSpacing: 0.1,
  },
} as const;

export type TypographyVariant = keyof typeof typography;

export const layoutMetrics = {
  minTouchTarget: 48,
  bottomTabHeight: 64,
  navRailWidth: 80,
  navRailExpandedWidth: 220,
  maxReadingWidth: 680,
  maxContentWidth: 960,
} as const;

export const breakpoints = {
  compactMax: 599,
  mediumMin: 600,
  mediumMax: 839,
  expandedMin: 840,
} as const;

export interface ThemeTokens {
  scheme: ColorScheme;
  colors: ColorPalette;
  brand: typeof brandColors;
  spacing: typeof spacing;
  radii: typeof radii;
  typography: typeof typography;
  layout: typeof layoutMetrics;
}

export const lightTheme: ThemeTokens = {
  scheme: 'light',
  colors: lightPalette,
  brand: brandColors,
  spacing,
  radii,
  typography,
  layout: layoutMetrics,
};

export const darkTheme: ThemeTokens = {
  scheme: 'dark',
  colors: darkPalette,
  brand: brandColors,
  spacing,
  radii,
  typography,
  layout: layoutMetrics,
};
