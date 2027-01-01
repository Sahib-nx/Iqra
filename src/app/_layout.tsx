import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Slot, usePathname, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClientProvider } from '@tanstack/react-query';

import { AdaptiveNavigation } from '@/components/AdaptiveNavigation';
import { AppErrorBoundary } from '@/components/AppErrorBoundary';
import { IqraSplashOverlay } from '@/components/brand';
import { UpdatePromptBanner } from '@/components/UpdatePromptBanner';
import { perf } from '@/core/perf';
import {
  createHttpsCrashSink,
  setAnalyticsOptIn,
  setCrashReportSink,
} from '@/core/telemetry';
import { loadTelemetryOptIn } from '@/data/sqlite/repositories';
import { hydrateAuthSession } from '@/data/supabase/client';
import { queryClient } from '@/data/queryClient';
import { resolveRouteKey, type PrimaryNavItem } from '@/navigation/routes';
import { usePreferencesStore } from '@/store/usePreferencesStore';
import { IQRA_FONT_MAP } from '@/theme/fonts';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';

perf.markAppInit();
void SplashScreen.preventAutoHideAsync();

function AppShell(): React.JSX.Element {
  const { theme, layout, resolvedScheme } = useTheme();
  const pathname = usePathname();
  const router = useRouter();
  const isReaderRoute = pathname.startsWith('/reader');
  const activeKey = resolveRouteKey(pathname);
  const hydratePrefs = usePreferencesStore((s) => s.hydrate);

  useEffect(() => {
    perf.markFirstRender();
    const crashUrl = process.env.EXPO_PUBLIC_CRASH_REPORT_URL ?? '';
    if (crashUrl.trim().startsWith('https://')) {
      setCrashReportSink(createHttpsCrashSink(crashUrl.trim()));
    }
    void loadTelemetryOptIn()
      .then((optedIn) => setAnalyticsOptIn(optedIn))
      .catch(() => setAnalyticsOptIn(false));
    void hydrateAuthSession();
    void hydratePrefs();
  }, [hydratePrefs]);

  useEffect(() => {
    if (!isReaderRoute) {
      perf.markNavigationInteractive(activeKey);
    }
  }, [activeKey, isReaderRoute]);

  const handleNavigate = (item: PrimaryNavItem): void => {
    if (item.key === activeKey && !isReaderRoute) {
      return;
    }
    perf.markNavigationStart(item.key);
    router.replace(item.href);
  };

  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: theme.colors.background,
          flexDirection: layout.navigationMode === 'rail' && !isReaderRoute ? 'row' : 'column',
        },
      ]}
    >
      <StatusBar style={resolvedScheme === 'dark' ? 'light' : 'dark'} />
      {!isReaderRoute && layout.navigationMode === 'rail' ? (
        <AdaptiveNavigation activeKey={activeKey} onNavigate={handleNavigate} />
      ) : null}
      <View style={styles.content}>
        <UpdatePromptBanner
          suppressed={isReaderRoute}
          onOpenSettings={() => router.replace('/settings')}
        />
        <Slot />
      </View>
      {!isReaderRoute && layout.navigationMode === 'bottom-tabs' ? (
        <AdaptiveNavigation activeKey={activeKey} onNavigate={handleNavigate} />
      ) : null}
    </View>
  );
}

export default function RootLayout(): React.JSX.Element {
  const [fontsLoaded, fontError] = useFonts(IQRA_FONT_MAP);
  const prefsHydrated = usePreferencesStore((s) => s.hydrated);
  const [splashTimedOut, setSplashTimedOut] = useState(false);

  const appReady = ((fontsLoaded || Boolean(fontError)) && prefsHydrated) || splashTimedOut;

  // Safety guard: never allow splash screen to remain stuck indefinitely.
  useEffect(() => {
    const timer = setTimeout(() => setSplashTimedOut(true), 2500);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (fontsLoaded || fontError) {
      void SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError]);

  return (
    <QueryClientProvider client={queryClient}>
      <SafeAreaProvider>
        <ThemeProvider fontsLoaded={fontsLoaded && !fontError}>
          <AppErrorBoundary>
            <AppShell />
            <IqraSplashOverlay visible={!appReady} />
          </AppErrorBoundary>
        </ThemeProvider>
      </SafeAreaProvider>
    </QueryClientProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  content: {
    flex: 1,
  },
});
