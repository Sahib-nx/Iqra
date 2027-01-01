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
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import {
  BookmarkPlus,
  FilePlus2,
  Languages,
  Mic,
  Send,
  Settings,
  Share2,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { saveKnowledgeItem } from '@/data/sqlite/knowledgeRepositories';
import { saveVoiceTranscript } from '@/data/sqlite/voiceRepositories';
import type { BookLanguage, LocatorType } from '@/domain/models';
import { AiProviderError } from '@/features/ai/types';
import { ShareToRoomModal } from '@/features/rooms/ShareToRoomModal';
import { usePreferencesStore } from '@/store/usePreferencesStore';
import { useTheme } from '@/theme/ThemeProvider';
import {
  deleteTempAudioSafely,
  formatElapsedTime,
  MAX_RECORDING_DURATION_MS,
  readAudioAsBase64,
  validateAudioRecording,
} from './audioCapture';
import {
  describeRecordingFailure,
  ensureForegroundMicPermission,
  openAppPermissionSettings,
  type MicPermissionState,
} from './micPermission';
import { formatVoiceTranscriptForNote } from './noteOrganizer';
import { SaveToNoteModal } from './SaveToNoteModal';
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

export interface VoiceComposerProps {
  bookId?: string | null;
  bookTitle?: string | null;
  bookEdition?: string | null;
  chapterLabel?: string | null;
  locatorType?: LocatorType | null;
  locatorValue?: string | null;
  /** Optional explicit Ask AI handler — voice notes are NEVER sent automatically */
  onAskAi?: (promptText: string) => void;
  onNotesChanged?: () => void;
  onClose?: () => void;
}

const LANGUAGE_OPTIONS: readonly { key: VoiceSpokenLanguage; label: string }[] = [
  { key: 'ur', label: 'Urdu' },
  { key: 'en', label: 'English' },
  { key: 'ar', label: 'Arabic' },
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
  bookEdition = null,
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

  const [permissionState, setPermissionState] = useState<MicPermissionState | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [pendingAudio, setPendingAudio] = useState<{
    base64: string;
    mimeType: string;
    durationMs: number;
  } | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [punctuating, setPunctuating] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const [transcriptResult, setTranscriptResult] = useState<VoiceTranscriptResult | null>(null);
  const [editedText, setEditedText] = useState('');
  const [punctuatedText, setPunctuatedText] = useState<string | null>(null);
  const [translation, setTranslation] = useState<TranslationResult | null>(null);
  const [notePickerOpen, setNotePickerOpen] = useState(false);
  const [shareRoomOpen, setShareRoomOpen] = useState(false);
  const [savingVault, setSavingVault] = useState(false);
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

  const runTranscription = async (audio: {
    base64: string;
    mimeType: string;
    durationMs: number;
  }): Promise<void> => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setTranscribing(true);
    setErrorText(null);
    try {
      const result = await transcribeAudioWithGemini({
        audioBase64: audio.base64,
        mimeType: audio.mimeType,
        spokenLanguage,
        outputScript,
        signal: controller.signal,
      });

      if (!controller.signal.aborted && abortRef.current === controller) {
        setTranscriptResult(result);
        setEditedText(result.rawTranscript);
        setPendingAudio(null);
      }
    } catch (err: unknown) {
      if (abortRef.current !== controller) {
        return;
      }
      if (err instanceof AiProviderError && err.kind === 'cancelled') {
        return;
      }
      setErrorText(
        err instanceof Error
          ? err.message
          : 'Could not transcribe recording. Tap Transcribe to retry.'
      );
    } finally {
      if (abortRef.current === controller) {
        setTranscribing(false);
      }
    }
  };

  const handleStartRecording = async (): Promise<void> => {
    setErrorText(null);
    setSavedNotice(null);
    setTranscriptResult(null);
    setEditedText('');
    setPunctuatedText(null);
    setTranslation(null);
    setPendingAudio(null);

    let permissionGranted = false;
    try {
      const perm = await ensureForegroundMicPermission();
      setPermissionState(perm.state);
      if (perm.state !== 'granted') {
        setErrorText(
          perm.message ??
            'Microphone access is required to record a voice note. Open App Info → Permissions → Microphone to enable it.'
        );
        return;
      }
      permissionGranted = true;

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
          void handleStopRecording();
        }
      }, 250);
    } catch (err: unknown) {
      setIsRecording(false);
      stopTimer();
      // Permission IS granted — report actual recording failure instead of blaming permissions!
      setErrorText(
        permissionGranted
          ? describeRecordingFailure(err)
          : 'Could not check microphone permission. Please retry or open App Settings.'
      );
    }
  };

  const handleCancelRecording = async (): Promise<void> => {
    stopTimer();
    abortRef.current?.abort();
    setTranscribing(false);
    setPendingAudio(null);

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

  const handleStopRecording = async (): Promise<void> => {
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

      const audioPayload = { base64, mimeType: validation.mimeType, durationMs };
      setPendingAudio(audioPayload);
      await runTranscription(audioPayload);
    } catch (err: unknown) {
      setErrorText(describeRecordingFailure(err));
    } finally {
      // Privacy invariant: always delete temp raw audio file immediately after read/error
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
      if (!controller.signal.aborted && abortRef.current === controller) {
        setPunctuatedText(cleaned);
      }
    } catch (err: unknown) {
      if (abortRef.current !== controller) return;
      if (err instanceof AiProviderError && err.kind === 'cancelled') return;
      setErrorText(err instanceof Error ? err.message : 'Could not improve punctuation.');
    } finally {
      if (abortRef.current === controller) {
        setPunctuating(false);
      }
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
      if (!controller.signal.aborted && abortRef.current === controller) {
        setTranslation(res);
      }
    } catch (err: unknown) {
      if (abortRef.current !== controller) return;
      if (err instanceof AiProviderError && err.kind === 'cancelled') return;
      setErrorText(err instanceof Error ? err.message : 'Could not translate text.');
    } finally {
      if (abortRef.current === controller) {
        setTranslating(false);
      }
    }
  };

  const persistTranscriptSnapshot = async (): Promise<void> => {
    if (!transcriptResult) return;
    const finalText = editedText.trim();
    if (!finalText) return;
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
      // Do not block note/vault/room actions if transcript archive save fails
    }
  };

  const buildFormattedVoiceBody = (): string =>
    formatVoiceTranscriptForNote({
      bookTitle: bookEdition && bookTitle ? `${bookTitle} (${bookEdition})` : bookTitle,
      chapterLabel,
      locatorValue,
      rawTranscript: transcriptResult?.rawTranscript ?? editedText.trim(),
      editedTranscript: editedText.trim(),
      punctuatedTranscript: punctuatedText,
      translatedText: translation?.translatedText ?? null,
      translationDirection: translation?.direction ?? null,
      preservedTerms: translation?.preservedTerms,
      ambiguityNote: translation?.ambiguityNote,
      model: transcriptResult?.model ?? 'manual',
    });

  const handleSaveToVault = async (): Promise<void> => {
    const text = editedText.trim();
    if (!text || savingVault) return;
    setSavingVault(true);
    setSavedNotice(null);
    setErrorText(null);
    try {
      await persistTranscriptSnapshot();
      const lang: BookLanguage =
        spokenLanguage === 'ur' ? 'ur' : spokenLanguage === 'ar' ? 'ar' : spokenLanguage === 'en' ? 'en' : 'mixed';
      await saveKnowledgeItem({
        sourceType: 'note',
        bookId,
        bookTitle,
        chapterLabel,
        locatorType,
        locatorValue,
        title:
          bookTitle && chapterLabel
            ? `${bookTitle} · ${chapterLabel} (Voice Note)`
            : bookTitle
              ? `${bookTitle} · Voice Note`
              : 'Standalone Voice Note',
        body: buildFormattedVoiceBody(),
        language: lang,
        provenanceLabel: 'VOICE NOTE',
      });
      setSavedNotice('Saved to Knowledge Vault.');
    } catch (err: unknown) {
      setErrorText(err instanceof Error ? err.message : 'Could not save voice note to Vault.');
    } finally {
      setSavingVault(false);
    }
  };

  const handleExplicitAskAi = async (): Promise<void> => {
    if (!onAskAi) return;
    const finalText = editedText.trim();
    if (!finalText) return;
    await persistTranscriptSnapshot();
    onAskAi(finalText);
  };

  const isRtlDisplay =
    (spokenLanguage === 'ur' && outputScript === 'urdu_script') || spokenLanguage === 'ar';
  const showScriptPicker = spokenLanguage === 'ur' || spokenLanguage === 'auto';
  const translationLabel =
    translation?.direction === 'en_to_ur' || translation?.direction === 'to_ur'
      ? '→ Urdu'
      : translation?.direction === 'to_ar'
        ? '→ Arabic'
        : '→ English';
  const provenanceSummary = [
    bookTitle,
    bookEdition,
    chapterLabel,
    locatorType === 'pdf_page' || locatorType === 'physical_page'
      ? locatorValue
        ? `Page ${locatorValue}`
        : null
      : locatorValue,
  ]
    .filter(Boolean)
    .join(' · ');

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
        <View style={{ flex: 1, gap: 2 }}>
          <View style={styles.row}>
            <Mic size={16} color={theme.colors.accent} strokeWidth={1.75} />
            <AppText variant="label">Voice Notes &amp; Transcription</AppText>
          </View>
          {provenanceSummary ? (
            <AppText variant="caption" tone="muted" numberOfLines={1}>
              {provenanceSummary}
            </AppText>
          ) : (
            <AppText variant="caption" tone="muted">
              Standalone voice note (foreground recording only)
            </AppText>
          )}
        </View>
        {onClose ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close Voice Notes"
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
          Recording language
        </AppText>
        <View style={styles.wrapRow}>
          {LANGUAGE_OPTIONS.map((opt) => (
            <Pressable
              key={opt.key}
              accessibilityRole="button"
              accessibilityLabel={`Recording language ${opt.label}`}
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
            Urdu output script preference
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
            onPress={() => void handleStopRecording()}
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
            Transcribing audio… temporary recording deleted right after.
          </AppText>
          <AppButton label="Cancel" variant="ghost" onPress={() => void handleCancelRecording()} />
        </View>
      ) : (
        <View style={styles.wrapRow}>
          <AppButton
            label={transcriptResult ? 'Record Again' : 'Record Voice Note'}
            onPress={() => void handleStartRecording()}
            accessibilityLabel="Start foreground voice note recording"
          />
          {pendingAudio ? (
            <AppButton
              label="Transcribe"
              variant="secondary"
              onPress={() => void runTranscription(pendingAudio)}
              accessibilityLabel="Retry audio transcription"
            />
          ) : null}
        </View>
      )}

      {errorText ? (
        <View style={[styles.ruleBlock, { borderStartColor: theme.colors.danger }]}>
          <AppText variant="caption" tone="danger">
            {errorText}
          </AppText>
          {permissionState === 'denied' || permissionState === 'permanently_denied' ? (
            <View style={{ marginTop: 4 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open Android App Info permission settings"
                onPress={() => void openAppPermissionSettings()}
                style={[
                  styles.actionChip,
                  {
                    alignSelf: 'flex-start',
                    backgroundColor: theme.colors.surfaceSubtle,
                    borderWidth: 1,
                    borderColor: theme.colors.borderStrong,
                    borderRadius: theme.radii.sm,
                  },
                ]}
              >
                <Settings size={14} color={theme.colors.accent} strokeWidth={1.75} />
                <AppText variant="caption" tone="accent">
                  Open App Settings
                </AppText>
              </Pressable>
            </View>
          ) : null}
        </View>
      ) : null}

      {transcriptResult ? (
        <View style={{ gap: theme.spacing.sm }}>
          <View style={[styles.ruleBlock, { borderStartColor: theme.colors.highlight }]}>
            <AppText variant="caption" tone="highlight">
              ORIGINAL TRANSCRIPTION ({transcriptResult.model} ·{' '}
              {(transcriptResult.latencyMs / 1000).toFixed(1)}s)
            </AppText>
            <AppText
              variant="bodySmall"
              tone="secondary"
              language={isRtlDisplay ? (spokenLanguage === 'ar' ? 'ar' : 'ur') : undefined}
              urduScript={spokenLanguage === 'ur' ? urduScriptPref : undefined}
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
              Editable transcript (original above stays preserved)
            </AppText>
            <TextInput
              value={editedText}
              onChangeText={setEditedText}
              multiline
              accessibilityLabel="Edit voice note transcript"
              style={[
                styles.input,
                {
                  borderColor: theme.colors.borderStrong,
                  backgroundColor: theme.colors.surfaceElevated,
                  color: theme.colors.textPrimary,
                  borderRadius: theme.radii.md,
                  textAlign: isRtlDisplay ? 'right' : 'left',
                  writingDirection: isRtlDisplay ? 'rtl' : 'ltr',
                },
              ]}
            />
          </View>

          {/* Explicit text cleanup & translation actions (never automatic) */}
          <View style={styles.wrapRow}>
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
              accessibilityLabel="Translate transcript to English"
              disabled={translating || !editedText.trim()}
              onPress={() => void handleTranslate('to_en')}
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
              <AppText variant="caption">Translate → English</AppText>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Translate transcript to Urdu"
              disabled={translating || !editedText.trim()}
              onPress={() => void handleTranslate('to_ur')}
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
              <AppText variant="caption">Translate → Urdu</AppText>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Translate transcript to Arabic"
              disabled={translating || !editedText.trim()}
              onPress={() => void handleTranslate('to_ar')}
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
              <AppText variant="caption">Translate → Arabic</AppText>
            </Pressable>
          </View>

          {/* Save, Share, and strictly optional Ask AI */}
          <View style={styles.wrapRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Save voice note to Notes"
              disabled={!editedText.trim()}
              onPress={() => {
                setSavedNotice(null);
                void persistTranscriptSnapshot();
                setNotePickerOpen(true);
              }}
              style={[
                styles.actionChip,
                {
                  backgroundColor: theme.colors.accent,
                  borderRadius: theme.radii.sm,
                  opacity: !editedText.trim() ? 0.5 : 1,
                },
              ]}
            >
              <FilePlus2 size={14} color={theme.colors.onAccent} strokeWidth={1.75} />
              <AppText variant="caption" tone="onAccent">
                Save to Notes
              </AppText>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Save voice note to Knowledge Vault"
              disabled={!editedText.trim() || savingVault}
              onPress={() => void handleSaveToVault()}
              style={[
                styles.actionChip,
                {
                  backgroundColor: theme.colors.accentSubtle,
                  borderRadius: theme.radii.sm,
                  opacity: !editedText.trim() || savingVault ? 0.5 : 1,
                },
              ]}
            >
              <BookmarkPlus size={14} color={theme.colors.accent} strokeWidth={1.75} />
              <AppText variant="caption" tone="accent">
                {savingVault ? 'Saving…' : 'Save to Vault'}
              </AppText>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Share voice note with room"
              disabled={!editedText.trim()}
              onPress={() => {
                setSavedNotice(null);
                void persistTranscriptSnapshot();
                setShareRoomOpen(true);
              }}
              style={[
                styles.actionChip,
                {
                  backgroundColor: theme.colors.surfaceSubtle,
                  borderWidth: 1,
                  borderColor: theme.colors.borderStrong,
                  borderRadius: theme.radii.sm,
                  opacity: !editedText.trim() ? 0.5 : 1,
                },
              ]}
            >
              <Share2 size={14} color={theme.colors.textPrimary} strokeWidth={1.75} />
              <AppText variant="caption">Share with Room</AppText>
            </Pressable>

            {onAskAi ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Explicitly ask AI about this transcript"
                disabled={!editedText.trim()}
                onPress={() => void handleExplicitAskAi()}
                style={[
                  styles.actionChip,
                  {
                    backgroundColor: theme.colors.surfaceSubtle,
                    borderWidth: 1,
                    borderColor: theme.colors.accent,
                    borderRadius: theme.radii.sm,
                    opacity: !editedText.trim() ? 0.5 : 1,
                  },
                ]}
              >
                <Send size={14} color={theme.colors.accent} strokeWidth={1.75} />
                <AppText variant="caption" tone="accent">
                  Ask AI
                </AppText>
              </Pressable>
            ) : null}
          </View>

          {savedNotice ? (
            <AppText variant="caption" tone="accent">
              {savedNotice}
            </AppText>
          ) : null}

          {punctuatedText ? (
            <View style={[styles.ruleBlock, { borderStartColor: theme.colors.borderStrong }]}>
              <AppText variant="caption" tone="secondary">
                PUNCTUATED DRAFT
              </AppText>
              <AppText
                variant="bodySmall"
                language={isRtlDisplay ? (spokenLanguage === 'ar' ? 'ar' : 'ur') : undefined}
                urduScript={spokenLanguage === 'ur' ? urduScriptPref : undefined}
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
                EXPLICIT TRANSLATION ({translationLabel})
              </AppText>
              <AppText
                variant="bodySmall"
                language={
                  translation.direction === 'en_to_ur' || translation.direction === 'to_ur'
                    ? 'ur'
                    : translation.direction === 'to_ar'
                      ? 'ar'
                      : 'en'
                }
                urduScript={
                  translation.direction === 'en_to_ur' || translation.direction === 'to_ur'
                    ? urduScriptPref
                    : undefined
                }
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
        Privacy: foreground microphone only — audio is temporary for transcription and deleted
        immediately after or on cancel. Transcripts stay on your device unless you choose Share.
      </AppText>

      {notePickerOpen && transcriptResult ? (
        <SaveToNoteModal
          visible
          currentBookId={bookId}
          currentBookTitle={bookTitle ?? 'اقرأ Voice Note'}
          locatorType={locatorType}
          locatorValue={locatorValue}
          chapterLabel={chapterLabel}
          defaultNewTitle={
            bookTitle && chapterLabel
              ? `${bookTitle} · ${chapterLabel} (Voice Note)`
              : bookTitle
                ? `${bookTitle} · Voice Note`
                : 'Voice Note'
          }
          formattedAddition={buildFormattedVoiceBody()}
          onClose={() => setNotePickerOpen(false)}
          onSaved={(msg, updatedCurrentBook) => {
            setSavedNotice(msg);
            if (updatedCurrentBook) {
              onNotesChanged?.();
            }
          }}
        />
      ) : null}

      {shareRoomOpen && transcriptResult ? (
        <ShareToRoomModal
          visible
          itemType="note"
          title={
            bookTitle && chapterLabel
              ? `${bookTitle} · ${chapterLabel} (Voice Note)`
              : 'Voice Note'
          }
          body={buildFormattedVoiceBody()}
          bookTitle={bookTitle}
          chapterLabel={chapterLabel}
          locatorType={locatorType}
          locatorValue={locatorValue}
          language={
            spokenLanguage === 'ur'
              ? 'ur'
              : spokenLanguage === 'ar'
                ? 'ar'
                : spokenLanguage === 'en'
                  ? 'en'
                  : 'mixed'
          }
          provenanceLabel="VOICE NOTE"
          onClose={() => setShareRoomOpen(false)}
          onShared={(msg) => setSavedNotice(msg)}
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
