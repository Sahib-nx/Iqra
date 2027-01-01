import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { BookmarkPlus, FilePlus2, Mic, RefreshCw, Send, Share2, X } from 'lucide-react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { SkeletonBlock } from '@/components/SkeletonBlock';
import { TtsControls } from '@/features/voice/TtsControls';
import { VoiceComposer } from '@/features/voice/VoiceComposer';
import { SaveToNoteModal } from '@/features/voice/SaveToNoteModal';
import { formatExplanationForNote } from '@/features/voice/noteOrganizer';
import { ShareToRoomModal } from '@/features/rooms/ShareToRoomModal';
import {
  DEFAULT_AI_USER_SETTINGS,
  getAiUserSettings,
  saveExplanationPrivately,
} from '@/data/sqlite/aiRepositories';
import { saveKnowledgeItem } from '@/data/sqlite/knowledgeRepositories';
import { aiKeyStore } from '@/services/aiKeyStore';
import { usePreferencesStore } from '@/store/usePreferencesStore';
import { useTheme } from '@/theme/ThemeProvider';
import type { StreamPhase } from './adapters/sseTransport';
import { sharedAiRouter } from './sharedRouter';
import {
  AiProviderError,
  type AiConversationTurn,
  type AiDetailLevel,
  type AiProviderId,
  type AiResponseResult,
  type AiSourceContext,
  type AiTargetLanguage,
  type AiUserSettings,
} from './types';

export interface ExplainSheetProps {
  context: AiSourceContext;
  /** True when opened from standalone push-to-talk voice question (honest provenance label) */
  isVoiceQuestion?: boolean;
  onClose: () => void;
  onSaved?: () => void;
  onNotesChanged?: () => void;
}

const DETAIL_OPTIONS: readonly { key: AiDetailLevel; label: string }[] = [
  { key: 'shorter', label: 'Shorter' },
  { key: 'simple', label: 'Simple' },
  { key: 'more_detail', label: 'Detail' },
  { key: 'example', label: 'Example' },
];

interface FollowUpEntry {
  id: string;
  question: string;
  result: AiResponseResult;
}

function makeExplainRequestId(prefix: string, seq: number): string {
  return `${prefix}-${Date.now()}-${seq}`;
}

function phaseLabel(phase: StreamPhase, provider: AiProviderId): string {
  const name = provider === 'gemini' ? 'Gemini' : 'NVIDIA';
  switch (phase) {
    case 'connecting':
      return `Connecting to ${name}…`;
    case 'receiving':
      return `Receiving structured response from ${name}…`;
    case 'validating':
      return 'Validating response integrity…';
  }
}

