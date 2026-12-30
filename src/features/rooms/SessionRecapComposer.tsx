import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import { ArrowDownToLine, CheckSquare, Languages, Mic, Sparkles, Square, Trash2 } from 'lucide-react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { Surface } from '@/components/Surface';
import { AiProviderError } from '@/features/ai/types';
import {
  deleteTempAudioSafely,
  formatElapsedTime,
  MAX_RECORDING_DURATION_MS,
  readAudioAsBase64,
  validateAudioRecording,
} from '@/features/voice/audioCapture';
import type {
  TranslationDirection,
  TranslationResult,
  UrduOutputScript,
  VoiceSpokenLanguage,
} from '@/features/voice/types';
import {
  transcribeAudioWithGemini,
  translateTextWithGemini,
} from '@/features/voice/voiceAiService';
import { useTheme } from '@/theme/ThemeProvider';
import { generateSessionRecapWithGemini } from './recapAiService';
import type { ReadingRoom, RoomSharedItem } from './types';

function clockNowMs(): number {
  return Date.now();
}

function defaultReadingRange(room: ReadingRoom): string {
  const pos =
    room.sharedLocatorType === 'pdf_page' || room.sharedLocatorType === 'physical_page'
      ? `Page ${room.sharedLocatorValue}`
      : room.sharedLocatorValue;
  return room.sharedChapterLabel ? `${room.sharedChapterLabel} · ${pos}` : pos;
}

export interface SessionRecapPublishInput {
  readingRange: string;
  summary: string;
  keyTakeaways: string;
  sharedQuestions: string;
  nextReadingPoint: string;
  approvedVoiceTranscript: string | null;
  rawVoiceTranscript: string | null;
  aiGenerated: boolean;
  aiModel: string | null;
  aiWarnings: string | null;
}

export interface SessionRecapComposerProps {
  room: ReadingRoom;
  sharedItems: readonly RoomSharedItem[];
  onPublish: (input: SessionRecapPublishInput) => Promise<void>;
}

