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
import { FilePlus2, Languages, Mic, Send, Sparkles, Square, Trash2, X } from 'lucide-react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { saveVoiceTranscript } from '@/data/sqlite/voiceRepositories';
import type { LocatorType } from '@/domain/models';
import { AiProviderError } from '@/features/ai/types';
import { usePreferencesStore } from '@/store/usePreferencesStore';
import { useTheme } from '@/theme/ThemeProvider';
import {
  deleteTempAudioSafely,
  formatElapsedTime,
  MAX_RECORDING_DURATION_MS,
  readAudioAsBase64,
  validateAudioRecording,
} from './audioCapture';
import type {
  TranslationDirection,
  TranslationResult,
  UrduOutputScript,
  VoiceSpokenLanguage,
  VoiceTranscriptResult,
} from './types';
import {
  improvePunctuationWithGemini,
  transcribeAudioWithGemini,
  translateTextWithGemini,
} from './voiceAiService';
import { formatVoiceTranscriptForNote } from './noteOrganizer';
import { SaveToNoteModal } from './SaveToNoteModal';

export interface VoiceComposerProps {
  bookId?: string | null;
  bookTitle?: string | null;
  chapterLabel?: string | null;
  locatorType?: LocatorType | null;
  locatorValue?: string | null;
  onAskAi: (questionText: string) => void;
  onNotesChanged?: () => void;
  onClose?: () => void;
}

const LANGUAGE_OPTIONS: readonly { key: VoiceSpokenLanguage; label: string }[] = [
  { key: 'ur', label: 'Urdu' },
  { key: 'en', label: 'English' },
  { key: 'auto', label: 'Auto' },
];

const OUTPUT_SCRIPT_OPTIONS: readonly { key: UrduOutputScript; label: string }[] = [
  { key: 'urdu_script', label: 'Urdu script (اُردو)' },
  { key: 'roman_urdu', label: 'Roman Urdu' },
];

function getClockMs(): number {
  return Date.now();
}

