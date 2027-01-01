import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus, View } from 'react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { getPublicAppConfig } from '@/core/env';
import {
  fetchUpdateManifest,
  getInstalledAppVersion,
  getInstalledRuntimeInfo,
  resolveUpdateAction,
  shouldRunAutoUpdateCheck,
  stageCompatibleOtaSilently,
  type UpdateManifest,
} from '@/services/updateService';
import { useTheme } from '@/theme/ThemeProvider';

export interface UpdatePromptBannerProps {
  /** Never interrupt active reading or open modals */
  suppressed?: boolean;
  onOpenSettings: () => void;
}

/**
 * Throttled startup + foreground update checker:
 * - Compatible OTA updates stage SILENTLY and apply on next natural cold restart
 *   (no popup, no forced reload).
 * - Native APK updates show a calm non-blocking banner (Update Available · Later · Update Now).
 */
export function UpdatePromptBanner({
  suppressed = false,
  onOpenSettings,
}: UpdatePromptBannerProps): React.JSX.Element | null {
  const { theme } = useTheme();
  const [nativeManifest, setNativeManifest] = useState<UpdateManifest | null>(null);
  const [dismissedCode, setDismissedCode] = useState<number | null>(null);
  const lastCheckRef = useRef<number | null>(null);

  const runCheck = useCallback(async () => {
    const installed = getInstalledAppVersion();
    const now = Date.now();
    if (!shouldRunAutoUpdateCheck({ lastCheckedAtMs: lastCheckRef.current, nowMs: now })) {
      return;
    }

    try {
      const config = getPublicAppConfig();
      const runtime = getInstalledRuntimeInfo();

      if (!installed.manifestUrl) {
        if (runtime.isOtaEnabled) {
          // Silent background check via EAS Update — no popup, applies on next restart
          await stageCompatibleOtaSilently().catch(() => {});
        }
        lastCheckRef.current = now;
        return;
      }

      const manifest = await fetchUpdateManifest(installed.manifestUrl, installed.trustedOrigins);
      lastCheckRef.current = now;
      const decision = resolveUpdateAction({
        installedVersionCode: installed.versionCode,
        installedRuntimeVersion: runtime.runtimeVersion,
        installedChannel: runtime.channel ?? installed.updateChannel,
        distributionMode: config.distributionMode,
        manifest,
        trustedOrigins: installed.trustedOrigins,
      });

      if (decision.type === 'ota_compatible') {
        // Silent background download — NEVER reload mid-reading or show a popup
        await stageCompatibleOtaSilently().catch(() => {});
      } else if (decision.type === 'native_apk') {
        setNativeManifest(decision.manifest);
      }
    } catch {
      // Quiet non-blocking check failure; user remains offline-capable
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void runCheck();
    }, 0);
    const sub = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state === 'active') {
        void runCheck();
      }
    });
    return () => {
      clearTimeout(t);
      sub.remove();
    };
  }, [runCheck]);

  if (suppressed || !nativeManifest || dismissedCode === nativeManifest.versionCode) {
    return null;
  }

  return (
    <View
      style={{
        backgroundColor: theme.colors.surface,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
        paddingHorizontal: theme.spacing.lg,
        paddingVertical: theme.spacing.sm,
        gap: 4,
      }}
    >
      <AppText variant="caption" tone="highlight">
        UPDATE AVAILABLE · v{nativeManifest.versionName}
      </AppText>
      {nativeManifest.releaseNotes ? (
        <AppText variant="caption" tone="secondary" numberOfLines={2}>
          {nativeManifest.releaseNotes}
        </AppText>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 2 }}>
        <AppButton label="Update Now" onPress={onOpenSettings} />
        <AppButton
          label="Later"
          variant="ghost"
          onPress={() => setDismissedCode(nativeManifest.versionCode)}
        />
      </View>
    </View>
  );
}
