import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertTriangle,
  BookmarkPlus,
  Camera,
  FilePlus2,
  ImageIcon,
  RotateCcw,
  Share2,
  Sparkles,
  X,
} from 'lucide-react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { Surface } from '@/components/Surface';
import type { BookLanguage, LocatorType } from '@/domain/models';
import { AiProviderError } from '@/features/ai/types';
import { saveKnowledgeItem } from '@/data/sqlite/knowledgeRepositories';
import { ShareToRoomModal } from '@/features/rooms/ShareToRoomModal';
import { useTheme } from '@/theme/ThemeProvider';
import {
  deleteTempOcrFile,
  extractTextFromImageBase64,
  type OcrLanguageHint,
} from './ocrService';

export interface OcrCaptureModalProps {
  visible: boolean;
  bookId: string;
  bookTitle: string;
  bookEdition?: string | null;
  chapterLabel?: string | null;
  locatorType: LocatorType;
  locatorValue: string;
  /** Optional pre-captured image (used for physical book photo flows) */
  initialBase64?: string | null;
  initialMimeType?: string | null;
  initialSourceLabel?: string | null;
  /**
   * Deferred PDF page capture callback: called ONLY AFTER the user checks the
   * explicit consent checkbox and taps Extract Text (OCR). Never captures early.
   */
  onCaptureCurrentPage?: () => Promise<{
    base64: string;
    mimeType?: string;
    sourceLabel?: string;
  } | null>;
  onClose: () => void;
  onExplainText: (text: string) => void;
  onSaveToNotes: (title: string, body: string) => Promise<void>;
  onNotice: (message: string) => void;
}

const LANG_HINTS: readonly { key: OcrLanguageHint; label: string }[] = [
  { key: 'auto', label: 'Auto' },
  { key: 'en', label: 'English' },
  { key: 'ur', label: 'اُردو' },
  { key: 'ar', label: 'عربي' },
  { key: 'mixed', label: 'Mixed' },
];