export function VoiceComposer({
  bookId = null,
  bookTitle = null,
  chapterLabel = null,
  locatorType = null,
  locatorValue = null,
  onAskAi,
  onNotesChanged,
  onClose,
}: VoiceComposerProps): React.JSX.Element {
  const { theme } = useTheme();
  const urduScriptPref = usePreferencesStore((s) => s.urduScript);

  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [spokenLanguage, setSpokenLanguage] = useState<VoiceSpokenLanguage>('ur');
  const [outputScript, setOutputScript] = useState<UrduOutputScript>('urdu_script');

  const [isRecording, setIsRecording] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [transcribing, setTranscribing] = useState(false);
  const [punctuating, setPunctuating] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const [transcriptResult, setTranscriptResult] = useState<VoiceTranscriptResult | null>(null);
  const [editedText, setEditedText] = useState('');
  const [punctuatedText, setPunctuatedText] = useState<string | null>(null);
  const [translation, setTranslation] = useState<TranslationResult | null>(null);
  const [notePickerOpen, setNotePickerOpen] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const startedAtRef = useRef<number>(0);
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

  const handleStartRecording = async (): Promise<void> => {
    setErrorText(null);
    setTranscriptResult(null);
    setEditedText('');
    setPunctuatedText(null);
    setTranslation(null);

    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        setErrorText(
          'Microphone permission is required for push-to-talk. You can grant it in Android App Settings or type your question instead.'
        );
        return;
      }

      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });

      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record();

      startedAtRef.current = getClockMs();
      setElapsedMs(0);
      setIsRecording(true);

      timerRef.current = setInterval(() => {
        const next = getClockMs() - startedAtRef.current;
        setElapsedMs(next);
        if (next >= MAX_RECORDING_DURATION_MS) {
          void handleStopAndTranscribe();
        }
      }, 250);
    } catch {
      setIsRecording(false);
      stopTimer();
      setErrorText('Could not start microphone recording. Please check permissions and retry.');
    }
  };

  const handleCancelRecording = async (): Promise<void> => {
    stopTimer();
    abortRef.current?.abort();
    setTranscribing(false);

    let uriToDelete = lastAudioUriRef.current;
    if (isRecording) {
      try {
        await audioRecorder.stop();
        uriToDelete = audioRecorder.uri ?? uriToDelete;
      } catch {
        // Ignore stop error on cancel
      }
      setIsRecording(false);
    }

    await deleteTempAudioSafely(uriToDelete);
    lastAudioUriRef.current = null;
    setElapsedMs(0);
  };

  const handleStopAndTranscribe = async (): Promise<void> => {
    stopTimer();
    const durationMs = Math.max(0, getClockMs() - startedAtRef.current);
    setIsRecording(false);

    let recordedUri: string | null = null;
    try {
      await audioRecorder.stop();
      recordedUri = audioRecorder.uri ?? null;
      lastAudioUriRef.current = recordedUri;

      if (!recordedUri) {
        setErrorText('No recording file was saved. Please try again.');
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

      const result = await transcribeAudioWithGemini({
        audioBase64: base64,
        mimeType: validation.mimeType,
        spokenLanguage,
        outputScript,
        signal: controller.signal,
      });

      if (!controller.signal.aborted) {
        setTranscriptResult(result);
        setEditedText(result.rawTranscript);
      }
    } catch (err: unknown) {
      if (err instanceof AiProviderError && err.kind === 'cancelled') {
        return;
      }
      setErrorText(
        err instanceof Error
          ? err.message
          : 'Could not transcribe recording. Please retry or type your question.'
      );
    } finally {
      setTranscribing(false);
      // Privacy invariant: always delete temp raw audio immediately after transcription/error
      await deleteTempAudioSafely(recordedUri ?? lastAudioUriRef.current);
      lastAudioUriRef.current = null;
      try {
        await setAudioModeAsync({ allowsRecording: false });
      } catch {
        // Ignore audio mode reset failure
      }
    }
  };

  const handleImprovePunctuation = async (): Promise<void> => {
    const source = editedText.trim();
    if (!source || punctuating) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setPunctuating(true);
    setErrorText(null);
    try {
      const cleaned = await improvePunctuationWithGemini({
        sourceText: source,
        spokenLanguage,
        outputScript,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setPunctuatedText(cleaned);
      }
    } catch (err: unknown) {
      if (err instanceof AiProviderError && err.kind === 'cancelled') return;
      setErrorText(err instanceof Error ? err.message : 'Could not improve punctuation.');
    } finally {
      setPunctuating(false);
    }
  };

  const handleTranslate = async (direction: TranslationDirection): Promise<void> => {
    const source = editedText.trim();
    if (!source || translating) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setTranslating(true);
    setErrorText(null);
    try {
      const res = await translateTextWithGemini({
        sourceText: source,
        direction,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setTranslation(res);
      }
    } catch (err: unknown) {
      if (err instanceof AiProviderError && err.kind === 'cancelled') return;
      setErrorText(err instanceof Error ? err.message : 'Could not translate text.');
    } finally {
      setTranslating(false);
    }
  };

  const handleSubmitToAi = async (): Promise<void> => {
    const finalText = editedText.trim();
    if (!finalText) return;

    // Persist transcript text versions privately (zero raw audio stored!)
    if (transcriptResult) {
      try {
        await saveVoiceTranscript({
          bookId,
          locatorType,
          locatorValue,
          spokenLanguage: transcriptResult.spokenLanguage,
          outputScript: transcriptResult.outputScript,
          rawTranscript: transcriptResult.rawTranscript,
          editedTranscript: finalText !== transcriptResult.rawTranscript ? finalText : null,
          punctuatedTranscript: punctuatedText,
          translatedText: translation?.translatedText ?? null,
          translationDirection: translation?.direction ?? null,
          asrProvider: transcriptResult.provider,
          asrModel: transcriptResult.model,
        });
      } catch {
        // Do not block sending the question if local transcript history save fails
      }
    }

    onAskAi(finalText);
  };

  const isUrduDisplay = spokenLanguage === 'ur' && outputScript === 'urdu_script';
  const showScriptPicker = spokenLanguage !== 'en';

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
          borderRadius: theme.radii.md,
          padding: theme.spacing.md,
          gap: theme.spacing.md,
        },
      ]}
    >
      <View style={styles.rowBetween}>
        <View style={styles.row}>
          <Mic size={16} color={theme.colors.accent} strokeWidth={1.75} />
          <AppText variant="label">Voice Question</AppText>
        </View>
        {onClose ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close voice recorder"
            onPress={() => {
              void handleCancelRecording();
              onClose();
            }}
            style={styles.closeBtn}
          >
            <X size={18} color={theme.colors.textSecondary} strokeWidth={1.75} />
          </Pressable>
        ) : null}
      </View>

      <View style={{ gap: theme.spacing.xs }}>
        <AppText variant="caption" tone="muted">
          Spoken language
        </AppText>
        <View style={styles.wrapRow}>
          {LANGUAGE_OPTIONS.map((opt) => (
            <Pressable
              key={opt.key}
              accessibilityRole="button"
              accessibilityLabel={`Spoken language ${opt.label}`}
              onPress={() => setSpokenLanguage(opt.key)}
              disabled={isRecording || transcribing}
              style={[
                styles.chip,
                {
                  borderColor:
                    spokenLanguage === opt.key ? theme.colors.accent : theme.colors.borderStrong,
                  backgroundColor:
                    spokenLanguage === opt.key
                      ? theme.colors.accentSubtle
                      : theme.colors.surfaceSubtle,
                  borderRadius: theme.radii.sm,
                },
              ]}
            >
              <AppText variant="caption" tone={spokenLanguage === opt.key ? 'accent' : 'secondary'}>
                {opt.label}
              </AppText>
            </Pressable>
          ))}
        </View>
      </View>

      {showScriptPicker ? (
        <View style={{ gap: theme.spacing.xs }}>
          <AppText variant="caption" tone="muted">
            Output script preference (not a separate spoken language)
          </AppText>
          <View style={styles.wrapRow}>
            {OUTPUT_SCRIPT_OPTIONS.map((opt) => (
              <Pressable
                key={opt.key}
                accessibilityRole="button"
                accessibilityLabel={`Output script ${opt.label}`}
                onPress={() => setOutputScript(opt.key)}
                disabled={isRecording || transcribing}
                style={[
                  styles.chip,
                  {
                    borderColor:
                      outputScript === opt.key ? theme.colors.highlight : theme.colors.border,
                    backgroundColor:
                      outputScript === opt.key
                        ? theme.colors.surfaceElevated
                        : theme.colors.surface,
                    borderRadius: theme.radii.sm,
                  },
                ]}
              >
                <AppText
                  variant="caption"
                  tone={outputScript === opt.key ? 'highlight' : 'secondary'}
                >
                  {opt.label}
                </AppText>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      {isRecording ? (
        <View
          style={[
            styles.recordingBar,
            {
              backgroundColor: theme.colors.surfaceSubtle,
              borderColor: theme.colors.danger,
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
            accessibilityLabel="Cancel recording and delete audio"
            onPress={() => void handleCancelRecording()}
            style={styles.inlineBtn}
          >
            <Trash2 size={16} color={theme.colors.textSecondary} strokeWidth={1.75} />
            <AppText variant="caption">Cancel</AppText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Stop recording and transcribe"
            onPress={() => void handleStopAndTranscribe()}
            style={[
              styles.inlineBtn,
              {
                backgroundColor: theme.colors.accent,
                borderRadius: theme.radii.sm,
              },
            ]}
          >
            <Square size={14} color={theme.colors.onAccent} strokeWidth={1.75} />
            <AppText variant="caption" tone="onAccent">
              Stop
            </AppText>
          </Pressable>
        </View>
      ) : transcribing ? (
        <View style={styles.recordingBar}>
          <ActivityIndicator size="small" color={theme.colors.accent} />
          <AppText variant="caption" tone="secondary" style={{ flex: 1 }}>
            Transcribing with Gemini… temp audio deleted after completion.
          </AppText>
          <AppButton label="Cancel" variant="ghost" onPress={() => void handleCancelRecording()} />
        </View>
      ) : (
        <AppButton
          label={transcriptResult ? 'Record Again' : 'Hold or Tap to Record'}
          onPress={() => void handleStartRecording()}
          accessibilityLabel="Start push-to-talk recording"
        />
      )}

      {errorText ? (
        <View style={[styles.ruleBlock, { borderStartColor: theme.colors.danger }]}>
          <AppText variant="caption" tone="danger">
            {errorText}
          </AppText>
        </View>
      ) : null}

      {transcriptResult ? (
        <View style={{ gap: theme.spacing.sm }}>
          <View style={[styles.ruleBlock, { borderStartColor: theme.colors.highlight }]}>
            <AppText variant="caption" tone="highlight">
              AI TRANSCRIPTION — REVIEW BEFORE SENDING ({transcriptResult.model} ·{' '}
              {(transcriptResult.latencyMs / 1000).toFixed(1)}s)
            </AppText>
            <AppText
              variant="bodySmall"
              tone="secondary"
              language={isUrduDisplay ? 'ur' : undefined}
              urduScript={isUrduDisplay ? urduScriptPref : undefined}
            >
              {transcriptResult.rawTranscript}
            </AppText>
            {transcriptResult.uncertaintyNote ? (
              <AppText variant="caption" tone="warning">
                Note: {transcriptResult.uncertaintyNote}
              </AppText>
            ) : null}
          </View>

          <View style={{ gap: 4 }}>
            <AppText variant="caption" tone="secondary">
              Edit before sending (original transcription above stays preserved)
            </AppText>
            <TextInput
              value={editedText}
              onChangeText={setEditedText}
              multiline
              accessibilityLabel="Edit transcript before sending"
              style={[
                styles.input,
                {
                  borderColor: theme.colors.borderStrong,
                  backgroundColor: theme.colors.surfaceElevated,
                  color: theme.colors.textPrimary,
                  borderRadius: theme.radii.md,
                  textAlign: isUrduDisplay ? 'right' : 'left',
                },
              ]}
            />
          </View>

          <View style={styles.wrapRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Translate transcript to English or Urdu"
              disabled={translating || !editedText.trim()}
              onPress={() =>
                void handleTranslate(spokenLanguage === 'en' ? 'en_to_ur' : 'ur_to_en')
              }
              style={[
                styles.actionChip,
                {
                  backgroundColor: theme.colors.surfaceSubtle,
                  borderRadius: theme.radii.sm,
                  opacity: translating || !editedText.trim() ? 0.5 : 1,
                },
              ]}
            >
              <Languages size={14} color={theme.colors.textPrimary} strokeWidth={1.75} />
              <AppText variant="caption">
                {translating
                  ? 'Translating…'
                  : spokenLanguage === 'en'
                    ? 'Translate → Urdu'
                    : 'Translate → English'}
              </AppText>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Improve punctuation as separate draft"
              disabled={punctuating || !editedText.trim()}
              onPress={() => void handleImprovePunctuation()}
              style={[
                styles.actionChip,
                {
                  backgroundColor: theme.colors.surfaceSubtle,
                  borderRadius: theme.radii.sm,
                  opacity: punctuating || !editedText.trim() ? 0.5 : 1,
                },
              ]}
            >
              <Sparkles size={14} color={theme.colors.textPrimary} strokeWidth={1.75} />
              <AppText variant="caption">
                {punctuating ? 'Cleaning…' : 'Improve punctuation'}
              </AppText>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Save voice transcript to notes"
              disabled={!editedText.trim()}
              onPress={() => {
                setSavedNotice(null);
                setNotePickerOpen(true);
              }}
              style={[
                styles.actionChip,
                {
                  backgroundColor: theme.colors.accentSubtle,
                  borderRadius: theme.radii.sm,
                  opacity: !editedText.trim() ? 0.5 : 1,
                },
              ]}
            >
              <FilePlus2 size={14} color={theme.colors.accent} strokeWidth={1.75} />
              <AppText variant="caption" tone="accent">
                Save to Notes
              </AppText>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Ask AI using reviewed transcript"
              disabled={!editedText.trim()}
              onPress={() => void handleSubmitToAi()}
              style={[
                styles.actionChip,
                {
                  backgroundColor: theme.colors.accent,
                  borderRadius: theme.radii.sm,
                  opacity: !editedText.trim() ? 0.5 : 1,
                },
              ]}
            >
              <Send size={14} color={theme.colors.onAccent} strokeWidth={1.75} />
              <AppText variant="caption" tone="onAccent">
                Ask AI
              </AppText>
            </Pressable>
          </View>

          {savedNotice ? (
            <AppText variant="caption" tone="accent">
              {savedNotice}
            </AppText>
          ) : null}

          {punctuatedText ? (
            <View style={[styles.ruleBlock, { borderStartColor: theme.colors.borderStrong }]}>
              <AppText variant="caption" tone="secondary">
                DERIVED PUNCTUATED DRAFT
              </AppText>
              <AppText
                variant="bodySmall"
                language={isUrduDisplay ? 'ur' : undefined}
                urduScript={isUrduDisplay ? urduScriptPref : undefined}
              >
                {punctuatedText}
              </AppText>
              <AppButton
                label="Use punctuated draft"
                variant="ghost"
                onPress={() => setEditedText(punctuatedText)}
              />
            </View>
          ) : null}

          {translation ? (
            <View style={[styles.ruleBlock, { borderStartColor: theme.colors.accent }]}>
              <AppText variant="caption" tone="accent">
                EXPLICIT TRANSLATION ({translation.direction === 'ur_to_en' ? 'UR → EN' : 'EN → UR'})
              </AppText>
              <AppText
                variant="bodySmall"
                language={translation.direction === 'en_to_ur' ? 'ur' : 'en'}
                urduScript={translation.direction === 'en_to_ur' ? urduScriptPref : undefined}
              >
                {translation.translatedText}
              </AppText>
              {translation.preservedTerms.length > 0 ? (
                <AppText variant="caption" tone="muted">
                  Preserved terms: {translation.preservedTerms.join(', ')}
                </AppText>
              ) : null}
              {translation.ambiguityNote ? (
                <AppText variant="caption" tone="warning">
                  Note: {translation.ambiguityNote}
                </AppText>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}

      <AppText variant="caption" tone="muted">
        Privacy: audio stays temporary only for transcription and is deleted immediately after or on
        cancel. Raw audio is never saved or logged.
      </AppText>

      {notePickerOpen && transcriptResult ? (
        <SaveToNoteModal
          visible
          currentBookId={bookId}
          currentBookTitle={bookTitle ?? 'اقرأ Reading'}
          locatorType={locatorType}
          locatorValue={locatorValue}
          chapterLabel={chapterLabel}
          defaultNewTitle={
            bookTitle && chapterLabel
              ? `${bookTitle} · ${chapterLabel}`
              : bookTitle
                ? `${bookTitle} · Voice Note`
                : 'Voice Note'
          }
          formattedAddition={formatVoiceTranscriptForNote({
            bookTitle,
            chapterLabel,
            locatorValue,
            rawTranscript: transcriptResult.rawTranscript,
            editedTranscript: editedText,
            punctuatedTranscript: punctuatedText,
            translatedText: translation?.translatedText ?? null,
            translationDirection: translation?.direction ?? null,
            preservedTerms: translation?.preservedTerms,
            ambiguityNote: translation?.ambiguityNote,
            model: transcriptResult.model,
          })}
          onClose={() => setNotePickerOpen(false)}
          onSaved={(msg, updatedCurrentBook) => {
            setSavedNotice(msg);
            if (updatedCurrentBook) {
              onNotesChanged?.();
            }
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderWidth: 1,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  wrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  closeBtn: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chip: {
    minHeight: 40,
    paddingHorizontal: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordingBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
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
    minHeight: 40,
    paddingHorizontal: 10,
  },
  ruleBlock: {
    borderStartWidth: 3,
    paddingStart: 12,
    gap: 4,
  },
  input: {
    minHeight: 72,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    textAlignVertical: 'top',
  },
  actionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 12,
  },
});
