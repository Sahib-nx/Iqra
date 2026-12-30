export type ColorScheme = 'light' | 'dark';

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
  highlight: string;
  warning: string;
  danger: string;
  offline: string;
  focusRing: string;
  sepiaBg: string;
  sepiaText: string;
}

/**
 * Verified Maktabah palette tokens from DESIGN.md (WCAG 2.1 AA >= 4.87:1 for all text pairs).
 */
export const lightPalette: ColorPalette = {
  background: '#F6F2E9',
  surface: '#FCF9F3',
  surfaceSubtle: '#ECE5D6',
  surfaceElevated: '#FFFFFF',
  border: '#DED5C3',
  borderStrong: '#C3B79E',
  textPrimary: '#1E2420',
  textSecondary: '#4E564F',
  textMuted: '#5D645B',
  accent: '#1D5A47',
  accentSubtle: '#E1EFEA',
  onAccent: '#FFFFFF',
  highlight: '#7B5B22',
  warning: '#7E510E',
  danger: '#9B2C2C',
  offline: '#545B53',
  focusRing: '#1D5A47',
  sepiaBg: '#EFE6D2',
  sepiaText: '#2B251B',
};

export const darkPalette: ColorPalette = {
  background: '#121614',
  surface: '#191F1C',
  surfaceSubtle: '#212A25',
  surfaceElevated: '#26302B',
  border: '#2F3B34',
  borderStrong: '#425249',
  textPrimary: '#ECE7DC',
  textSecondary: '#C1C4BA',
  textMuted: '#969E95',
  accent: '#6AB89B',
  accentSubtle: '#1D352C',
  onAccent: '#0F1713',
  highlight: '#D1AE6E',
  warning: '#DFB262',
  danger: '#E07B7B',
  offline: '#8E9890',
  focusRing: '#6AB89B',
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
  spacing: typeof spacing;
  radii: typeof radii;
  typography: typeof typography;
  layout: typeof layoutMetrics;
}

export const lightTheme: ThemeTokens = {
  scheme: 'light',
  colors: lightPalette,
  spacing,
  radii,
  typography,
  layout: layoutMetrics,
};

export const darkTheme: ThemeTokens = {
  scheme: 'dark',
  colors: darkPalette,
  spacing,
  radii,
  typography,
  layout: layoutMetrics,
};
