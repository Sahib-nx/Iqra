const { withAndroidManifest } = require('@expo/config-plugins');

const PERMISSION_NAME = 'android.permission.REQUEST_INSTALL_PACKAGES';

/**
 * Distribution-aware Expo config plugin:
 * - direct builds: adds REQUEST_INSTALL_PACKAGES for the signed APK PackageInstaller updater.
 * - play builds: explicitly REMOVES REQUEST_INSTALL_PACKAGES to satisfy Google Play policy.
 */
module.exports = function withIqraPackageInstaller(config, options = {}) {
  const distributionMode = options.distributionMode === 'play' ? 'play' : 'direct';

  return withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;
    const existing = Array.isArray(manifest['uses-permission'])
      ? manifest['uses-permission']
      : [];

    if (distributionMode === 'play') {
      manifest['uses-permission'] = existing.filter(
        (entry) => entry?.$?.['android:name'] !== PERMISSION_NAME
      );
    } else {
      const hasPermission = existing.some(
        (entry) => entry?.$?.['android:name'] === PERMISSION_NAME
      );
      if (!hasPermission) {
        existing.push({ $: { 'android:name': PERMISSION_NAME } });
      }
      manifest['uses-permission'] = existing;
    }

    return modConfig;
  });
};
