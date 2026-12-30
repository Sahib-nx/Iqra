import React from 'react';
import { View } from 'react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { PlaceholderSection } from '@/components/PlaceholderSection';
import { ScreenContainer } from '@/components/ScreenContainer';
import { Surface } from '@/components/Surface';
import { getPublicAppConfig } from '@/core/env';
import { getSupabaseStatus } from '@/data/supabase/client';
import type { UrduScriptPreference } from '@/domain/models';
import { AiSettingsSection } from '@/features/ai/AiSettingsSection';
import { usePreferencesStore } from '@/store/usePreferencesStore';
import { useTheme, type ColorModePreference } from '@/theme/ThemeProvider';

const THEME_OPTIONS: readonly { key: ColorModePreference; label: string }[] = [
  { key: 'system', label: 'System' },
  { key: 'light', label: 'Light' },
  { key: 'dark', label: 'Dark' },
];

const URDU_OPTIONS: readonly { key: UrduScriptPreference; label: string }[] = [
  { key: 'nastaliq', label: 'Nastaliq (Default)' },
  { key: 'naskh', label: 'Naskh' },
];

export default function SettingsScreen(): React.JSX.Element {
  const { theme, colorMode, setColorMode, layout, isRtl, reducedMotion } = useTheme();
  const urduScript = usePreferencesStore((s) => s.urduScript);
  const setUrduScript = usePreferencesStore((s) => s.setUrduScript);
  const config = getPublicAppConfig();
  const supabaseStatus = getSupabaseStatus();

  return (
    <ScreenContainer>
      <View style={{ gap: theme.spacing.xs }}>
        <AppText variant="title" accessibilityRole="header">
          Settings
        </AppText>
        <AppText variant="body" tone="secondary">
          Appearance, reading script, local guest mode, and diagnostics.
        </AppText>
      </View>

      <Surface variant="bordered" padding="xl">
        <View style={{ gap: theme.spacing.md }}>
          <AppText variant="heading" accessibilityRole="header">
            Appearance
          </AppText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.sm }}>
            {THEME_OPTIONS.map((option) => (
              <AppButton
                key={option.key}
                label={option.label}
                variant={colorMode === option.key ? 'primary' : 'secondary'}
                onPress={() => setColorMode(option.key)}
                accessibilityLabel={`Switch theme to ${option.label}`}
              />
            ))}
          </View>
        </View>
      </Surface>

      <Surface variant="bordered" padding="xl">
        <View style={{ gap: theme.spacing.md }}>
          <AppText variant="heading" accessibilityRole="header">
            Urdu Reading Script
          </AppText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.sm }}>
            {URDU_OPTIONS.map((option) => (
              <AppButton
                key={option.key}
                label={option.label}
                variant={urduScript === option.key ? 'primary' : 'secondary'}
                onPress={() => void setUrduScript(option.key)}
                accessibilityLabel={`Set Urdu reading script to ${option.label}`}
              />
            ))}
          </View>
          <AppText variant="readerBody" language="ur" urduScript={urduScript}>
            اقرأ — پڑھنے اور سیکھنے کا پرامن ساتھی
          </AppText>
        </View>
      </Surface>

      <Surface variant="subtle" padding="xl">
        <View style={{ gap: theme.spacing.sm }}>
          <AppText variant="heading" accessibilityRole="header">
            Sync &amp; Diagnostics
          </AppText>
          <AppText variant="bodySmall" tone="secondary">
            Account &amp; Sync:{' '}
            {supabaseStatus.configured
              ? 'Supabase configured'
              : 'Remote sync disabled — local-only guest mode'}
          </AppText>
          <AppText variant="bodySmall" tone="secondary">
            Environment: {config.appEnv} ({config.distributionMode} distribution)
          </AppText>
          <AppText variant="bodySmall" tone="secondary">
            Window class: {layout.sizeClass} ({Math.round(layout.width)}×{Math.round(layout.height)} dp,{' '}
            {layout.navigationMode})
          </AppText>
          <AppText variant="bodySmall" tone="secondary">
            Direction: {isRtl ? 'RTL' : 'LTR'} · Reduced motion: {reducedMotion ? 'On' : 'Off'}
          </AppText>
        </View>
      </Surface>

      <AiSettingsSection />

      <PlaceholderSection
        title="App updates (not implemented yet)"
        phaseLabel="Future Release Requirement"
        description="Runtime compatibility uses the Expo fingerprint policy. The unified OTA + native APK update interface is planned and not active yet."
      />

      <PlaceholderSection
        title="Voice & speech"
        phaseLabel="Planned — Phase 3"
        description="Urdu/Arabic speech recognition, transcript preservation, and read-aloud voice controls are deferred to Phase 3."
      />
    </ScreenContainer>
  );
}
