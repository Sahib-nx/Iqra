import type { ExpoConfig, ConfigContext } from 'expo/config';

const APP_ENV = process.env.EXPO_PUBLIC_APP_ENV ?? 'development';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: APP_ENV === 'production' ? 'Iqra' : APP_ENV === 'preview' ? 'Iqra Preview' : 'Iqra Dev',
  slug: 'iqra',
  version: '0.1.0',
  // Allow portrait and landscape for first-class phone and tablet layouts.
  orientation: 'default',
  icon: './assets/images/icon.png',
  scheme: 'iqra',
  userInterfaceStyle: 'automatic',
  // Provisional runtime compatibility policy: hash native project surface
  // automatically so future OTA updates only ship to compatible binaries.
  runtimeVersion: {
    policy: 'fingerprint',
  },
  // OTA publishing is intentionally disabled in Phase 0 until an update host
  // and signing strategy are approved and verified.
  updates: {
    enabled: false,
    checkAutomatically: 'NEVER',
  },
  ios: {
    bundleIdentifier: 'com.iqra.app',
    supportsTablet: true,
    infoPlist: {
      // Enable future RTL verification and clean layout handling.
      CFBundleAllowMixedLocalizations: true,
    },
  },
  android: {
    // Provisional Android application ID (confirm before first store/public release).
    package: 'com.iqra.app',
    versionCode: 1,
    adaptiveIcon: {
      backgroundColor: '#F6F2E9',
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundImage: './assets/images/android-icon-background.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
  },
  plugins: [
    'expo-router',
    'expo-sqlite',
    'expo-font',
    'expo-asset',
    [
      'expo-secure-store',
      {
        configureAndroidBackup: true,
      },
    ],
    [
      'expo-splash-screen',
      {
        backgroundColor: '#F6F2E9',
        image: './assets/images/splash-icon.png',
        imageWidth: 76,
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
  },
  extra: {
    appEnv: APP_ENV,
    distributionMode: process.env.IQRA_DISTRIBUTION_MODE ?? 'direct',
  },
});
