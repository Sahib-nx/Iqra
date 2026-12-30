import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, I18nManager, useColorScheme, useWindowDimensions } from 'react-native';

import { getResponsiveLayout, type ResponsiveLayoutInfo } from './breakpoints';
import { darkTheme, lightTheme, type ColorScheme, type ThemeTokens } from './tokens';

export type ColorModePreference = 'system' | 'light' | 'dark';

interface ThemeContextValue {
  theme: ThemeTokens;
  colorMode: ColorModePreference;
  resolvedScheme: ColorScheme;
  setColorMode: (mode: ColorModePreference) => void;
  isRtl: boolean;
  fontsLoaded: boolean;
  reducedMotion: boolean;
  layout: ResponsiveLayoutInfo;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

interface ThemeProviderProps {
  children: React.ReactNode;
  initialColorMode?: ColorModePreference;
  fontsLoaded?: boolean;
}

export function ThemeProvider({
  children,
  initialColorMode = 'system',
  fontsLoaded = false,
}: ThemeProviderProps): React.JSX.Element {
  const systemScheme = useColorScheme();
  const { width, height } = useWindowDimensions();
  const [colorMode, setColorMode] = useState<ColorModePreference>(initialColorMode);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active) {
          setReducedMotion(enabled);
        }
      })
      .catch(() => {
        // Leave default false if OS API is unavailable
      });

    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      (enabled) => {
        setReducedMotion(enabled);
      }
    );

    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  const resolvedScheme: ColorScheme =
    colorMode === 'system' ? (systemScheme === 'dark' ? 'dark' : 'light') : colorMode;

  const isRtl = I18nManager.isRTL;

  const layout = useMemo(() => getResponsiveLayout(width, height), [width, height]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme: resolvedScheme === 'dark' ? darkTheme : lightTheme,
      colorMode,
      resolvedScheme,
      setColorMode,
      isRtl,
      fontsLoaded,
      reducedMotion,
      layout,
    }),
    [resolvedScheme, colorMode, isRtl, fontsLoaded, reducedMotion, layout]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return ctx;
}
