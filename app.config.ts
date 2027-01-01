import type { ExpoConfig, ConfigContext } from 'expo/config';
import appVersion from './app-version.json';

const APP_ENV = process.env.EXPO_PUBLIC_APP_ENV ?? 'development';
const DISTRIBUTION_MODE = process.env.IQRA_DISTRIBUTION_MODE === 'play' ? 'play' : 'direct';
const APP_VERSION = process.env.IQRA_APP_VERSION?.trim() || appVersion.version;
const parsedVersionCode = Number.parseInt(
  process.env.IQRA_ANDROID_VERSION_CODE ?? String(appVersion.versionCode),
  10
);
const ANDROID_VERSION_CODE =
  Number.isInteger(parsedVersionCode) && parsedVersionCode >= 1
    ? parsedVersionCode
    : appVersion.versionCode;
const EAS_PROJECT_ID = process.env.EXPO_PUBLIC_EAS_PROJECT_ID?.trim() || '';
const UPDATES_ENABLED = EAS_PROJECT_ID.length > 0;
const UPDATE_CHANNEL =
  APP_ENV === 'production' ? 'production' : APP_ENV === 'preview' ? 'preview' : 'development';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: APP_ENV === 'production' ? 'اقرأ' : APP_ENV === 'preview' ? 'اقرأ Preview' : 'اقرأ Dev',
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
      backgroundColor: '#0A3A2A',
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
          'Allow اقرأ to record voice questions for reading-companion transcription.',
        enableBackgroundRecording: false,
      },
    ],
    [
      'expo-image-picker',
      {
        photosPermission:
          'Allow اقرأ to select a book-page photo for optional OCR text extraction.',
        cameraPermission:
          'Allow اقرأ to capture a printed book page for optional OCR text extraction.',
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
      'expo-build-properties',
      {
        android: {
          // Drop emulator-only x86/x86_64 ABIs (~51.06 MB measured on v0.1.0-code1 APK)
          // while preserving both modern 64-bit and legacy 32-bit Android phones/tablets.
          buildArchs: APP_ENV === 'development' ? ['arm64-v8a', 'armeabi-v7a', 'x86_64'] : ['arm64-v8a', 'armeabi-v7a'],
          // Enable R8 code shrinking and unused Android resource removal in release builds.
          enableMinifyInReleaseBuilds: true,
          enableShrinkResourcesInReleaseBuilds: true,
          // Keep direct APK downloads compact (~25 MB native + ~3.8 MB JS bundle savings measured);
          // Google Play AAB builds keep uncompressed modern packaging because Play compresses & splits per ABI.
          useLegacyPackaging: DISTRIBUTION_MODE === 'direct',
          enableBundleCompression: DISTRIBUTION_MODE === 'direct',
          // Iqra does not render animated GIFs; keep WebP enabled for photos/OCR.
          gifEnabled: false,
          webpEnabled: true,
          // Disable network inspector hook in release builds for size and privacy.
          networkInspector: APP_ENV === 'development',
          // Protect our local PackageInstaller Expo module from R8 reflection stripping.
          extraProguardRules: '-keep class com.iqra.installer.** { *; }',
        },
      },
    ],
    [
      'expo-splash-screen',
      {
        backgroundColor: '#F7F4EE',
        image: './assets/images/splash-icon.png',
        imageWidth: 196,
        dark: {
          backgroundColor: '#0B221A',
          image: './assets/images/splash-icon.png',
        },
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