export function OcrCaptureModal({
  visible,
  bookId,
  bookTitle,
  bookEdition,
  chapterLabel,
  locatorType,
  locatorValue,
  initialBase64 = null,
  initialMimeType = 'image/jpeg',
  initialSourceLabel = null,
  onCaptureCurrentPage,
  onClose,
  onExplainText,
  onSaveToNotes,
  onNotice,
}: OcrCaptureModalProps): React.JSX.Element {
  const { theme, layout } = useTheme();
  const insets = useSafeAreaInsets();
  const isTablet = layout.sizeClass === 'expanded';

  const [languageHint, setLanguageHint] = useState<OcrLanguageHint>('auto');
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [tempUri, setTempUri] = useState<string | null>(null);
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [imageMime, setImageMime] = useState<string>('image/jpeg');

  const [processing, setProcessing] = useState(false);
  const [ocrText, setOcrText] = useState('');
  const [ocrMeta, setOcrMeta] = useState<{
    detectedScript: string;
    model: string;
    latencyMs: number;
    warnings: string[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savingNote, setSavingNote] = useState(false);
  const [savingVault, setSavingVault] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const tempUriRef = useRef<string | null>(null);

  useEffect(() => {
    tempUriRef.current = tempUri;
  }, [tempUri]);

  // Seed scanned PDF capture when provided & always cleanup temp files on close/unmount
  useEffect(() => {
    if (!visible) return;
    let active = true;
    (async () => {
      if (!active) return;
      setError(null);
      setOcrText('');
      setOcrMeta(null);
      setProcessing(false);
      // Always require fresh explicit consent on each OCR open
      setConsentAccepted(false);
      if (initialBase64) {
        setImageBase64(initialBase64);
        setImageMime(initialMimeType || 'image/jpeg');
        setTempUri(null);
      } else {
        setImageBase64(null);
        setTempUri(null);
      }
    })();
    return () => {
      active = false;
      abortRef.current?.abort();
      void deleteTempOcrFile(tempUriRef.current);
    };
  }, [visible, initialBase64, initialMimeType]);

  const cleanupAndResetImage = async (): Promise<void> => {
    abortRef.current?.abort();
    setProcessing(false);
    setError(null);
    setOcrText('');
    setOcrMeta(null);
    const oldUri = tempUriRef.current;
    setTempUri(null);
    setImageBase64(null);
    await deleteTempOcrFile(oldUri);
  };

  const handleClose = async (): Promise<void> => {
    await cleanupAndResetImage();
    onClose();
  };

  const handleCaptureCamera = async (): Promise<void> => {
    setError(null);
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(
        'Camera Permission Needed',
        'Allow camera access only when you want to scan a printed book page. You can also select an existing photo instead.'
      );
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      quality: 0.8,
      base64: true,
    });
    if (result.canceled || !result.assets?.[0]) {
      return;
    }
    const asset = result.assets[0];
    await deleteTempOcrFile(tempUriRef.current);
    setTempUri(asset.uri);
    setImageBase64(asset.base64 ?? null);
    setImageMime(asset.mimeType ?? 'image/jpeg');
    setOcrText('');
    setOcrMeta(null);
  };

  const handlePickGallery = async (): Promise<void> => {
    setError(null);
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(
        'Photo Access Needed',
        'Allow photo access to choose a page image for OCR extraction.'
      );
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      quality: 0.8,
      base64: true,
    });
    if (result.canceled || !result.assets?.[0]) {
      return;
    }
    const asset = result.assets[0];
    await deleteTempOcrFile(tempUriRef.current);
    setTempUri(asset.uri);
    setImageBase64(asset.base64 ?? null);
    setImageMime(asset.mimeType ?? 'image/jpeg');
    setOcrText('');
    setOcrMeta(null);
  };

  const handleRunOcr = async (): Promise<void> => {
    if (!consentAccepted) {
      setError('Confirm the privacy notice before capturing or sending this page image for OCR.');
      return;
    }
    if (!imageBase64 && !onCaptureCurrentPage) {
      setError('Capture or select a page image first.');
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setProcessing(true);
    setError(null);
    let capturedBase64 = imageBase64;
    let capturedMime = imageMime;
    try {
      // Deferred capture: never reads/captures the rendered PDF page before consent
      if (!capturedBase64 && onCaptureCurrentPage) {
        const captured = await onCaptureCurrentPage();
        if (controller.signal.aborted) return;
        if (!captured || !captured.base64) {
          throw new Error('Could not capture the current PDF page. Wait for it to finish rendering and retry.');
        }
        capturedBase64 = captured.base64;
        capturedMime = captured.mimeType || 'image/jpeg';
        setImageBase64(capturedBase64);
        setImageMime(capturedMime);
      }
      if (!capturedBase64) {
        throw new Error('Image data is empty. Please try again.');
      }

      const res = await extractTextFromImageBase64({
        base64: capturedBase64,
        mimeType: capturedMime,
        languageHint,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setOcrText(res.extractedText);
      setOcrMeta({
        detectedScript: res.detectedScript,
        model: res.model,
        latencyMs: res.latencyMs,
        warnings: res.warnings,
      });
      // Immediately release temporary photo & page image bytes once text is extracted
      const oldUri = tempUriRef.current;
      setTempUri(null);
      setImageBase64(null);
      await deleteTempOcrFile(oldUri);
    } catch (err: unknown) {
      if (controller.signal.aborted) return;
      if (err instanceof AiProviderError && err.kind === 'cancelled') return;
      // Clean up temporary captured page image on failure too
      if (onCaptureCurrentPage && !initialBase64) {
        setImageBase64(null);
      }
      setError(
        err instanceof Error
          ? err.message
          : 'OCR failed. Retake in brighter lighting or type the passage manually.'
      );
    } finally {
      if (controller.signal.aborted && onCaptureCurrentPage) {
        setImageBase64(null);
      }
      if (!controller.signal.aborted) {
        setProcessing(false);
      }
    }
  };

  const provenanceHeader = [
    bookTitle,
    bookEdition,
    chapterLabel,
    locatorType === 'pdf_page' || locatorType === 'physical_page'
      ? `p. ${locatorValue}`
      : locatorValue,
  ]
    .filter(Boolean)
    .join(' · ');

  const isRtlScript =
    languageHint === 'ur' ||
    languageHint === 'ar' ||
    ocrMeta?.detectedScript === 'ur' ||
    ocrMeta?.detectedScript === 'ar';

  const previewUri =
    tempUri ?? (imageBase64 ? `data:${imageMime};base64,${imageBase64}` : null);

  const mappedVaultLanguage: BookLanguage =
    ocrMeta?.detectedScript === 'ur'
      ? 'ur'
      : ocrMeta?.detectedScript === 'ar'
        ? 'ar'
        : ocrMeta?.detectedScript === 'mixed'
          ? 'mixed'
          : 'en';

  const capturePane = (
    <View style={{ gap: theme.spacing.md, flex: isTablet ? 1 : undefined }}>
      <View style={[styles.ruleBlock, { borderStartColor: theme.colors.warning }]}>
        <AppText variant="caption" tone="warning">
          PRIVACY & COPYRIGHT NOTICE
        </AppText>
        <AppText variant="caption" tone="secondary">
          Only the single page image you approve is sent directly to your configured AI vision
          provider (Gemini primary, or optional NVIDIA GLM-5.3-Flash backup via your BYOK key).
          Raw images are never stored in اقرأ or Supabase and temporary copies are deleted after
          extraction, cancellation, or failure.
        </AppText>
      </View>

      <View style={styles.wrapRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Take photo with camera"
          onPress={() => void handleCaptureCamera()}
          style={[
            styles.actionChip,
            {
              backgroundColor: theme.colors.accent,
              borderRadius: theme.radii.md,
            },
          ]}
        >
          <Camera size={16} color={theme.colors.onAccent} strokeWidth={1.75} />
          <AppText variant="caption" tone="onAccent">
            Camera
          </AppText>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Choose image from gallery"
          onPress={() => void handlePickGallery()}
          style={[
            styles.actionChip,
            {
              backgroundColor: theme.colors.surfaceSubtle,
              borderWidth: 1,
              borderColor: theme.colors.borderStrong,
              borderRadius: theme.radii.md,
            },
          ]}
        >
          <ImageIcon size={16} color={theme.colors.textPrimary} strokeWidth={1.75} />
          <AppText variant="caption">Gallery</AppText>
        </Pressable>

        {previewUri ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retake or clear image"
            onPress={() => void cleanupAndResetImage()}
            style={[
              styles.actionChip,
              {
                backgroundColor: theme.colors.surfaceSubtle,
                borderRadius: theme.radii.md,
              },
            ]}
          >
            <RotateCcw size={15} color={theme.colors.textSecondary} strokeWidth={1.75} />
            <AppText variant="caption" tone="secondary">
              Clear
            </AppText>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.wrapRow}>
        {LANG_HINTS.map((hint) => (
          <AppButton
            key={hint.key}
            label={hint.label}
            variant={languageHint === hint.key ? 'primary' : 'secondary'}
            onPress={() => setLanguageHint(hint.key)}
          />
        ))}
      </View>

      {previewUri ? (
        <Surface variant="bordered" padding="sm">
          <View style={{ gap: 6 }}>
            {initialSourceLabel ? (
              <AppText variant="caption" tone="muted">
                {initialSourceLabel}
              </AppText>
            ) : null}
            <Image
              source={{ uri: previewUri }}
              resizeMode="contain"
              style={[
                styles.previewImage,
                { backgroundColor: theme.colors.surfaceSubtle, borderRadius: theme.radii.sm },
              ]}
            />
          </View>
        </Surface>
      ) : (
        <Surface variant="subtle" padding="xl">
          <AppText variant="bodySmall" tone="muted" align="center">
            Capture a printed page or pick a photo to extract editable text.
          </AppText>
        </Surface>
      )}

      {imageBase64 || onCaptureCurrentPage ? (
        <View style={{ gap: theme.spacing.sm }}>
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: consentAccepted }}
            onPress={() => setConsentAccepted((v) => !v)}
            style={[
              styles.consentRow,
              {
                borderColor: consentAccepted ? theme.colors.accent : theme.colors.borderStrong,
                backgroundColor: consentAccepted
                  ? theme.colors.accentSubtle
                  : theme.colors.surfaceSubtle,
                borderRadius: theme.radii.sm,
              },
            ]}
          >
            <AppText variant="caption" tone={consentAccepted ? 'accent' : 'secondary'}>
              {consentAccepted ? '✓ ' : '○ '}I consent to capture this rendered page and send it to
              my selected AI provider (BYOK) for OCR text extraction only.
            </AppText>
          </Pressable>

          <View style={styles.wrapRow}>
            <Pressable
              accessibilityRole="button"
              disabled={processing || !consentAccepted}
              onPress={() => void handleRunOcr()}
              style={[
                styles.actionChip,
                {
                  flex: 1,
                  justifyContent: 'center',
                  backgroundColor: theme.colors.accent,
                  borderRadius: theme.radii.md,
                  opacity: processing || !consentAccepted ? 0.55 : 1,
                },
              ]}
            >
              {processing ? (
                <ActivityIndicator size="small" color={theme.colors.onAccent} />
              ) : (
                <Sparkles size={16} color={theme.colors.onAccent} strokeWidth={1.75} />
              )}
              <AppText variant="label" tone="onAccent">
                {processing ? 'Extracting text…' : ocrText ? 'Re-run OCR' : 'Extract Text (OCR)'}
              </AppText>
            </Pressable>

            {processing ? (
              <AppButton
                label="Cancel"
                variant="secondary"
                onPress={() => {
                  abortRef.current?.abort();
                  setProcessing(false);
                }}
              />
            ) : null}
          </View>
        </View>
      ) : null}

      {error ? (
        <View style={[styles.ruleBlock, { borderStartColor: theme.colors.danger }]}>
          <AppText variant="caption" tone="danger">
            {error}
          </AppText>
        </View>
      ) : null}
    </View>
  );

  const editorPane = (
    <View style={{ gap: theme.spacing.md, flex: isTablet ? 1 : undefined }}>
      <View style={[styles.ruleBlock, { borderStartColor: theme.colors.warning }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <AlertTriangle size={14} color={theme.colors.warning} strokeWidth={1.75} />
          <AppText variant="caption" tone="warning">
            OCR MAY BE INACCURATE — REVIEW & EDIT
          </AppText>
        </View>
        <AppText variant="caption" tone="muted">
          Verify Arabic diacritics, Urdu Nastaliq ligatures, and references before explaining or
          saving. Source: {provenanceHeader}
        </AppText>
      </View>

      {ocrMeta ? (
        <AppText variant="caption" tone="muted">
          Script: {ocrMeta.detectedScript.toUpperCase()} · {ocrMeta.model} ·{' '}
          {(ocrMeta.latencyMs / 1000).toFixed(1)}s
          {ocrMeta.warnings.length > 0 ? ` · ${ocrMeta.warnings.join(' ')}` : ''}
        </AppText>
      ) : null}

      <TextInput
        value={ocrText}
        onChangeText={setOcrText}
        placeholder="Extracted text will appear here — or type/paste manually…"
        placeholderTextColor={theme.colors.textMuted}
        multiline
        style={[
          styles.editor,
          {
            borderColor: theme.colors.borderStrong,
            backgroundColor: theme.colors.surfaceElevated,
            color: theme.colors.textPrimary,
            borderRadius: theme.radii.md,
            textAlign: isRtlScript ? 'right' : 'left',
            writingDirection: isRtlScript ? 'rtl' : 'ltr',
          },
        ]}
      />

      <View style={styles.wrapRow}>
        <Pressable
          accessibilityRole="button"
          disabled={!ocrText.trim()}
          onPress={() => {
            const text = ocrText.trim();
            if (!text) return;
            void cleanupAndResetImage();
            onClose();
            onExplainText(text);
          }}
          style={[
            styles.actionChip,
            {
              backgroundColor: theme.colors.accent,
              borderRadius: theme.radii.md,
              opacity: ocrText.trim() ? 1 : 0.45,
            },
          ]}
        >
          <Sparkles size={15} color={theme.colors.onAccent} strokeWidth={1.75} />
          <AppText variant="caption" tone="onAccent">
            Explain
          </AppText>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          disabled={!ocrText.trim() || savingNote}
          onPress={async () => {
            if (!ocrText.trim()) return;
            setSavingNote(true);
            try {
              await onSaveToNotes(
                `${bookTitle} · ${locatorType === 'physical_page' ? `p. ${locatorValue}` : chapterLabel || locatorValue}`,
                `[OCR — review against source]\n\n${ocrText.trim()}`
              );
              onNotice('OCR text saved privately to notes.');
            } catch {
              setError('Could not save note.');
            } finally {
              setSavingNote(false);
            }
          }}
          style={[
            styles.actionChip,
            {
              backgroundColor: theme.colors.surfaceSubtle,
              borderWidth: 1,
              borderColor: theme.colors.borderStrong,
              borderRadius: theme.radii.md,
              opacity: ocrText.trim() ? 1 : 0.45,
            },
          ]}
        >
          <FilePlus2 size={15} color={theme.colors.textPrimary} strokeWidth={1.75} />
          <AppText variant="caption">{savingNote ? 'Saving…' : 'Save to Notes'}</AppText>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          disabled={!ocrText.trim() || savingVault}
          onPress={async () => {
            if (!ocrText.trim()) return;
            setSavingVault(true);
            try {
              await saveKnowledgeItem({
                sourceType: 'note',
                bookId,
                bookTitle,
                chapterLabel: chapterLabel ?? null,
                locatorType,
                locatorValue,
                title: `OCR Excerpt · ${bookTitle}`,
                body: ocrText.trim(),
                topicTags: ['ocr-excerpt'],
                language: mappedVaultLanguage,
                provenanceLabel: 'OCR EXTRACT · REVIEWED BY USER',
              });
              onNotice('Saved privately to Knowledge Vault.');
            } catch {
              setError('Could not save to Knowledge Vault.');
            } finally {
              setSavingVault(false);
            }
          }}
          style={[
            styles.actionChip,
            {
              backgroundColor: theme.colors.surfaceSubtle,
              borderWidth: 1,
              borderColor: theme.colors.borderStrong,
              borderRadius: theme.radii.md,
              opacity: ocrText.trim() ? 1 : 0.45,
            },
          ]}
        >
          <BookmarkPlus size={15} color={theme.colors.textPrimary} strokeWidth={1.75} />
          <AppText variant="caption">{savingVault ? 'Saving…' : 'Save to Vault'}</AppText>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          disabled={!ocrText.trim()}
          onPress={() => setShareOpen(true)}
          style={[
            styles.actionChip,
            {
              backgroundColor: theme.colors.surfaceSubtle,
              borderWidth: 1,
              borderColor: theme.colors.borderStrong,
              borderRadius: theme.radii.md,
              opacity: ocrText.trim() ? 1 : 0.45,
            },
          ]}
        >
          <Share2 size={15} color={theme.colors.accent} strokeWidth={1.75} />
          <AppText variant="caption" tone="accent">
            Share with Room
          </AppText>
        </Pressable>
      </View>
    </View>
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={() => void handleClose()}>
      <View style={styles.backdrop}>
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: theme.colors.surface,
              borderTopColor: theme.colors.border,
              paddingBottom: Math.max(insets.bottom, theme.spacing.lg),
            },
          ]}
        >
          <View style={[styles.header, { borderBottomColor: theme.colors.border }]}>
            <View style={{ flex: 1 }}>
              <AppText variant="heading">Scan Passage (OCR)</AppText>
              <AppText variant="caption" tone="muted" numberOfLines={1}>
                {provenanceHeader}
              </AppText>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close OCR modal"
              onPress={() => void handleClose()}
              style={styles.iconBtn}
            >
              <X size={20} color={theme.colors.textPrimary} strokeWidth={1.75} />
            </Pressable>
          </View>

          <ScrollView
            contentContainerStyle={{ padding: theme.spacing.lg, gap: theme.spacing.lg }}
            keyboardShouldPersistTaps="handled"
          >
            {isTablet ? (
              <View style={{ flexDirection: 'row', gap: theme.spacing.xl, alignItems: 'flex-start' }}>
                {capturePane}
                {editorPane}
              </View>
            ) : (
              <>
                {capturePane}
                {editorPane}
              </>
            )}
          </ScrollView>
        </View>
      </View>

      {shareOpen ? (
        <ShareToRoomModal
          visible
          itemType="note"
          title={`OCR Excerpt · ${bookTitle}`}
          body={ocrText.trim()}
          bookTitle={bookTitle}
          chapterLabel={chapterLabel ?? null}
          locatorType={locatorType}
          locatorValue={locatorValue}
          language={mappedVaultLanguage}
          provenanceLabel="OCR EXTRACT · USER REVIEWED"
          aiWarnings="Extracted via OCR — verify wording and references against the printed page."
          onClose={() => setShareOpen(false)}
          onShared={(msg) => onNotice(msg)}
        />
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(18, 22, 20, 0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    maxHeight: '92%',
    borderTopWidth: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
  },
  iconBtn: {
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
  },
  actionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 14,
  },
  ruleBlock: {
    borderStartWidth: 3,
    paddingStart: 12,
    gap: 3,
  },
  previewImage: {
    width: '100%',
    height: 220,
  },
  consentRow: {
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 44,
    justifyContent: 'center',
  },
  editor: {
    minHeight: 170,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15.5,
    lineHeight: 24,
    textAlignVertical: 'top',
  },
});
