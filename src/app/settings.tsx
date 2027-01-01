import React, { useState } from 'react';
import { Alert, Modal, Pressable, Switch, TextInput, View } from 'react-native';
import { X } from 'lucide-react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { IqraBookLineIcon, IqraWordmark } from '@/components/brand';
import { ScreenContainer } from '@/components/ScreenContainer';
import { Surface } from '@/components/Surface';
import { UpdateSettingsSection } from '@/components/UpdateSettingsSection';
import { getPublicAppConfig } from '@/core/env';
import { perf } from '@/core/perf';
import {
  clearTelemetryBuffer,
  flushTelemetryReports,
  getTelemetryStatus,
  isAnalyticsOptIn,
  setAnalyticsOptIn,
} from '@/core/telemetry';
import { getSupabaseStatus } from '@/data/supabase/client';
import { saveTelemetryOptIn } from '@/data/sqlite/repositories';
import type { UrduScriptPreference } from '@/domain/models';
import { AiSettingsSection } from '@/features/ai/AiSettingsSection';
import { VoiceSettingsSection } from '@/features/voice/VoiceSettingsSection';
import {
  clearAllLocalUserData,
  DELETE_ACCOUNT_CONFIRM_PHRASE,
  deleteRemoteSupabaseAccount,
  exportLocalUserData,
  signOutAccountOnly,
} from '@/services/accountDataService';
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

  const [analyticsEnabled, setAnalyticsEnabled] = useState(() => isAnalyticsOptIn());
  const [diagNotice, setDiagNotice] = useState<string | null>(null);
  const [dataBusy, setDataBusy] = useState(false);
  const [dataNotice, setDataNotice] = useState<string | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);

  // Explicit permanent remote account deletion confirmation modal
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const navSummary = perf.summarize('navigation_interactive');
  const aiSummary = perf.summarize('ai_total_latency');
  const telemetryStatus = getTelemetryStatus();

  const handleExportLocal = async (): Promise<void> => {
    setDataBusy(true);
    setDataError(null);
    setDataNotice(null);
    try {
      const res = await exportLocalUserData();
      setDataNotice(
        `Exported JSON locally (${res.counts.books} books, ${res.counts.notes} notes, ${res.counts.knowledgeItems} vault items, ${res.counts.flashcards} cards). API keys, raw audio, and images were excluded.`
      );
    } catch (err: unknown) {
      setDataError(err instanceof Error ? err.message : 'Unable to export local data.');
    } finally {
      setDataBusy(false);
    }
  };

  const handleSignOutOnly = async (): Promise<void> => {
    setDataBusy(true);
    setDataError(null);
    try {
      await signOutAccountOnly();
      setDataNotice('Signed out. Your local library and remote account were both preserved.');
    } catch (err: unknown) {
      setDataError(err instanceof Error ? err.message : 'Sign-out failed.');
    } finally {
      setDataBusy(false);
    }
  };

  const handleConfirmClearLocal = (): void => {
    Alert.alert(
      'Clear All Local Data?',
      'This deletes all local books metadata, notes, highlights, bookmarks, Knowledge Vault items, flashcards, history notes, and BYOK API keys stored on this device.\n\nIt does NOT delete a remote Supabase account.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear Local Data',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setDataBusy(true);
              setDataError(null);
              try {
                await clearAllLocalUserData();
                clearTelemetryBuffer();
                setDataNotice(
                  'All local SQLite records and SecureStore API keys were deleted on this device. Remote Supabase account data is unchanged.'
                );
              } catch (err: unknown) {
                setDataError(err instanceof Error ? err.message : 'Failed to clear local data.');
              } finally {
                setDataBusy(false);
              }
            })();
          },
        },
      ]
    );
  };

  const handleDeleteRemoteAccount = async (): Promise<void> => {
    setDataBusy(true);
    setDeleteError(null);
    try {
      await deleteRemoteSupabaseAccount(deleteConfirmText);
      clearTelemetryBuffer();
      setDeleteModalOpen(false);
      setDeleteConfirmText('');
      setDataNotice('Remote Supabase account and local device data were permanently deleted.');
    } catch (err: unknown) {
      setDeleteError(err instanceof Error ? err.message : 'Remote account deletion failed.');
    } finally {
      setDataBusy(false);
    }
  };

  return (
    <ScreenContainer>
      <View style={{ gap: theme.spacing.xs }}>
        <AppText variant="title" accessibilityRole="header">
          Settings
        </AppText>
        <AppText variant="body" tone="secondary">
          Appearance, reading script, privacy controls, updates, and diagnostics.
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
          <AppText variant="caption" tone="muted">
            Perf snapshot (
            {navSummary?.measurementMode === 'release'
              ? 'release build'
              : 'development mode — NOT a release benchmark'}
            ): nav p50 {navSummary ? `${Math.round(navSummary.p50Ms)} ms` : 'n/a'} · AI p50{' '}
            {aiSummary ? `${Math.round(aiSummary.p50Ms)} ms` : 'n/a'}
          </AppText>
          <AppText variant="caption" tone="muted">
            Crash sink: {telemetryStatus.sinkConfigured ? 'HTTPS configured' : 'local buffer only'} ·
            queued: {telemetryStatus.pendingDeliveryCount} · status: {telemetryStatus.lastDeliveryStatus}
          </AppText>

          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              marginTop: 6,
            }}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <AppText variant="label">Opt-in Diagnostics &amp; Crash Delivery</AppText>
              <AppText variant="caption" tone="muted">
                Off by default. Excludes API keys, PII, book text, notes, audio, and transcripts.
              </AppText>
            </View>
            <Switch
              accessibilityLabel="Toggle opt-in privacy-safe diagnostics"
              value={analyticsEnabled}
              onValueChange={(next) => {
                setAnalyticsOptIn(next);
                setAnalyticsEnabled(next);
                void saveTelemetryOptIn(next).catch(() => {});
                setDiagNotice(
                  next
                    ? 'Opt-in diagnostics enabled locally.'
                    : 'Diagnostics disabled immediately and queued reports cleared.'
                );
              }}
              trackColor={{ false: theme.colors.borderStrong, true: theme.colors.accent }}
            />
          </View>

          {analyticsEnabled ? (
            <AppButton
              label="Send Queued Reports"
              variant="ghost"
              onPress={async () => {
                const res = await flushTelemetryReports();
                setDiagNotice(
                  `Status: ${res.status} · delivered ${res.deliveredCount} · remaining ${res.remainingCount}`
                );
              }}
              style={{ alignSelf: 'flex-start' }}
            />
          ) : null}

          {diagNotice ? (
            <AppText variant="caption" tone="accent">
              {diagNotice}
            </AppText>
          ) : null}
        </View>
      </Surface>

      {/* Data Export, Sign-out, Local Wipe & Permanent Remote Deletion */}
      <Surface variant="bordered" padding="xl">
        <View style={{ gap: theme.spacing.md }}>
          <AppText variant="heading" accessibilityRole="header">
            Data &amp; Privacy
          </AppText>
          <AppText variant="bodySmall" tone="secondary">
            • Sign Out keeps local &amp; remote data intact.{'\n'}
            • Clear Local Data wipes this device only.{'\n'}
            • Delete Remote Account permanently deletes your Supabase account &amp; server data.
          </AppText>
          {dataNotice ? (
            <View
              style={{
                borderStartWidth: 3,
                borderStartColor: theme.colors.accent,
                paddingStart: 12,
              }}
            >
              <AppText variant="caption" tone="accent">
                {dataNotice}
              </AppText>
            </View>
          ) : null}
          {dataError ? (
            <View
              style={{
                borderStartWidth: 3,
                borderStartColor: theme.colors.danger,
                paddingStart: 12,
              }}
            >
              <AppText variant="caption" tone="danger">
                {dataError}
              </AppText>
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.sm }}>
            <AppButton
              label="Export Local Data"
              variant="secondary"
              loading={dataBusy}
              onPress={() => void handleExportLocal()}
            />
            {supabaseStatus.configured ? (
              <AppButton
                label="Sign Out"
                variant="secondary"
                disabled={dataBusy}
                onPress={() => void handleSignOutOnly()}
              />
            ) : null}
            <AppButton
              label="Clear Local Data"
              variant="secondary"
              disabled={dataBusy}
              onPress={handleConfirmClearLocal}
            />
            {supabaseStatus.configured ? (
              <AppButton
                label="Delete Remote Account"
                variant="ghost"
                disabled={dataBusy}
                onPress={() => {
                  setDeleteConfirmText('');
                  setDeleteError(null);
                  setDeleteModalOpen(true);
                }}
              />
            ) : null}
          </View>
        </View>
      </Surface>

      <AiSettingsSection />

      <UpdateSettingsSection />

      <VoiceSettingsSection />

      {/* About اقرأ */}
      <Surface variant="subtle" padding="xl">
        <View style={{ alignItems: 'center', gap: theme.spacing.sm }}>
          <IqraWordmark variant="primary" size={56} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 }}>
            <IqraBookLineIcon size={18} color={theme.brand.burnishedGold} />
            <AppText variant="label" tone="accent" style={{ letterSpacing: 1 }}>
              اقرأ • IQRA
            </AppText>
          </View>
          <AppText variant="bodySmall" tone="secondary" align="center">
            Reading, learning and knowledge companion
          </AppText>
          <AppText variant="caption" tone="muted" align="center">
            Read • Understand • Discuss • Reflect • Remember • Apply
          </AppText>
          <View
            style={{
              width: '100%',
              borderTopWidth: 1,
              borderTopColor: theme.colors.border,
              paddingTop: theme.spacing.md,
              marginTop: theme.spacing.xs,
            }}
          >
            <AppText variant="caption" tone="muted" align="center">
              Iqra is a reading and learning companion, not a substitute for qualified Islamic
              scholarship. For personal or consequential religious rulings, please consult a
              qualified scholar.
            </AppText>
          </View>
        </View>
      </Surface>

      {/* Explicit permanent remote account deletion confirmation modal */}
      <Modal
        visible={deleteModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setDeleteModalOpen(false)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(18, 22, 20, 0.55)',
            justifyContent: 'flex-end',
          }}
        >
          <View
            style={{
              backgroundColor: theme.colors.surface,
              borderTopWidth: 1,
              borderTopColor: theme.colors.border,
              padding: theme.spacing.lg,
              gap: theme.spacing.md,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <AppText variant="heading" tone="danger">
                Delete Remote Account Permanently
              </AppText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close delete account confirmation"
                onPress={() => setDeleteModalOpen(false)}
                style={{ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}
              >
                <X size={20} color={theme.colors.textPrimary} strokeWidth={1.75} />
              </Pressable>
            </View>
            <AppText variant="bodySmall" tone="secondary">
              This calls the authenticated `delete-account` Edge Function to permanently delete your
              remote Supabase account, owned rooms, and synced records, then clears local data on
              this device. If the server request fails, your local data is kept safe.
            </AppText>
            <AppText variant="caption" tone="warning">
              Type {DELETE_ACCOUNT_CONFIRM_PHRASE} to confirm:
            </AppText>
            <TextInput
              value={deleteConfirmText}
              onChangeText={setDeleteConfirmText}
              autoCapitalize="characters"
              placeholder={DELETE_ACCOUNT_CONFIRM_PHRASE}
              placeholderTextColor={theme.colors.textMuted}
              style={{
                minHeight: 46,
                borderWidth: 1,
                borderColor: theme.colors.danger,
                borderRadius: theme.radii.md,
                paddingHorizontal: 12,
                color: theme.colors.textPrimary,
                backgroundColor: theme.colors.surfaceElevated,
                fontSize: 15,
              }}
            />
            {deleteError ? (
              <AppText variant="caption" tone="danger">
                {deleteError}
              </AppText>
            ) : null}
            <AppButton
              label="Permanently Delete Account"
              loading={dataBusy}
              disabled={deleteConfirmText.trim() !== DELETE_ACCOUNT_CONFIRM_PHRASE}
              onPress={() => void handleDeleteRemoteAccount()}
            />
          </View>
        </View>
      </Modal>
    </ScreenContainer>
  );
}
