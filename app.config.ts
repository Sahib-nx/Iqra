import type { ExpoConfig, ConfigContext } from 'expo/config';

const APP_ENV = process.env.EXPO_PUBLIC_APP_ENV ?? 'development';
const DISTRIBUTION_MODE = process.env.IQRA_DISTRIBUTION_MODE === 'play' ? 'play' : 'direct';
const APP_VERSION = process.env.IQRA_APP_VERSION?.trim() || '0.1.0';
const parsedVersionCode = Number.parseInt(process.env.IQRA_ANDROID_VERSION_CODE ?? '1', 10);
const ANDROID_VERSION_CODE =
  Number.isInteger(parsedVersionCode) && parsedVersionCode >= 1 ? parsedVersionCode : 1;
const EAS_PROJECT_ID = process.env.EXPO_PUBLIC_EAS_PROJECT_ID?.trim() || '';
const UPDATES_ENABLED = EAS_PROJECT_ID.length > 0;
const UPDATE_CHANNEL =
  APP_ENV === 'production' ? 'production' : APP_ENV === 'preview' ? 'preview' : 'development';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: APP_ENV === 'production' ? 'Iqra' : APP_ENV === 'preview' ? 'Iqra Preview' : 'Iqra Dev',
  slug: 'iqra',
  version: APP_VERSION,
  // Allow portrait and landscape for first-class phone and tablet layouts.
  orientation: 'default',
  icon: './assets/images/icon.png',
  scheme: 'iqra',
  userInterfaceStyle: 'automatic',
  // Fingerprint-based runtime compatibility: hashes native project surface
  // automatically so OTA updates only ship to compatible native binaries.
  runtimeVersion: {
    policy: 'fingerprint',
  },
  // Silent background OTA updates activate automatically once an EAS Project ID
  // is configured. `fallbackToCacheTimeout: 0` guarantees cold launches never
  // block on the network; updates apply on the next natural cold restart.
  updates: UPDATES_ENABLED
    ? {
        enabled: true,
        url: `https://u.expo.dev/${EAS_PROJECT_ID}`,
        checkAutomatically: 'ON_LOAD',
        fallbackToCacheTimeout: 0,
      }
    : {
        enabled: false,
        checkAutomatically: 'NEVER',
        fallbackToCacheTimeout: 0,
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
    versionCode: ANDROID_VERSION_CODE,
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
      'expo-audio',
      {
        microphonePermission:
          'Allow Iqra to record voice questions for reading-companion transcription.',
        enableBackgroundRecording: false,
      },
    ],
    [
      'expo-image-picker',
      {
        photosPermission:
          'Allow Iqra to select a book-page photo for optional OCR text extraction.',
        cameraPermission:
          'Allow Iqra to capture a printed book page for optional OCR text extraction.',
        microphonePermission: false,
      },
    ],
    [
      './plugins/withIqraPackageInstaller',
      {
        distributionMode: DISTRIBUTION_MODE,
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
    updateChannel: UPDATE_CHANNEL,
    distributionMode: DISTRIBUTION_MODE,
    updateManifestUrl: process.env.EXPO_PUBLIC_UPDATE_MANIFEST_URL ?? '',
    updateTrustedOrigins: process.env.EXPO_PUBLIC_UPDATE_TRUSTED_ORIGINS ?? '',
    // Signer continuity is verified directly against the installed Android app's
    // signing certificate via IqraInstallerModule.getInstalledSignerSha256(), so
    // signer config never needs to mutate app.config.ts or alter OTA fingerprints.
    crashReportUrl: process.env.EXPO_PUBLIC_CRASH_REPORT_URL ?? '',
    ...(EAS_PROJECT_ID ? { eas: { projectId: EAS_PROJECT_ID } } : {}),
  },
});
