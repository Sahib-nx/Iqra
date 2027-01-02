import React, { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { ChevronDown, ChevronUp, ExternalLink } from 'lucide-react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { Surface } from '@/components/Surface';
import {
  createSqliteExplanationCache,
  DEFAULT_AI_USER_SETTINGS,
  getAiUserSettings,
  saveAiUserSettings,
} from '@/data/sqlite/aiRepositories';
import { aiKeyStore, validateApiKeyInput } from '@/services/aiKeyStore';
import { useTheme } from '@/theme/ThemeProvider';
import { testGeminiConnection } from './adapters/geminiAdapter';
import { testNvidiaConnection } from './adapters/nvidiaAdapter';
import { getModelsForProvider } from './modelRegistry';
import type { AiProviderId, AiTargetLanguage, AiUserSettings } from './types';

interface ProviderCardState {
  maskedKey: string | null;
  draftKey: string;
  saving: boolean;
  testing: boolean;
  statusText: string | null;
  statusTone: 'accent' | 'danger' | 'warning' | 'muted';
}

const INITIAL_CARD_STATE: ProviderCardState = {
  maskedKey: null,
  draftKey: '',
  saving: false,
  testing: false,
  statusText: null,
  statusTone: 'muted',
};

const GEMINI_MODELS = getModelsForProvider('gemini');
const NVIDIA_MODELS = getModelsForProvider('nvidia');

export interface ProviderSetupGuide {
  provider: AiProviderId;
  buttonLabel: string;
  url: string;
  intro: string;
  steps: readonly string[];
  modelNote?: string;
}

export const PROVIDER_SETUP_GUIDES: Record<AiProviderId, ProviderSetupGuide> = {
  gemini: {
    provider: 'gemini',
    buttonLabel: 'Get Gemini API Key',
    url: 'https://aistudio.google.com/app/apikey',
    intro: 'Use your own personal Google Gemini API key. It is stored securely on this device only.',
    steps: [
      'Tap "Get Gemini API Key" below and sign in with your Google account.',
      'Click "Create API key" in Google AI Studio.',
      'Copy the generated key.',
      'Paste it into the field above, tap Save Key, then tap Test Connection.',
    ],
  },
  nvidia: {
    provider: 'nvidia',
    buttonLabel: 'Get NVIDIA API Key',
    url: 'https://build.nvidia.com/settings/api-keys',
    intro: 'Optional backup provider using your own personal NVIDIA NIM API key.',
    modelNote:
      'اقرأ uses z-ai/glm-5.3-flash on NVIDIA NIM for supported text and vision tasks. Urdu audio transcription stays on Gemini.',
    steps: [
      'Tap "Get NVIDIA API Key" below and sign in to NVIDIA Build.',
      'Click "Generate API Key" and copy the key (starts with nvapi-).',
      'Paste it into the field above, tap Save Key, then tap Test Connection.',
      'Enable the toggle above to allow backup failover when Gemini hits limits.',
    ],
  },
};

export function AiSettingsSection(): React.JSX.Element {
  const { theme } = useTheme();
  const [settings, setSettings] = useState<AiUserSettings>(DEFAULT_AI_USER_SETTINGS);
  const [geminiState, setGeminiState] = useState<ProviderCardState>(INITIAL_CARD_STATE);
  const [nvidiaState, setNvidiaState] = useState<ProviderCardState>(INITIAL_CARD_STATE);
  const [expandedGuide, setExpandedGuide] = useState<AiProviderId | null>(null);
  const [cacheNotice, setCacheNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [loadedSettings, geminiPreview, nvidiaPreview] = await Promise.all([
        getAiUserSettings(),
        aiKeyStore.getMaskedPreview('gemini'),
        aiKeyStore.getMaskedPreview('nvidia'),
      ]);
      setSettings(loadedSettings);
      setGeminiState((prev) => ({ ...prev, maskedKey: geminiPreview }));
      setNvidiaState((prev) => ({ ...prev, maskedKey: nvidiaPreview }));
    } catch {
      // Keep safe defaults if SecureStore/SQLite is temporarily unavailable
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const updateSettings = async (patch: Partial<AiUserSettings>): Promise<void> => {
    const next = { ...settings, ...patch };
    setSettings(next);
    try {
      await saveAiUserSettings(next);
    } catch {
      // Keep UI responsive; settings will retry on next change
    }
  };

  const setProviderState = (
    provider: AiProviderId,
    updater: (prev: ProviderCardState) => ProviderCardState
  ): void => {
    if (provider === 'gemini') {
      setGeminiState(updater);
    } else {
      setNvidiaState(updater);
    }
  };

  const handleSaveKey = async (provider: AiProviderId): Promise<void> => {
    const current = provider === 'gemini' ? geminiState : nvidiaState;
    const validation = validateApiKeyInput(current.draftKey);
    if (!validation.valid) {
      setProviderState(provider, (prev) => ({
        ...prev,
        statusText: validation.error,
        statusTone: 'danger',
      }));
      return;
    }

    setProviderState(provider, (prev) => ({ ...prev, saving: true, statusText: null }));
    try {
      const masked = await aiKeyStore.setKey(provider, validation.cleaned);
      // Clear draft immediately so raw key never lingers in component state
      setProviderState(provider, (prev) => ({
        ...prev,
        maskedKey: masked,
        draftKey: '',
        saving: false,
        statusText: `Saved securely on this device (${masked}).`,
        statusTone: 'accent',
      }));
      if (provider === 'nvidia' && !settings.nvidiaEnabled) {
        await updateSettings({ nvidiaEnabled: true });
      }
      if (provider === 'gemini' && !settings.geminiEnabled) {
        await updateSettings({ geminiEnabled: true });
      }
    } catch (err: unknown) {
      setProviderState(provider, (prev) => ({
        ...prev,
        saving: false,
        statusText: err instanceof Error ? err.message : 'Unable to save key securely.',
        statusTone: 'danger',
      }));
    }
  };

  const handleDeleteKey = async (provider: AiProviderId): Promise<void> => {
    setProviderState(provider, (prev) => ({ ...prev, saving: true, statusText: null }));
    try {
      await aiKeyStore.deleteKey(provider);
      setProviderState(provider, (prev) => ({
        ...prev,
        maskedKey: null,
        draftKey: '',
        saving: false,
        statusText: 'Key removed from this device.',
        statusTone: 'muted',
      }));
      if (provider === 'nvidia') {
        await updateSettings({ nvidiaEnabled: false });
      }
    } catch {
      setProviderState(provider, (prev) => ({
        ...prev,
        saving: false,
        statusText: 'Could not remove key from secure storage.',
        statusTone: 'danger',
      }));
    }
  };

  const handleTestKey = async (provider: AiProviderId): Promise<void> => {
    setProviderState(provider, (prev) => ({ ...prev, testing: true, statusText: 'Testing connection…', statusTone: 'muted' }));
    try {
      const storedKey = await aiKeyStore.getKey(provider);
      if (!storedKey) {
        setProviderState(provider, (prev) => ({
          ...prev,
          testing: false,
          statusText: 'Save an API key before testing.',
          statusTone: 'warning',
        }));
        return;
      }

      if (provider === 'gemini') {
        const result = await testGeminiConnection({ apiKey: storedKey, model: settings.geminiModel });
        if (result.ok) {
          setProviderState(provider, (prev) => ({
            ...prev,
            testing: false,
            statusText: `Connection verified (${result.latencyMs} ms).`,
            statusTone: 'accent',
          }));
        } else {
          setProviderState(provider, (prev) => ({
            ...prev,
            testing: false,
            statusText: result.error.message,
            statusTone: 'danger',
          }));
        }
      } else {
        const result = await testNvidiaConnection({ apiKey: storedKey, model: settings.nvidiaModel });
        if (result.ok) {
          const statusText = result.inferenceVerified
            ? `Inference verified — first content: ${result.firstContentMs ?? result.latencyMs} ms, total: ${result.latencyMs} ms.`
            : `Connection verified (${result.latencyMs} ms).`;
          setProviderState(provider, (prev) => ({
            ...prev,
            testing: false,
            statusText,
            statusTone: 'accent',
          }));
        } else {
          setProviderState(provider, (prev) => ({
            ...prev,
            testing: false,
            statusText: result.error.message,
            statusTone: 'danger',
          }));
        }
      }
    } catch {
      setProviderState(provider, (prev) => ({
        ...prev,
        testing: false,
        statusText: 'Connection test failed. Check your network.',
        statusTone: 'danger',
      }));
    }
  };

  const handleClearCache = async (): Promise<void> => {
    try {
      const cache = createSqliteExplanationCache();
      await cache.clear();
      setCacheNotice('Cached explanations cleared.');
    } catch {
      setCacheNotice('Could not clear cached explanations.');
    }
  };

  const renderProviderCard = (params: {
    provider: AiProviderId;
    title: string;
    subtitle: string;
    state: ProviderCardState;
    enabled: boolean;
    selectedModel: string;
    models: readonly { id: string; label: string }[];
    placeholder: string;
    onToggleEnabled: () => void;
    onSelectModel: (modelId: string) => void;
  }): React.JSX.Element => (
    <Surface variant="bordered" padding="xl">
      <View style={{ gap: theme.spacing.md }}>
        <View style={styles.rowBetween}>
          <View style={{ flex: 1, gap: 2 }}>
            <AppText variant="heading" accessibilityRole="header">
              {params.title}
            </AppText>
            <AppText variant="caption" tone="muted">
              {params.subtitle}
            </AppText>
          </View>
          <Pressable
            accessibilityRole="switch"
            accessibilityState={{ checked: params.enabled }}
            accessibilityLabel={`Toggle ${params.title}`}
            onPress={params.onToggleEnabled}
            style={[
              styles.toggleChip,
              {
                borderColor: params.enabled ? theme.colors.accent : theme.colors.borderStrong,
                backgroundColor: params.enabled
                  ? theme.colors.accentSubtle
                  : theme.colors.surfaceSubtle,
                borderRadius: theme.radii.sm,
              },
            ]}
          >
            <AppText variant="caption" tone={params.enabled ? 'accent' : 'secondary'}>
              {params.enabled ? 'Enabled' : 'Disabled'}
            </AppText>
          </Pressable>
        </View>

        <View style={{ gap: theme.spacing.xs }}>
          <AppText variant="caption" tone="secondary">
            Stored key:{' '}
            {params.state.maskedKey ? params.state.maskedKey : 'Not configured'}
          </AppText>
          <TextInput
            value={params.state.draftKey}
            onChangeText={(text) =>
              setProviderState(params.provider, (prev) => ({ ...prev, draftKey: text }))
            }
            placeholder={params.state.maskedKey ? 'Paste new key to replace' : params.placeholder}
            placeholderTextColor={theme.colors.textMuted}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel={`${params.title} API key input`}
            style={[
              styles.input,
              {
                borderColor: theme.colors.borderStrong,
                backgroundColor: theme.colors.surfaceElevated,
                color: theme.colors.textPrimary,
                borderRadius: theme.radii.md,
              },
            ]}
          />
        </View>

        <View style={styles.buttonRow}>
          <AppButton
            label={params.state.maskedKey ? 'Replace Key' : 'Save Key'}
            onPress={() => void handleSaveKey(params.provider)}
            loading={params.state.saving}
            accessibilityLabel={`Save ${params.title} key`}
          />
          <AppButton
            label="Test Connection"
            variant="secondary"
            onPress={() => void handleTestKey(params.provider)}
            loading={params.state.testing}
            disabled={!params.state.maskedKey}
            accessibilityLabel={`Test ${params.title} connection`}
          />
          {params.state.maskedKey ? (
            <AppButton
              label="Delete"
              variant="ghost"
              onPress={() => void handleDeleteKey(params.provider)}
              accessibilityLabel={`Delete ${params.title} key`}
            />
          ) : null}
        </View>

        {params.state.statusText ? (
          <AppText variant="caption" tone={params.state.statusTone}>
            {params.state.statusText}
          </AppText>
        ) : null}

        <View style={{ gap: theme.spacing.xs }}>
          <AppText variant="caption" tone="secondary">
            Model
          </AppText>
          <View style={styles.buttonRow}>
            {params.models.map((m) => (
              <AppButton
                key={m.id}
                label={m.label}
                variant={params.selectedModel === m.id ? 'primary' : 'secondary'}
                onPress={() => params.onSelectModel(m.id)}
                accessibilityLabel={`Select ${m.label}`}
              />
            ))}
          </View>
        </View>

        {(() => {
          const guide = PROVIDER_SETUP_GUIDES[params.provider];
          const isOpen = expandedGuide === params.provider;
          return (
            <View
              style={{
                borderTopWidth: 1,
                borderTopColor: theme.colors.border,
                paddingTop: theme.spacing.sm,
                gap: theme.spacing.sm,
              }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: isOpen }}
                accessibilityLabel={`How to get a ${params.title} API key`}
                onPress={() => setExpandedGuide((cur) => (cur === params.provider ? null : params.provider))}
                style={styles.rowBetween}
              >
                <AppText variant="caption" tone="accent">
                  How to get a key
                </AppText>
                {isOpen ? (
                  <ChevronUp size={16} color={theme.colors.accent} strokeWidth={1.75} />
                ) : (
                  <ChevronDown size={16} color={theme.colors.accent} strokeWidth={1.75} />
                )}
              </Pressable>

              {isOpen ? (
                <View style={{ gap: theme.spacing.xs }}>
                  <AppText variant="caption" tone="secondary">
                    {guide.intro}
                  </AppText>
                  {guide.modelNote ? (
                    <AppText variant="caption" tone="muted">
                      {guide.modelNote}
                    </AppText>
                  ) : null}
                  {guide.steps.map((step, idx) => (
                    <AppText key={step} variant="caption" tone="secondary">
                      {idx + 1}. {step}
                    </AppText>
                  ))}
                  <Pressable
                    accessibilityRole="link"
                    accessibilityLabel={guide.buttonLabel}
                    onPress={() => void Linking.openURL(guide.url).catch(() => {})}
                    style={[
                      styles.linkBtn,
                      {
                        borderColor: theme.colors.accent,
                        backgroundColor: theme.colors.accentSubtle,
                        borderRadius: theme.radii.sm,
                      },
                    ]}
                  >
                    <ExternalLink size={14} color={theme.colors.accent} strokeWidth={1.75} />
                    <AppText variant="caption" tone="accent">
                      {guide.buttonLabel}
                    </AppText>
                  </Pressable>
                </View>
              ) : null}
            </View>
          );
        })()}
      </View>
    </Surface>
  );

  return (
    <View style={{ gap: theme.spacing.lg }}>
      <View style={{ gap: theme.spacing.xs }}>
        <AppText variant="heading" accessibilityRole="header">
          AI Explainer &amp; BYOK Keys
        </AppText>
        <AppText variant="bodySmall" tone="secondary">
          Use your own Gemini API key (primary). NVIDIA NIM is optional for backup failover.
        </AppText>
      </View>

      {renderProviderCard({
        provider: 'gemini',
        title: 'Gemini (Primary)',
        subtitle: 'Recommended default · Works alone without NVIDIA',
        state: geminiState,
        enabled: settings.geminiEnabled,
        selectedModel: settings.geminiModel,
        models: GEMINI_MODELS,
        placeholder: 'Paste Gemini API key',
        onToggleEnabled: () => void updateSettings({ geminiEnabled: !settings.geminiEnabled }),
        onSelectModel: (modelId) => void updateSettings({ geminiModel: modelId }),
      })}

      {renderProviderCard({
        provider: 'nvidia',
        title: 'NVIDIA NIM (Optional Backup)',
        subtitle: 'Used only when Gemini hits quota or is temporarily unavailable',
        state: nvidiaState,
        enabled: settings.nvidiaEnabled,
        selectedModel: settings.nvidiaModel,
        models: NVIDIA_MODELS,
        placeholder: 'Paste NVIDIA API key',
        onToggleEnabled: () => void updateSettings({ nvidiaEnabled: !settings.nvidiaEnabled }),
        onSelectModel: (modelId) => void updateSettings({ nvidiaModel: modelId }),
      })}

      <Surface variant="subtle" padding="xl">
        <View style={{ gap: theme.spacing.md }}>
          <View style={{ gap: theme.spacing.xs }}>
            <AppText variant="label">Default Explanation Language</AppText>
            <View style={styles.buttonRow}>
              {(
                [
                  { key: 'en', label: 'English' },
                  { key: 'ur', label: 'اُردو (Urdu)' },
                ] as { key: AiTargetLanguage; label: string }[]
              ).map((opt) => (
                <AppButton
                  key={opt.key}
                  label={opt.label}
                  variant={settings.defaultLanguage === opt.key ? 'primary' : 'secondary'}
                  onPress={() => void updateSettings({ defaultLanguage: opt.key })}
                  accessibilityLabel={`Set default AI explanation language to ${opt.label}`}
                />
              ))}
            </View>
          </View>

          <View style={styles.rowBetween}>
            <View style={{ flex: 1, gap: 2 }}>
              <AppText variant="label">Allow fallback on invalid Gemini key</AppText>
              <AppText variant="caption" tone="muted">
                Off by default. When off, HTTP 401/403 prompts you to fix your key instead of silently switching providers.
              </AppText>
            </View>
            <Pressable
              accessibilityRole="switch"
              accessibilityState={{ checked: settings.allowFallbackOnInvalidKey }}
              accessibilityLabel="Allow fallback on invalid Gemini key"
              onPress={() =>
                void updateSettings({
                  allowFallbackOnInvalidKey: !settings.allowFallbackOnInvalidKey,
                })
              }
              style={[
                styles.toggleChip,
                {
                  borderColor: settings.allowFallbackOnInvalidKey
                    ? theme.colors.warning
                    : theme.colors.borderStrong,
                  backgroundColor: settings.allowFallbackOnInvalidKey
                    ? theme.colors.surfaceElevated
                    : theme.colors.surface,
                  borderRadius: theme.radii.sm,
                },
              ]}
            >
              <AppText
                variant="caption"
                tone={settings.allowFallbackOnInvalidKey ? 'warning' : 'secondary'}
              >
                {settings.allowFallbackOnInvalidKey ? 'On' : 'Off'}
              </AppText>
            </Pressable>
          </View>

          <View style={styles.rowBetween}>
            <AppText variant="bodySmall" tone="secondary" style={{ flex: 1 }}>
              Clear locally cached validated explanations
            </AppText>
            <AppButton
              label="Clear Cache"
              variant="secondary"
              onPress={() => void handleClearCache()}
            />
          </View>
          {cacheNotice ? (
            <AppText variant="caption" tone="muted">
              {cacheNotice}
            </AppText>
          ) : null}
        </View>
      </Surface>

      <View
        style={{
          borderStartWidth: 3,
          borderStartColor: theme.colors.highlight,
          paddingStart: theme.spacing.md,
          gap: 4,
        }}
      >
        <AppText variant="caption" tone="highlight">
          BYOK PRIVACY, BILLING &amp; SECURITY
        </AppText>
        <AppText variant="caption" tone="secondary">
          Keys are stored only in Android Secure Storage (never in SQLite, Supabase, or logs).
          Selected passages are sent directly from your device to the chosen provider under your
          own API quota and billing. Rooted or compromised devices weaken device keystore
          protections. AI explanations are study aids — never fatwas or verified references.
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  buttonRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  toggleChip: {
    minHeight: 48,
    minWidth: 84,
    paddingHorizontal: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    minHeight: 48,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 15,
  },
  linkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 12,
    borderWidth: 1,
    marginTop: 4,
  },
});