export function ExplainSheet({
  context,
  isVoiceQuestion = false,
  onClose,
  onSaved,
  onNotesChanged,
}: ExplainSheetProps): React.JSX.Element {
  const { theme } = useTheme();
  const urduScript = usePreferencesStore((s) => s.urduScript);

  const [settings, setSettings] = useState<AiUserSettings>(DEFAULT_AI_USER_SETTINGS);
  const [hasNvidiaBackup, setHasNvidiaBackup] = useState(false);
  const [hasGeminiBackup, setHasGeminiBackup] = useState(false);
  const [language, setLanguage] = useState<AiTargetLanguage>('en');
  const [detail, setDetail] = useState<AiDetailLevel>('simple');

  const [loading, setLoading] = useState(true);
  const [phase, setPhase] = useState<StreamPhase>('connecting');
  const [activeProvider, setActiveProvider] = useState<AiProviderId>('gemini');
  const [error, setError] = useState<AiProviderError | null>(null);
  const [followUpError, setFollowUpError] = useState<string | null>(null);
  const [result, setResult] = useState<AiResponseResult | null>(null);

  const [followUps, setFollowUps] = useState<FollowUpEntry[]>([]);
  const [followUpInput, setFollowUpInput] = useState('');
  const [followUpLoading, setFollowUpLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [notePickerTarget, setNotePickerTarget] = useState<{
    title: string;
    formattedAddition: string;
  } | null>(null);
  const [shareRoomTarget, setShareRoomTarget] = useState<{
    title: string;
    body: string;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const requestCounterRef = useRef(0);
  const userCancelledRef = useRef(false);

  const runExplain = useCallback(
    async (opts: {
      settingsOverride?: AiUserSettings;
      languageOverride?: AiTargetLanguage;
      detailOverride?: AiDetailLevel;
      preferredProvider?: AiProviderId;
      bypassCache?: boolean;
    }) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      userCancelledRef.current = false;

      requestCounterRef.current += 1;
      const reqId = `explain-${Date.now()}-${requestCounterRef.current}`;

      const effSettings = opts.settingsOverride ?? settings;
      const effLang = opts.languageOverride ?? language;
      const effDetail = opts.detailOverride ?? detail;

      setLoading(true);
      setError(null);
      setSavedNotice(null);
      setPhase('connecting');
      setActiveProvider(opts.preferredProvider ?? 'gemini');

      try {
        const res = await sharedAiRouter.explain({
          requestId: reqId,
          scopeKey: `explain_sheet:${context.bookId}`,
          task: 'explain_selection',
          context,
          language: effLang,
          detail: effDetail,
          settings: effSettings,
          preferredProvider: opts.preferredProvider,
          bypassCache: opts.bypassCache,
          enableStreaming: true,
          signal: controller.signal,
          onPhase: (nextPhase, provider) => {
            if (!controller.signal.aborted && abortRef.current === controller) {
              setPhase(nextPhase);
              setActiveProvider(provider);
            }
          },
        });
        if (!controller.signal.aborted && abortRef.current === controller) {
          setResult(res);
          setActiveProvider(res.provider);
        }
      } catch (err: unknown) {
        // Ignore only when this specific request was superseded or user tapped Cancel
        if (controller.signal.aborted && userCancelledRef.current) {
          return;
        }
        if (controller.signal.aborted && abortRef.current !== controller) {
          return;
        }
        if (err instanceof AiProviderError && err.kind === 'cancelled' && userCancelledRef.current) {
          return;
        }
        setError(
          err instanceof AiProviderError
            ? err
            : new AiProviderError({
                kind: 'network_error',
                provider: activeProvider,
                message: 'Could not generate an explanation. Your reading and notes remain safe.',
              })
        );
      } finally {
        if (abortRef.current === controller) {
          setLoading(false);
        }
      }
    },
    [context, settings, language, detail, activeProvider]
  );

  useEffect(() => {
    let active = true;
    (async () => {
      const [loadedSettings, nvidiaKeyExists, geminiKeyExists] = await Promise.all([
        getAiUserSettings().catch(() => DEFAULT_AI_USER_SETTINGS),
        aiKeyStore.hasKey('nvidia').catch(() => false),
        aiKeyStore.hasKey('gemini').catch(() => false),
      ]);
      if (!active) return;
      setSettings(loadedSettings);
      setLanguage(loadedSettings.defaultLanguage);
      setHasNvidiaBackup(nvidiaKeyExists && loadedSettings.nvidiaEnabled);
      setHasGeminiBackup(geminiKeyExists && loadedSettings.geminiEnabled);
      await runExplain({
        settingsOverride: loadedSettings,
        languageOverride: loadedSettings.defaultLanguage,
      });
    })();
    return () => {
      active = false;
      abortRef.current?.abort();
    };
    // Run once per mounted ExplainSheet context (safe under React Strict Mode)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCancel = (): void => {
    userCancelledRef.current = true;
    abortRef.current?.abort();
    setLoading(false);
    setFollowUpLoading(false);
  };

  const handleSwitchLanguage = (nextLang: AiTargetLanguage): void => {
    if (nextLang === language && !error) return;
    setLanguage(nextLang);
    void runExplain({ languageOverride: nextLang });
  };

  const handleSwitchDetail = (nextDetail: AiDetailLevel): void => {
    setDetail(nextDetail);
    void runExplain({ detailOverride: nextDetail });
  };

  const handleSwitchProvider = (): void => {
    const nextProvider: AiProviderId = activeProvider === 'gemini' ? 'nvidia' : 'gemini';
    void runExplain({ preferredProvider: nextProvider, bypassCache: true });
  };

  const handleSavePrivately = async (): Promise<void> => {
    if (!result || saving) return;
    setSaving(true);
    try {
      const saved = await saveExplanationPrivately({
        bookId: context.bookId,
        bookTitle: context.bookTitle,
        bookEdition: context.bookEdition,
        chapterLabel: context.chapterLabel,
        locatorType: context.locatorType,
        locatorValue: context.locatorValue,
        selectedText: context.selectedText,
        explanation: result.data,
        language,
        provider: result.provider,
        model: result.model,
      });
      // Mirror into central Knowledge Vault so it is searchable offline
      await saveKnowledgeItem({
        sourceType: 'explanation',
        sourceId: saved.id,
        bookId: context.bookId,
        bookTitle: context.bookTitle,
        chapterLabel: context.chapterLabel,
        locatorType: context.locatorType,
        locatorValue: context.locatorValue,
        title: context.chapterLabel
          ? `${context.bookTitle} · ${context.chapterLabel}`
          : context.bookTitle,
        body: formatExplanationForNote({
          context,
          result,
          isVoiceQuestion,
        }),
        topicTags: result.data.important_terms.slice(0, 4).map((t) => t.term),
        language,
        provenanceLabel: `AI EXPLANATION · ${result.provider === 'gemini' ? 'GEMINI' : 'NVIDIA'}`,
      }).catch(() => {});
      setSavedNotice('Saved privately to your Knowledge Vault.');
      onSaved?.();
    } catch {
      setSavedNotice('Could not save this explanation.');
    } finally {
      setSaving(false);
    }
  };

  const handleSendFollowUp = async (
    overrideQuestion?: string,
    preferredProvider?: AiProviderId
  ): Promise<void> => {
    const question = (overrideQuestion ?? followUpInput).trim();
    if (!question || followUpLoading || !result) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    userCancelledRef.current = false;
    requestCounterRef.current += 1;
    const reqId = makeExplainRequestId('followup', requestCounterRef.current);

    setFollowUpInput(question);
    setFollowUpLoading(true);
    setFollowUpError(null);
    setPhase('connecting');
    setActiveProvider(preferredProvider ?? result.provider);

    const history: AiConversationTurn[] = [
      { role: 'assistant', content: result.data.simple_explanation },
      ...followUps.flatMap((item): AiConversationTurn[] => [
        { role: 'user', content: item.question },
        { role: 'assistant', content: item.result.data.simple_explanation },
      ]),
    ];

    try {
      const followRes = await sharedAiRouter.explain({
        requestId: reqId,
        scopeKey: `explain_sheet:${context.bookId}`,
        task: 'reading_followup',
        context,
        language,
        detail,
        settings,
        followUpQuestion: question,
        history,
        preferredProvider,
        enableStreaming: true,
        signal: controller.signal,
        onPhase: (nextPhase, provider) => {
          if (!controller.signal.aborted && abortRef.current === controller) {
            setPhase(nextPhase);
            setActiveProvider(provider);
          }
        },
      });
      if (controller.signal.aborted || abortRef.current !== controller) return;

      setFollowUps((prev) => [
        ...prev,
        { id: reqId, question, result: followRes },
      ]);
      setFollowUpInput('');
      // Selected-text explanations operate in temporary mode: follow-ups stay in memory
      // and are NOT automatically added to persistent reading conversation history.
    } catch (err: unknown) {
      if (controller.signal.aborted || abortRef.current !== controller) return;
      if (err instanceof AiProviderError && err.kind !== 'cancelled') {
        setFollowUpError(err.message);
      } else if (!(err instanceof AiProviderError)) {
        setFollowUpError('Could not answer follow-up. Your question is preserved — tap Retry.');
      }
    } finally {
      if (abortRef.current === controller) {
        setFollowUpLoading(false);
      }
    }
  };

  const canSwitchProvider = activeProvider === 'gemini' ? hasNvidiaBackup : hasGeminiBackup;

  const renderExplanationBody = (res: AiResponseResult): React.JSX.Element => {
    const isUrdu = language === 'ur';
    const textLang = isUrdu ? 'ur' : 'en';
    const script = isUrdu ? urduScript : undefined;

    return (
      <View style={{ gap: theme.spacing.md }}>
        <View style={styles.metaBar}>
          <AppText variant="caption" tone="muted" style={{ flex: 1 }}>
            {res.provider === 'gemini' ? 'Gemini' : 'NVIDIA'} · {res.model}
            {res.fromCache ? ' · Cached' : ''}
            {!res.fromCache && res.latencyMs > 0 ? ` · ${(res.latencyMs / 1000).toFixed(1)}s` : ''}
          </AppText>
    </View>

        {res.usedFallback && res.fallbackReason ? (
          <View
            style={[
              styles.ruleBlock,
              { borderStartColor: theme.colors.warning },
            ]}
          >
            <AppText variant="caption" tone="warning">
              {res.fallbackReason}
            </AppText>
    </View>
        ) : null}

        <View style={[styles.ruleBlock, { borderStartColor: theme.colors.accent }]}>
          <AppText variant="caption" tone="accent">
            AI EXPLANATION · IN CONTEXT
          </AppText>
          <AppText variant="body" language={textLang} urduScript={script}>
            {res.data.meaning_in_context}
          </AppText>
    </View>

        <View style={[styles.ruleBlock, { borderStartColor: theme.colors.borderStrong }]}>
          <AppText variant="caption" tone="secondary">
            SIMPLE EXPLANATION
          </AppText>
          <AppText variant="body" language={textLang} urduScript={script}>
            {res.data.simple_explanation}
          </AppText>
    </View>

        {res.data.example ? (
          <View style={[styles.ruleBlock, { borderStartColor: theme.colors.borderStrong }]}>
            <AppText variant="caption" tone="secondary">
              EXAMPLE
            </AppText>
            <AppText variant="bodySmall" tone="secondary" language={textLang} urduScript={script}>
              {res.data.example}
            </AppText>
    </View>
        ) : null}

        {res.data.important_terms.length > 0 ? (
          <View style={{ gap: theme.spacing.xs }}>
            <AppText variant="caption" tone="secondary">
              KEY TERMS
            </AppText>
            {res.data.important_terms.map((t, i) => (
              <View
                key={`${t.term}-${i}`}
                style={{
                  backgroundColor: theme.colors.surfaceSubtle,
                  borderRadius: theme.radii.sm,
                  paddingHorizontal: theme.spacing.md,
                  paddingVertical: theme.spacing.sm,
                  gap: 2,
                }}
              >
                <AppText
                  variant="label"
                  language={t.language === 'ar' || t.language === 'ur' ? t.language : undefined}
                  urduScript={t.language === 'ur' ? urduScript : undefined}
                >
                  {t.term}
                </AppText>
                <AppText variant="caption" tone="secondary" language={textLang} urduScript={script}>
                  {t.meaning}
                </AppText>
    </View>
            ))}
    </View>
        ) : null}

        {res.data.source_claims.length > 0 ? (
          <View style={{ gap: theme.spacing.xs }}>
            <AppText variant="caption" tone="secondary">
              SOURCE NOTES
            </AppText>
            {res.data.source_claims.map((claim, i) => {
              const badge =
                claim.basis === 'provided_passage'
                  ? 'PROVIDED PASSAGE'
                  : claim.verification === 'disputed'
                    ? 'DISPUTED · CHECK SCHOLAR'
                    : claim.verification === 'not_applicable'
                      ? 'GENERAL CONTEXT'
                      : 'UNVERIFIED REF';
              const tone =
                claim.basis === 'provided_passage'
                  ? 'accent'
                  : claim.verification === 'not_applicable'
                    ? 'muted'
                    : 'warning';
              return (
                <View
                  key={`${claim.claim}-${i}`}
                  style={[
                    styles.ruleBlock,
                    {
                      borderStartColor:
                        tone === 'accent'
                          ? theme.colors.accent
                          : tone === 'warning'
                            ? theme.colors.warning
                            : theme.colors.borderStrong,
                    },
                  ]}
                >
                  <AppText variant="caption" tone={tone}>
                    {badge}
                    {claim.reference ? ` · ${claim.reference}` : ''}
                  </AppText>
                  <AppText variant="caption" tone="secondary" language={textLang} urduScript={script}>
                    {claim.claim}
                  </AppText>
    </View>
              );
            })}
    </View>
        ) : null}

        {res.data.uncertainty_note ? (
          <View style={[styles.ruleBlock, { borderStartColor: theme.colors.warning }]}>
            <AppText variant="caption" tone="warning">
              UNCERTAINTY / DIFFERENCE
            </AppText>
            <AppText variant="caption" tone="secondary" language={textLang} urduScript={script}>
              {res.data.uncertainty_note}
            </AppText>
    </View>
        ) : null}

        {res.data.scholar_referral_note ? (
          <View style={[styles.ruleBlock, { borderStartColor: theme.colors.highlight }]}>
            <AppText variant="caption" tone="highlight">
              CONSULT A QUALIFIED SCHOLAR
            </AppText>
            <AppText variant="caption" tone="secondary" language={textLang} urduScript={script}>
              {res.data.scholar_referral_note}
            </AppText>
    </View>
        ) : null}

        {res.data.follow_up_questions.length > 0 ? (
          <View style={{ gap: theme.spacing.xs }}>
            <AppText variant="caption" tone="secondary">
              SUGGESTED FOLLOW-UPS
            </AppText>
            <View style={styles.controlsRow}>
              {res.data.follow_up_questions.map((q, idx) => (
                <Pressable
                  key={`${q}-${idx}`}
                  accessibilityRole="button"
                  accessibilityLabel={`Ask follow-up: ${q}`}
                  disabled={followUpLoading}
                  onPress={() => void handleSendFollowUp(q)}
                  style={[
                    styles.chip,
                    {
                      borderColor: theme.colors.borderStrong,
                      backgroundColor: theme.colors.surfaceSubtle,
                      borderRadius: theme.radii.sm,
                      opacity: followUpLoading ? 0.5 : 1,
                    },
                  ]}
                >
                  <AppText variant="caption" tone="accent" language={textLang} urduScript={script}>
                    {q}
                  </AppText>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}
    </View>
    );
  };

  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: theme.colors.surface,
          borderStartColor: theme.colors.border,
        },
      ]}
    >
      <View
        style={[
          styles.header,
          { borderBottomColor: theme.colors.border },
        ]}
      >
        <View style={{ flex: 1 }}>
          <AppText variant="heading">Explain Passage</AppText>
          <AppText variant="caption" tone="muted" numberOfLines={1}>
            {context.bookTitle}
            {context.bookEdition ? ` · ${context.bookEdition}` : ''}
            {context.chapterLabel ? ` · ${context.chapterLabel}` : ''}
          </AppText>
    </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close AI explanation"
          onPress={() => {
            handleCancel();
            onClose();
          }}
          style={styles.iconBtn}
        >
          <X size={20} color={theme.colors.textPrimary} strokeWidth={1.75} />
        </Pressable>
    </View>

      <ScrollView
        contentContainerStyle={{ padding: theme.spacing.lg, gap: theme.spacing.md }}
        keyboardShouldPersistTaps="handled"
      >
        <View
          style={[
            styles.ruleBlock,
            { borderStartColor: theme.colors.highlight },
          ]}
        >
          <AppText variant="caption" tone="highlight">
            {isVoiceQuestion ? 'VOICE QUESTION' : 'SOURCE QUOTE'} ·{' '}
            {context.locatorType === 'pdf_page' ? `p. ${context.locatorValue}` : context.locatorValue}
          </AppText>
          <AppText variant="bodySmall" tone="secondary" numberOfLines={4}>
            “{context.selectedText}”
          </AppText>
    </View>

        <View style={styles.controlsRow}>
          {(['en', 'ur'] as AiTargetLanguage[]).map((lang) => (
            <Pressable
              key={lang}
              accessibilityRole="button"
              accessibilityLabel={`Explain in ${lang === 'en' ? 'English' : 'Urdu'}`}
              onPress={() => handleSwitchLanguage(lang)}
              style={[
                styles.chip,
                {
                  borderColor:
                    language === lang ? theme.colors.accent : theme.colors.borderStrong,
                  backgroundColor:
                    language === lang ? theme.colors.accentSubtle : theme.colors.surfaceSubtle,
                  borderRadius: theme.radii.sm,
                },
              ]}
            >
              <AppText variant="caption" tone={language === lang ? 'accent' : 'secondary'}>
                {lang === 'en' ? 'English' : 'اُردو'}
              </AppText>
            </Pressable>
          ))}
    </View>

        <View style={styles.controlsRow}>
          {DETAIL_OPTIONS.map((opt) => (
            <Pressable
              key={opt.key}
              accessibilityRole="button"
              accessibilityLabel={`Explain with ${opt.label} detail`}
              onPress={() => handleSwitchDetail(opt.key)}
              style={[
                styles.chip,
                {
                  borderColor:
                    detail === opt.key ? theme.colors.accent : theme.colors.border,
                  backgroundColor:
                    detail === opt.key ? theme.colors.accentSubtle : theme.colors.surface,
                  borderRadius: theme.radii.sm,
                },
              ]}
            >
              <AppText variant="caption" tone={detail === opt.key ? 'accent' : 'secondary'}>
                {opt.label}
              </AppText>
            </Pressable>
          ))}
    </View>

        {loading ? (
          <View style={{ gap: theme.spacing.sm }}>
            <AppText variant="caption" tone="muted">
              {phaseLabel(phase, activeProvider)}
            </AppText>
            <SkeletonBlock height={16} width="70%" />
            <SkeletonBlock height={16} />
            <SkeletonBlock height={16} width="88%" />
            <AppButton label="Cancel" variant="secondary" onPress={handleCancel} />
    </View>
        ) : error ? (
          <View style={{ gap: theme.spacing.md }}>
            <View style={[styles.ruleBlock, { borderStartColor: theme.colors.danger }]}>
              <AppText variant="label" tone="danger">
                {error.kind === 'no_key'
                  ? 'API key required'
                  : error.kind === 'invalid_key'
                    ? 'Invalid API key'
                    : error.kind === 'quota_exhausted'
                      ? 'Rate limit reached'
                      : error.kind === 'timeout'
                        ? 'Request timed out'
                        : 'Unable to explain'}
              </AppText>
              <AppText variant="bodySmall" tone="secondary">
                {error.message}
              </AppText>
    </View>
            <View style={styles.controlsRow}>
              <AppButton
                label="Retry"
                onPress={() => void runExplain({ bypassCache: true })}
              />
              {canSwitchProvider && error.kind !== 'invalid_request' ? (
                <AppButton
                  label={`Switch to ${activeProvider === 'gemini' ? 'NVIDIA' : 'Gemini'}`}
                  variant="secondary"
                  onPress={handleSwitchProvider}
                />
              ) : null}
    </View>
    </View>
        ) : result ? (
          <>
            {renderExplanationBody(result)}

            <TtsControls
              text={`${result.data.meaning_in_context} ${result.data.simple_explanation}`}
              language={language}
            />

            <View style={styles.controlsRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Save explanation to notes"
                onPress={() =>
                  setNotePickerTarget({
                    title: context.chapterLabel
                      ? `${context.bookTitle} · ${context.chapterLabel}`
                      : `${context.bookTitle} · AI Note`,
                    formattedAddition: formatExplanationForNote({
                      context,
                      result,
                      isVoiceQuestion,
                    }),
                  })
                }
                style={[
                  styles.actionBtn,
                  {
                    backgroundColor: theme.colors.accentSubtle,
                    borderRadius: theme.radii.sm,
                  },
                ]}
              >
                <FilePlus2 size={16} color={theme.colors.accent} strokeWidth={1.75} />
                <AppText variant="caption" tone="accent">
                  Save to Notes
                </AppText>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Share explanation to reading room"
                onPress={() =>
                  setShareRoomTarget({
                    title: context.chapterLabel
                      ? `${context.bookTitle} · ${context.chapterLabel}`
                      : `${context.bookTitle} · AI Explanation`,
                    body: formatExplanationForNote({
                      context,
                      result,
                      isVoiceQuestion,
                    }),
                  })
                }
                style={[
                  styles.actionBtn,
                  {
                    backgroundColor: theme.colors.surfaceSubtle,
                    borderRadius: theme.radii.sm,
                  },
                ]}
              >
                <Share2 size={15} color={theme.colors.textPrimary} strokeWidth={1.75} />
                <AppText variant="caption">Share with Room</AppText>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Save explanation privately"
                disabled={saving}
                onPress={() => void handleSavePrivately()}
                style={[
                  styles.actionBtn,
                  {
                    backgroundColor: theme.colors.surfaceSubtle,
                    borderRadius: theme.radii.sm,
                  },
                ]}
              >
                <BookmarkPlus size={16} color={theme.colors.textPrimary} strokeWidth={1.75} />
                <AppText variant="caption">
                  {saving ? 'Saving…' : 'Save to Vault'}
                </AppText>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Regenerate explanation"
                onPress={() => void runExplain({ bypassCache: true })}
                style={[
                  styles.actionBtn,
                  {
                    backgroundColor: theme.colors.surfaceSubtle,
                    borderRadius: theme.radii.sm,
                  },
                ]}
              >
                <RefreshCw size={15} color={theme.colors.textPrimary} strokeWidth={1.75} />
                <AppText variant="caption">Retry</AppText>
              </Pressable>

              {canSwitchProvider ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Switch AI provider"
                  onPress={handleSwitchProvider}
                  style={[
                    styles.actionBtn,
                    {
                      backgroundColor: theme.colors.surfaceSubtle,
                      borderRadius: theme.radii.sm,
                    },
                  ]}
                >
                  <AppText variant="caption">
                    Switch to {activeProvider === 'gemini' ? 'NVIDIA' : 'Gemini'}
                  </AppText>
                </Pressable>
              ) : null}
    </View>

            {savedNotice ? (
              <AppText variant="caption" tone="accent">
                {savedNotice}
              </AppText>
            ) : null}

            {followUps.map((item) => (
              <View
                key={item.id}
                style={{
                  gap: theme.spacing.sm,
                  borderTopWidth: 1,
                  borderTopColor: theme.colors.border,
                  paddingTop: theme.spacing.md,
                }}
              >
                <AppText variant="label" tone="highlight">
                  Q: {item.question}
                </AppText>
                {renderExplanationBody(item.result)}
                <View style={styles.controlsRow}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Save follow-up answer to notes"
                    onPress={() =>
                      setNotePickerTarget({
                        title: context.chapterLabel
                          ? `${context.bookTitle} · ${context.chapterLabel}`
                          : `${context.bookTitle} · AI Note`,
                        formattedAddition: formatExplanationForNote({
                          context: { ...context, selectedText: item.question },
                          result: item.result,
                          isVoiceQuestion: true,
                        }),
                      })
                    }
                    style={[
                      styles.actionBtn,
                      {
                        backgroundColor: theme.colors.accentSubtle,
                        borderRadius: theme.radii.sm,
                      },
                    ]}
                  >
                    <FilePlus2 size={15} color={theme.colors.accent} strokeWidth={1.75} />
                    <AppText variant="caption" tone="accent">
                      Save to Notes
                    </AppText>
                  </Pressable>
    </View>
    </View>
            ))}

            <View
              style={{
                borderTopWidth: 1,
                borderTopColor: theme.colors.border,
                paddingTop: theme.spacing.md,
                gap: theme.spacing.sm,
              }}
            >
              <AppText variant="caption" tone="secondary">
                Follow-up question (stays grounded in this passage)
              </AppText>
              <View style={styles.followUpRow}>
                <TextInput
                  value={followUpInput}
                  onChangeText={setFollowUpInput}
                  placeholder="Ask a follow-up question…"
                  placeholderTextColor={theme.colors.textMuted}
                  accessibilityLabel="Follow-up question input"
                  style={[
                    styles.followUpInput,
                    {
                      borderColor: theme.colors.borderStrong,
                      backgroundColor: theme.colors.surfaceElevated,
                      color: theme.colors.textPrimary,
                      borderRadius: theme.radii.md,
                    },
                  ]}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Open voice input for follow-up question"
                  onPress={() => setVoiceOpen((prev) => !prev)}
                  style={[
                    styles.sendBtn,
                    {
                      backgroundColor: voiceOpen
                        ? theme.colors.accentSubtle
                        : theme.colors.surfaceSubtle,
                      borderRadius: theme.radii.md,
                    },
                  ]}
                >
                  <Mic
                    size={18}
                    color={voiceOpen ? theme.colors.accent : theme.colors.textPrimary}
                    strokeWidth={1.75}
                  />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Send follow-up question"
                  disabled={followUpLoading || !followUpInput.trim()}
                  onPress={() => void handleSendFollowUp()}
                  style={[
                    styles.sendBtn,
                    {
                      backgroundColor: theme.colors.accent,
                      borderRadius: theme.radii.md,
                      opacity: followUpLoading || !followUpInput.trim() ? 0.5 : 1,
                    },
                  ]}
                >
                  <Send size={18} color={theme.colors.onAccent} strokeWidth={1.75} />
                </Pressable>
    </View>
              {voiceOpen ? (
                <VoiceComposer
                  bookId={context.bookId}
                  bookTitle={context.bookTitle}
                  chapterLabel={context.chapterLabel}
                  locatorType={context.locatorType}
                  locatorValue={context.locatorValue}
                  onClose={() => setVoiceOpen(false)}
                  onNotesChanged={onNotesChanged}
                  onAskAi={(spokenQuestion) => {
                    setFollowUpInput(spokenQuestion);
                    setVoiceOpen(false);
                  }}
                />
              ) : null}
              {followUpLoading ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <AppText variant="caption" tone="muted" style={{ flex: 1 }}>
                    {phaseLabel(phase, activeProvider)}
                  </AppText>
                  <AppButton label="Cancel" variant="ghost" onPress={handleCancel} />
    </View>
              ) : null}
              {followUpError ? (
                <View style={{ gap: 6 }}>
                  <AppText variant="caption" tone="danger">
                    {followUpError}
                  </AppText>
                  <View style={styles.controlsRow}>
                    <AppButton
                      label="Retry"
                      variant="secondary"
                      onPress={() => void handleSendFollowUp()}
                    />
                    {canSwitchProvider ? (
                      <AppButton
                        label={`Switch to ${activeProvider === 'gemini' ? 'NVIDIA' : 'Gemini'}`}
                        variant="ghost"
                        onPress={() =>
                          void handleSendFollowUp(
                            undefined,
                            activeProvider === 'gemini' ? 'nvidia' : 'gemini'
                          )
                        }
                      />
                    ) : null}
                  </View>
                </View>
              ) : null}
    </View>
          </>
        ) : (
          <View style={{ gap: theme.spacing.sm }}>
            <AppText variant="bodySmall" tone="muted">
              Request cancelled. Tap Retry to explain this passage.
            </AppText>
            <AppButton
              label="Retry"
              onPress={() => void runExplain({ bypassCache: true })}
            />
    </View>
        )}
      </ScrollView>

      {notePickerTarget ? (
        <SaveToNoteModal
          visible
          currentBookId={context.bookId}
          currentBookTitle={context.bookTitle}
          locatorType={context.locatorType}
          locatorValue={context.locatorValue}
          chapterLabel={context.chapterLabel}
          defaultNewTitle={notePickerTarget.title}
          formattedAddition={notePickerTarget.formattedAddition}
          onClose={() => setNotePickerTarget(null)}
          onSaved={(msg, updatedCurrentBook) => {
            setSavedNotice(msg);
            if (updatedCurrentBook) {
              onNotesChanged?.();
            }
          }}
        />
      ) : null}

      {shareRoomTarget ? (
        <ShareToRoomModal
          visible
          itemType="ai_explanation"
          title={shareRoomTarget.title}
          body={shareRoomTarget.body}
          bookTitle={context.bookTitle}
          chapterLabel={context.chapterLabel}
          locatorType={context.locatorType}
          locatorValue={context.locatorValue}
          language={language}
          provenanceLabel={
            result
              ? `AI EXPLANATION · ${result.provider.toUpperCase()} (${result.model})`
              : 'SHARED AI EXPLANATION'
          }
          aiWarnings={result?.data.uncertainty_note ?? null}
          onClose={() => setShareRoomTarget(null)}
          onShared={(msg) => setSavedNotice(msg)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    borderStartWidth: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    gap: 8,
  },
  iconBtn: {
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  controlsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    minHeight: 40,
    paddingHorizontal: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ruleBlock: {
    borderStartWidth: 3,
    paddingStart: 12,
    gap: 4,
  },
  metaBar: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 12,
  },
  followUpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  followUpInput: {
    flex: 1,
    minHeight: 48,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 15,
  },
  sendBtn: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