export function SessionRecapComposer({
  room,
  sharedItems,
  onPublish,
}: SessionRecapComposerProps): React.JSX.Element {
  const { theme } = useTheme();
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  const [readingRange, setReadingRange] = useState(() => defaultReadingRange(room));
  const [summary, setSummary] = useState('');
  const [keyTakeaways, setKeyTakeaways] = useState('');
  const [sharedQuestions, setSharedQuestions] = useState('');
  const [nextReadingPoint, setNextReadingPoint] = useState('');
  const [publishing, setPublishing] = useState(false);

  // Explicit shared-item context selection (default: all explicitly shared items selected)
  const [excludedItemIds, setExcludedItemIds] = useState<string[]>([]);

  // Optional voice summary recording (reuses Phase 3 capture + Gemini transcription)
  const [spokenLanguage, setSpokenLanguage] = useState<VoiceSpokenLanguage>('en');
  const [outputScript, setOutputScript] = useState<UrduOutputScript>('urdu_script');
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [transcribing, setTranscribing] = useState(false);
  const [rawVoiceTranscript, setRawVoiceTranscript] = useState<string | null>(null);
  const [editedVoiceTranscript, setEditedVoiceTranscript] = useState('');
  const [translatingVoice, setTranslatingVoice] = useState(false);
  const [voiceTranslation, setVoiceTranslation] = useState<TranslationResult | null>(null);

  // Optional AI recap generation
  const [generating, setGenerating] = useState(false);
  const [aiGenerated, setAiGenerated] = useState(false);
  const [aiModel, setAiModel] = useState<string | null>(null);
  const [aiWarnings, setAiWarnings] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const startedAtRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastAudioUriRef = useRef<string | null>(null);

  const stopTimer = (): void => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      stopTimer();
      abortRef.current?.abort();
      void deleteTempAudioSafely(lastAudioUriRef.current);
    };
  }, []);

  const toggleItemSelection = (id: string): void => {
    setExcludedItemIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleStartRecording = async (): Promise<void> => {
    setErrorText(null);
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        setErrorText(
          'Microphone permission is required for voice recaps. Manual typing always works.'
        );
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record();

      startedAtRef.current = clockNowMs();
      setElapsedMs(0);
      setIsRecording(true);
      timerRef.current = setInterval(() => {
        const next = clockNowMs() - startedAtRef.current;
        setElapsedMs(next);
        if (next >= MAX_RECORDING_DURATION_MS) {
          void handleStopAndTranscribe();
        }
      }, 250);
    } catch {
      stopTimer();
      setIsRecording(false);
      setErrorText('Could not start recording. Your recap draft is preserved.');
    }
  };

  const handleCancelVoice = async (): Promise<void> => {
    stopTimer();
    abortRef.current?.abort();
    setTranscribing(false);

    let uri = lastAudioUriRef.current;
    if (isRecording) {
      try {
        await audioRecorder.stop();
        uri = audioRecorder.uri ?? uri;
      } catch {
        // Ignore stop error on cancel
      }
      setIsRecording(false);
    }
    await deleteTempAudioSafely(uri);
    lastAudioUriRef.current = null;
    setElapsedMs(0);
  };

  const handleStopAndTranscribe = async (): Promise<void> => {
    stopTimer();
    const durationMs = Math.max(0, clockNowMs() - startedAtRef.current);
    setIsRecording(false);

    let recordedUri: string | null = null;
    try {
      await audioRecorder.stop();
      recordedUri = audioRecorder.uri ?? null;
      lastAudioUriRef.current = recordedUri;
      if (!recordedUri) {
        setErrorText('No recording captured. Please try again.');
        return;
      }

      const { base64, sizeBytes } = await readAudioAsBase64(recordedUri);
      const validation = validateAudioRecording({
        durationMs,
        sizeBytes,
        uri: recordedUri,
      });
      if (!validation.valid) {
        setErrorText(validation.error);
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setTranscribing(true);
      setErrorText(null);

      const res = await transcribeAudioWithGemini({
        audioBase64: base64,
        mimeType: validation.mimeType,
        spokenLanguage,
        outputScript,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setRawVoiceTranscript(res.rawTranscript);
        setEditedVoiceTranscript((prev) =>
          prev.trim() ? `${prev.trim()}\n${res.rawTranscript}` : res.rawTranscript
        );
      }
    } catch (err: unknown) {
      if (err instanceof AiProviderError && err.kind === 'cancelled') return;
      setErrorText(
        err instanceof Error
          ? err.message
          : 'Transcription failed. Your recap inputs are preserved.'
      );
    } finally {
      setTranscribing(false);
      await deleteTempAudioSafely(recordedUri ?? lastAudioUriRef.current);
      lastAudioUriRef.current = null;
      try {
        await setAudioModeAsync({ allowsRecording: false });
      } catch {
        // Ignore audio mode reset failure
      }
    }
  };

  const handleGenerateWithAi = async (): Promise<void> => {
    setErrorText(null);
    const selectedSharedItems = sharedItems.filter((item) => !excludedItemIds.includes(item.id));

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setGenerating(true);

    try {
      const draft = await generateSessionRecapWithGemini({
        room,
        readingRange,
        selectedSharedItems,
        approvedVoiceTranscript: editedVoiceTranscript.trim() || null,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setSummary(draft.summary);
      setKeyTakeaways(draft.keyTakeaways);
      setSharedQuestions(draft.openQuestions);
      if (draft.suggestedNextReadingPoint) {
        setNextReadingPoint(draft.suggestedNextReadingPoint);
      }
      setAiGenerated(true);
      setAiModel(draft.model);
      setAiWarnings(draft.warnings);
    } catch (err: unknown) {
      if (err instanceof AiProviderError && err.kind === 'cancelled') return;
      // Preserve ALL user input on AI failure
      setErrorText(
        err instanceof Error
          ? err.message
          : 'Could not generate AI recap. All your notes and input were preserved.'
      );
    } finally {
      if (!controller.signal.aborted) {
        setGenerating(false);
      }
    }
  };

  const handleTranslateVoice = async (direction: TranslationDirection): Promise<void> => {
    const source = editedVoiceTranscript.trim();
    if (!source || translatingVoice) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setTranslatingVoice(true);
    setErrorText(null);
    try {
      const res = await translateTextWithGemini({
        sourceText: source,
        direction,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setVoiceTranslation(res);
      }
    } catch (err: unknown) {
      if (err instanceof AiProviderError && err.kind === 'cancelled') return;
      setErrorText(
        err instanceof Error
          ? err.message
          : 'Could not translate voice transcript. All your input is preserved.'
      );
    } finally {
      if (!controller.signal.aborted) {
        setTranslatingVoice(false);
      }
    }
  };

  const handlePushToSummary = (textToPush: string): void => {
    const cleaned = textToPush.trim();
    if (!cleaned) return;
    setSummary((prev) => (prev.trim() ? `${prev.trimEnd()}\n\n${cleaned}` : cleaned));
  };

  const handlePublish = async (): Promise<void> => {
    if (!summary.trim()) {
      setErrorText('Write or generate a brief summary before publishing.');
      return;
    }
    setPublishing(true);
    setErrorText(null);
    try {
      await onPublish({
        readingRange: readingRange.trim(),
        summary: summary.trim(),
        keyTakeaways: keyTakeaways.trim(),
        sharedQuestions: sharedQuestions.trim(),
        nextReadingPoint: nextReadingPoint.trim(),
        approvedVoiceTranscript: editedVoiceTranscript.trim() || null,
        rawVoiceTranscript,
        aiGenerated,
        aiModel,
        aiWarnings,
      });
      setSummary('');
      setKeyTakeaways('');
      setSharedQuestions('');
      setNextReadingPoint('');
      setRawVoiceTranscript(null);
      setEditedVoiceTranscript('');
      setVoiceTranslation(null);
      setAiGenerated(false);
      setAiModel(null);
      setAiWarnings(null);
      setReadingRange(defaultReadingRange(room));
    } catch (err: unknown) {
      setErrorText(err instanceof Error ? err.message : 'Could not publish recap.');
    } finally {
      setPublishing(false);
    }
  };

  const inputStyle = {
    minHeight: 48,
    borderWidth: 1,
    borderColor: theme.colors.borderStrong,
    borderRadius: theme.radii.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: theme.colors.textPrimary,
    backgroundColor: theme.colors.surfaceElevated,
  };

  return (
    <Surface variant="subtle" padding="lg">
      <View style={{ gap: theme.spacing.md }}>
        <View style={{ gap: 2 }}>
          <AppText variant="label">New Session Recap</AppText>
          <AppText variant="caption" tone="muted">
            Manual entry always works. Optional voice + AI draft uses ONLY explicitly shared room
            items and your reviewed transcript below.
          </AppText>
        </View>

        {/* Optional Voice Capture */}
        <View style={styles.voiceBox}>
          <View style={styles.wrapRow}>
            {(['en', 'ur', 'auto'] as VoiceSpokenLanguage[]).map((lang) => (
              <AppButton
                key={lang}
                label={lang === 'en' ? 'English' : lang === 'ur' ? 'Urdu' : 'Auto'}
                variant={spokenLanguage === lang ? 'primary' : 'secondary'}
                onPress={() => setSpokenLanguage(lang)}
                disabled={isRecording || transcribing}
              />
            ))}
            {spokenLanguage !== 'en' ? (
              <AppButton
                label={outputScript === 'urdu_script' ? 'اُردو script' : 'Roman Urdu'}
                variant="secondary"
                onPress={() =>
                  setOutputScript((prev) =>
                    prev === 'urdu_script' ? 'roman_urdu' : 'urdu_script'
                  )
                }
                disabled={isRecording || transcribing}
              />
            ) : null}
          </View>

          {isRecording ? (
            <View
              style={[
                styles.recordingBar,
                {
                  borderColor: theme.colors.danger,
                  backgroundColor: theme.colors.surface,
                  borderRadius: theme.radii.md,
                },
              ]}
            >
              <View style={[styles.dot, { backgroundColor: theme.colors.danger }]} />
              <AppText variant="label" tone="danger" style={{ flex: 1 }}>
                Recording · {formatElapsedTime(elapsedMs)}
              </AppText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cancel voice recording"
                onPress={() => void handleCancelVoice()}
                style={styles.inlineBtn}
              >
                <Trash2 size={15} color={theme.colors.textSecondary} strokeWidth={1.75} />
                <AppText variant="caption">Cancel</AppText>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Stop recording and transcribe"
                onPress={() => void handleStopAndTranscribe()}
                style={[
                  styles.inlineBtn,
                  { backgroundColor: theme.colors.accent, borderRadius: theme.radii.sm },
                ]}
              >
                <Square size={14} color={theme.colors.onAccent} strokeWidth={1.75} />
                <AppText variant="caption" tone="onAccent">
                  Transcribe
                </AppText>
              </Pressable>
            </View>
          ) : transcribing ? (
            <View style={styles.recordingBar}>
              <ActivityIndicator size="small" color={theme.colors.accent} />
              <AppText variant="caption" tone="muted" style={{ flex: 1 }}>
                Transcribing… temp audio deleted after completion.
              </AppText>
              <AppButton label="Cancel" variant="ghost" onPress={() => void handleCancelVoice()} />
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Record voice summary for recap"
              onPress={() => void handleStartRecording()}
              style={[
                styles.recordTrigger,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.borderStrong,
                  borderRadius: theme.radii.md,
                },
              ]}
            >
              <Mic size={16} color={theme.colors.accent} strokeWidth={1.75} />
              <AppText variant="caption" tone="accent">
                Record voice recap notes (temp audio deleted)
              </AppText>
            </Pressable>
          )}

          {rawVoiceTranscript ? (
            <View style={[styles.ruleBlock, { borderStartColor: theme.colors.highlight }]}>
              <AppText variant="caption" tone="highlight">
                ORIGINAL AI TRANSCRIPTION (REVIEW BEFORE SHARING)
              </AppText>
              <AppText variant="caption" tone="secondary">
                {rawVoiceTranscript}
              </AppText>
            </View>
          ) : null}

          {rawVoiceTranscript || editedVoiceTranscript ? (
            <View style={{ gap: 8 }}>
              <TextInput
                value={editedVoiceTranscript}
                onChangeText={setEditedVoiceTranscript}
                placeholder="Review/edit voice transcript before generating AI recap"
                placeholderTextColor={theme.colors.textMuted}
                multiline
                style={[inputStyle, { minHeight: 72, textAlignVertical: 'top' }]}
              />
              <View style={styles.wrapRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    spokenLanguage === 'en'
                      ? 'Translate voice transcript to Urdu'
                      : 'Translate voice transcript to English'
                  }
                  disabled={translatingVoice || !editedVoiceTranscript.trim()}
                  onPress={() =>
                    void handleTranslateVoice(
                      spokenLanguage === 'en' ? 'en_to_ur' : 'ur_to_en'
                    )
                  }
                  style={[
                    styles.itemToggle,
                    {
                      borderColor: theme.colors.borderStrong,
                      backgroundColor: theme.colors.surface,
                      borderRadius: theme.radii.sm,
                      opacity: translatingVoice || !editedVoiceTranscript.trim() ? 0.5 : 1,
                      minHeight: 40,
                    },
                  ]}
                >
                  <Languages size={15} color={theme.colors.textPrimary} strokeWidth={1.75} />
                  <AppText variant="caption">
                    {translatingVoice
                      ? 'Translating…'
                      : spokenLanguage === 'en'
                        ? 'Translate → Urdu'
                        : 'Translate → English'}
                  </AppText>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Push voice recap notes to summary"
                  disabled={!editedVoiceTranscript.trim()}
                  onPress={() => handlePushToSummary(editedVoiceTranscript)}
                  style={[
                    styles.itemToggle,
                    {
                      borderColor: theme.colors.accent,
                      backgroundColor: theme.colors.accentSubtle,
                      borderRadius: theme.radii.sm,
                      opacity: !editedVoiceTranscript.trim() ? 0.5 : 1,
                      minHeight: 40,
                    },
                  ]}
                >
                  <ArrowDownToLine size={15} color={theme.colors.accent} strokeWidth={1.75} />
                  <AppText variant="caption" tone="accent">
                    Use in Summary
                  </AppText>
                </Pressable>
              </View>

              {voiceTranslation ? (
                <View style={[styles.ruleBlock, { borderStartColor: theme.colors.accent }]}>
                  <AppText variant="caption" tone="accent">
                    EXPLICIT TRANSLATION (
                    {voiceTranslation.direction === 'ur_to_en' ? 'UR → EN' : 'EN → UR'})
                  </AppText>
                  <AppText variant="caption" tone="secondary">
                    {voiceTranslation.translatedText}
                  </AppText>
                  {voiceTranslation.preservedTerms.length > 0 ? (
                    <AppText variant="caption" tone="muted">
                      Preserved terms: {voiceTranslation.preservedTerms.join(', ')}
                    </AppText>
                  ) : null}
                  {voiceTranslation.ambiguityNote ? (
                    <AppText variant="caption" tone="warning">
                      Note: {voiceTranslation.ambiguityNote}
                    </AppText>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Push translated voice notes to summary"
                    onPress={() => handlePushToSummary(voiceTranslation.translatedText)}
                    style={[
                      styles.itemToggle,
                      {
                        borderColor: theme.colors.accent,
                        backgroundColor: theme.colors.accentSubtle,
                        borderRadius: theme.radii.sm,
                        alignSelf: 'flex-start',
                        minHeight: 38,
                      },
                    ]}
                  >
                    <ArrowDownToLine size={14} color={theme.colors.accent} strokeWidth={1.75} />
                    <AppText variant="caption" tone="accent">
                      Use Translation in Summary
                    </AppText>
                  </Pressable>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>

        {/* Explicit shared-item context selector */}
        {sharedItems.length > 0 ? (
          <View style={{ gap: 6 }}>
            <AppText variant="caption" tone="secondary">
              Include explicitly shared items for AI draft:
            </AppText>
            <View style={styles.wrapRow}>
              {sharedItems.map((item) => {
                const selected = !excludedItemIds.includes(item.id);
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: selected }}
                    onPress={() => toggleItemSelection(item.id)}
                    style={[
                      styles.itemToggle,
                      {
                        borderColor: selected ? theme.colors.accent : theme.colors.border,
                        backgroundColor: selected
                          ? theme.colors.accentSubtle
                          : theme.colors.surface,
                        borderRadius: theme.radii.sm,
                      },
                    ]}
                  >
                    <CheckSquare
                      size={14}
                      color={selected ? theme.colors.accent : theme.colors.textMuted}
                      strokeWidth={1.75}
                    />
                    <AppText
                      variant="caption"
                      tone={selected ? 'accent' : 'muted'}
                      numberOfLines={1}
                    >
                      {item.title || (item.itemType === 'ai_explanation' ? 'AI note' : 'Note')}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}

        {/* One Generate Recap with AI action */}
        <View style={styles.wrapRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Generate session recap draft with AI"
            disabled={generating || isRecording || transcribing}
            onPress={() => void handleGenerateWithAi()}
            style={[
              styles.aiBtn,
              {
                backgroundColor: theme.colors.surfaceElevated,
                borderColor: theme.colors.accent,
                borderRadius: theme.radii.md,
                opacity: generating || isRecording || transcribing ? 0.6 : 1,
              },
            ]}
          >
            {generating ? (
              <ActivityIndicator size="small" color={theme.colors.accent} />
            ) : (
              <Sparkles size={16} color={theme.colors.accent} strokeWidth={1.75} />
            )}
            <AppText variant="label" tone="accent">
              {generating ? 'Generating Draft…' : 'Generate Recap with AI'}
            </AppText>
          </Pressable>
          {generating ? (
            <AppButton
              label="Cancel"
              variant="ghost"
              onPress={() => {
                abortRef.current?.abort();
                setGenerating(false);
              }}
            />
          ) : null}
        </View>

        {errorText ? (
          <View style={[styles.ruleBlock, { borderStartColor: theme.colors.danger }]}>
            <AppText variant="caption" tone="danger">
              {errorText}
            </AppText>
          </View>
        ) : null}

        {aiWarnings ? (
          <View style={[styles.ruleBlock, { borderStartColor: theme.colors.warning }]}>
            <AppText variant="caption" tone="warning">
              AI Integrity Notice: {aiWarnings}
            </AppText>
          </View>
        ) : null}

        {/* Editable fields (review before publishing) */}
        <View style={{ gap: theme.spacing.sm }}>
          <TextInput
            value={readingRange}
            onChangeText={setReadingRange}
            placeholder="Reading range (e.g., Chapter 2 · Pages 12–24)"
            placeholderTextColor={theme.colors.textMuted}
            style={inputStyle}
          />
          <TextInput
            value={summary}
            onChangeText={setSummary}
            placeholder="Summary (required before publishing)"
            placeholderTextColor={theme.colors.textMuted}
            multiline
            style={[inputStyle, { minHeight: 76, textAlignVertical: 'top' }]}
          />
          <TextInput
            value={keyTakeaways}
            onChangeText={setKeyTakeaways}
            placeholder="Key takeaways (bullets, optional)"
            placeholderTextColor={theme.colors.textMuted}
            multiline
            style={[inputStyle, { minHeight: 72, textAlignVertical: 'top' }]}
          />
          <TextInput
            value={sharedQuestions}
            onChangeText={setSharedQuestions}
            placeholder="Open questions to investigate (optional)"
            placeholderTextColor={theme.colors.textMuted}
            multiline
            style={[inputStyle, { minHeight: 56, textAlignVertical: 'top' }]}
          />
          <TextInput
            value={nextReadingPoint}
            onChangeText={setNextReadingPoint}
            placeholder="Next reading point (optional)"
            placeholderTextColor={theme.colors.textMuted}
            style={inputStyle}
          />
        </View>

        <AppButton
          label={aiGenerated ? 'Review Complete · Publish Recap' : 'Post Session Recap'}
          loading={publishing}
          onPress={() => void handlePublish()}
        />
      </View>
    </Surface>
  );
}

const styles = StyleSheet.create({
  voiceBox: {
    gap: 8,
  },
  wrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
  },
  recordingBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  inlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 38,
    paddingHorizontal: 10,
  },
  recordTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 44,
    borderWidth: 1,
    paddingHorizontal: 12,
  },
  itemToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    maxWidth: 200,
    borderWidth: 1,
    paddingHorizontal: 10,
  },
  aiBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    borderWidth: 1,
    paddingHorizontal: 14,
  },
  ruleBlock: {
    borderStartWidth: 3,
    paddingStart: 12,
    gap: 4,
  },
});
