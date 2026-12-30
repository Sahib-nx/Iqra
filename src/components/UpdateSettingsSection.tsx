import React, { useRef, useState } from 'react';
import { View } from 'react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { Surface } from '@/components/Surface';
import { getPublicAppConfig } from '@/core/env';
import {
  downloadAndVerifyApk,
  fetchUpdateManifest,
  getInstalledAppVersion,
  getInstalledRuntimeInfo,
  openInstallPermissionSettings,
  resolveUpdateAction,
  stageCompatibleOtaSilently,
  verifyAndInstallApk,
  type ApkDownloadHandle,
  type UpdateAction,
} from '@/services/updateService';
import { useTheme } from '@/theme/ThemeProvider';

export function UpdateSettingsSection(): React.JSX.Element {
  const { theme } = useTheme();
  const config = getPublicAppConfig();
  const installed = getInstalledAppVersion();
  const runtimeInfo = getInstalledRuntimeInfo();
  const manifestUrl = installed.manifestUrl;
  const trustedOrigins = installed.trustedOrigins;

  const [checking, setChecking] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [paused, setPaused] = useState(false);
  const [progress, setProgress] = useState(0);
  const [downloadedUri, setDownloadedUri] = useState<string | null>(null);
  const [needsUnknownSources, setNeedsUnknownSources] = useState(false);
  const [action, setAction] = useState<UpdateAction | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const downloadHandleRef = useRef<ApkDownloadHandle | null>(null);

  const handleCheck = async (): Promise<void> => {
    setChecking(true);
    setError(null);
    setNotice(null);
    setAction(null);
    setNeedsUnknownSources(false);
    try {
      if (!manifestUrl.trim()) {
        if (runtimeInfo.isOtaEnabled) {
          const ota = await stageCompatibleOtaSilently();
          setNotice(ota.message);
        } else {
          setNotice(
            'Update manifest URL is not configured yet (EXPO_PUBLIC_UPDATE_MANIFEST_URL). OTA and APK checks remain safely disabled in this build.'
          );
        }
        return;
      }

      const manifest = await fetchUpdateManifest(manifestUrl, trustedOrigins);
      const next = resolveUpdateAction({
        installedVersionCode: installed.versionCode,
        installedRuntimeVersion: runtimeInfo.runtimeVersion,
        installedChannel: runtimeInfo.channel ?? installed.updateChannel,
        distributionMode: config.distributionMode,
        manifest,
        trustedOrigins,
      });
      setAction(next);
      if (next.type === 'up_to_date') {
        setNotice(next.reason);
      } else if (next.type === 'blocked') {
        setError(next.reason);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to check for updates.');
    } finally {
      setChecking(false);
    }
  };

  const handleStageOta = async (): Promise<void> => {
    setError(null);
    setNotice(null);
    try {
      const res = await stageCompatibleOtaSilently();
      setNotice(res.message);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'OTA update failed.');
    }
  };

  const handleDownloadApk = async (): Promise<void> => {
    if (!action || action.type !== 'native_apk') return;
    setDownloading(true);
    setPaused(false);
    setProgress(0);
    setDownloadedUri(null);
    setNeedsUnknownSources(false);
    setError(null);
    setNotice(null);

    const handle = downloadAndVerifyApk({
      apkUrl: action.apkUrl,
      expectedSha256: action.apkSha256,
      trustedOrigins,
      expectedSizeBytes: action.apkSizeBytes,
      onProgress: (p) => setProgress(p),
    });
    downloadHandleRef.current = handle;

    try {
      const { fileUri } = await handle.promise;
      setDownloadedUri(fileUri);
      setNotice('SHA-256 verified. Tap Install Update to open the Android PackageInstaller session.');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'APK download failed.';
      if (msg.toLowerCase().includes('paused')) {
        setPaused(true);
        setNotice('Download paused. Tap Resume to continue.');
      } else {
        setError(msg);
      }
    } finally {
      downloadHandleRef.current = null;
      setDownloading(false);
    }
  };

  const handleInstallVerifiedApk = async (): Promise<void> => {
    if (!downloadedUri || !action || action.type !== 'native_apk') return;
    setError(null);
    setNeedsUnknownSources(false);
    // Installed app's native signing cert is verified authoritatively inside
    // verifyAndInstallApk(); manifest expectedSignerSha256 provides secondary parity.
    const res = await verifyAndInstallApk({
      fileUri: downloadedUri,
      installedVersionCode: installed.versionCode,
      expectedSignerSha256: action.expectedSignerSha256,
    });
    if (res.status === 'permission_denied') {
      setNeedsUnknownSources(true);
      setError(res.message);
    } else if (res.status === 'success' || res.status === 'pending_user_action') {
      setNotice(res.message);
    } else {
      setError(res.message);
    }
  };

  return (
    <Surface variant="bordered" padding="xl">
      <View style={{ gap: theme.spacing.md }}>
        <AppText variant="heading" accessibilityRole="header">
          App Updates
        </AppText>
        <AppText variant="bodySmall" tone="secondary">
          Version {installed.versionName} (code {installed.versionCode}) · Distribution:{' '}
          {config.distributionMode} · Runtime: {runtimeInfo.runtimeVersion.slice(0, 16)}
          {runtimeInfo.channel ? ` · Channel: ${runtimeInfo.channel}` : ''}
          {runtimeInfo.updateId ? ` · OTA: ${runtimeInfo.updateId.slice(0, 8)}` : ''}
        </AppText>
        <AppText variant="caption" tone="muted">
          Compatible JS-only updates download silently via Expo OTA and apply on your next cold
          restart. Native updates verify HTTPS origin, size, SHA-256, package ID, versionCode, and
          signing key before opening Android PackageInstaller.
        </AppText>

        {notice ? (
          <View style={{ borderStartWidth: 3, borderStartColor: theme.colors.accent, paddingStart: 12 }}>
            <AppText variant="caption" tone="accent">
              {notice}
            </AppText>
          </View>
        ) : null}

        {error ? (
          <View style={{ borderStartWidth: 3, borderStartColor: theme.colors.danger, paddingStart: 12 }}>
            <AppText variant="caption" tone="danger">
              {error}
            </AppText>
          </View>
        ) : null}

        {action && (action.type === 'ota_compatible' || action.type === 'native_apk') ? (
          <Surface variant="subtle" padding="md">
            <View style={{ gap: 6 }}>
              <AppText variant="caption" tone="highlight">
                UPDATE AVAILABLE · v{action.manifest.versionName} (code {action.manifest.versionCode})
              </AppText>
              {action.manifest.releaseNotes ? (
                <AppText variant="bodySmall" tone="secondary">
                  {action.manifest.releaseNotes}
                </AppText>
              ) : null}
            </View>
          </Surface>
        ) : null}

        {downloading ? (
          <View style={{ gap: 8 }}>
            <View
              style={{
                height: 6,
                backgroundColor: theme.colors.border,
                borderRadius: 3,
                overflow: 'hidden',
              }}
            >
              <View
                style={{
                  height: 6,
                  width: `${Math.round(progress * 100)}%`,
                  backgroundColor: theme.colors.accent,
                }}
              />
            </View>
            <AppText variant="caption" tone="muted">
              Downloading signed APK… {Math.round(progress * 100)}%
            </AppText>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <AppButton
                label="Pause"
                variant="secondary"
                onPress={() => void downloadHandleRef.current?.pause()}
              />
              <AppButton
                label="Cancel"
                variant="ghost"
                onPress={() => {
                  downloadHandleRef.current?.cancel();
                  downloadHandleRef.current = null;
                  setDownloading(false);
                  setProgress(0);
                  setNotice('Download cancelled and temporary APK removed.');
                }}
              />
            </View>
          </View>
        ) : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.sm }}>
            <AppButton
              label="Check for Updates"
              variant="secondary"
              loading={checking}
              onPress={() => void handleCheck()}
            />
            {action?.type === 'ota_compatible' ? (
              <AppButton label="Update Now" onPress={() => void handleStageOta()} />
            ) : null}
            {action?.type === 'native_apk' && !downloadedUri ? (
              <>
                <AppButton
                  label={paused ? 'Resume Download' : error ? 'Retry Download' : 'Update Now'}
                  onPress={() => void handleDownloadApk()}
                />
                <AppButton
                  label="Later"
                  variant="ghost"
                  onPress={() => {
                    setAction(null);
                    setNotice('Update deferred. Check again anytime in Settings.');
                  }}
                />
              </>
            ) : null}
            {downloadedUri ? (
              <AppButton label="Install Update" onPress={() => void handleInstallVerifiedApk()} />
            ) : null}
            {needsUnknownSources ? (
              <AppButton
                label="Open Install Settings"
                variant="secondary"
                onPress={() => void openInstallPermissionSettings()}
              />
            ) : null}
          </View>
        )}

        {action?.type === 'play_store_managed' ? (
          <AppText variant="caption" tone="muted">
            Native update v{action.manifest.versionName} is managed by Google Play.
          </AppText>
        ) : null}
      </View>
    </Surface>
  );
}
