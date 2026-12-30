import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { BookPlus, FileUp, X } from 'lucide-react-native';

import { AppButton } from './AppButton';
import { AppText } from './AppText';
import { Surface } from './Surface';
import { createBook } from '@/data/sqlite/repositories';
import type { BookLanguage, BookWithProgress, ShelfCategory } from '@/domain/models';
import {
  BookImportError,
  formatFileSize,
  pickAndImportBookFile,
  type PickedBookFile,
} from '@/services/bookStorage';
import { useTheme } from '@/theme/ThemeProvider';

const SHELF_OPTIONS: readonly { key: ShelfCategory; label: string }[] = [
  { key: 'seerah', label: 'Seerah' },
  { key: 'hadith', label: 'Hadith' },
  { key: 'prophets', label: 'Prophets' },
  { key: 'aqeedah', label: 'Aqeedah' },
  { key: 'fiqh', label: 'Fiqh' },
  { key: 'history', label: 'History' },
  { key: 'akhlaq', label: 'Akhlaq' },
  { key: 'custom', label: 'Custom' },
];

const LANGUAGE_OPTIONS: readonly { key: BookLanguage; label: string }[] = [
  { key: 'en', label: 'English' },
  { key: 'ur', label: 'Urdu' },
  { key: 'ar', label: 'Arabic' },
  { key: 'mixed', label: 'Mixed' },
];

export interface AddBookModalProps {
  visible: boolean;
  onClose: () => void;
  onBookCreated: (book: BookWithProgress) => void;
}

type ModalMode = 'choose' | 'confirm_file' | 'physical';

export function AddBookModal({
  visible,
  onClose,
  onBookCreated,
}: AddBookModalProps): React.JSX.Element {
  const { theme } = useTheme();
  const [mode, setMode] = useState<ModalMode>('choose');
  const [pickedFile, setPickedFile] = useState<PickedBookFile | null>(null);
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [edition, setEdition] = useState('');
  const [totalPagesText, setTotalPagesText] = useState('');
  const [language, setLanguage] = useState<BookLanguage>('en');
  const [shelf, setShelf] = useState<ShelfCategory>('seerah');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = (): void => {
    setMode('choose');
    setPickedFile(null);
    setTitle('');
    setAuthor('');
    setEdition('');
    setTotalPagesText('');
    setLanguage('en');
    setShelf('seerah');
    setBusy(false);
    setError(null);
  };

  const handleClose = (): void => {
    if (busy) {
      return;
    }
    reset();
    onClose();
  };

  const handlePickFile = async (): Promise<void> => {
    setError(null);
    setBusy(true);
    try {
      const picked = await pickAndImportBookFile();
      if (picked) {
        setPickedFile(picked);
        setTitle(picked.inferredTitle);
        setMode('confirm_file');
      }
    } catch (err: unknown) {
      if (err instanceof BookImportError) {
        setError(`[${err.stage.toUpperCase()}] ${err.message}`);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to import selected file.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async (): Promise<void> => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError('Please enter a book title.');
      return;
    }
    const parsedPages =
      totalPagesText.trim().length > 0 ? Number.parseInt(totalPagesText.trim(), 10) : null;
    if (parsedPages !== null && (!Number.isFinite(parsedPages) || parsedPages <= 0)) {
      setError('Total pages must be a positive number.');
      return;
    }

    setError(null);
    setBusy(true);
    try {
      const created = await createBook({
        title: trimmedTitle,
        author: author.trim(),
        edition: edition.trim() || null,
        totalPages: parsedPages,
        language,
        shelf,
        format: mode === 'physical' ? 'physical' : (pickedFile?.format ?? 'pdf'),
        sourceType: mode === 'physical' ? 'physical_entry' : 'user_import',
        localUri: mode === 'physical' ? null : (pickedFile?.localUri ?? null),
        fileName: mode === 'physical' ? null : (pickedFile?.fileName ?? null),
        mimeType: mode === 'physical' ? null : (pickedFile?.mimeType ?? null),
        sizeBytes: mode === 'physical' ? null : (pickedFile?.sizeBytes ?? null),
        checksum: mode === 'physical' ? null : (pickedFile?.checksum ?? null),
      });
      reset();
      onBookCreated(created);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save book locally.');
    } finally {
      setBusy(false);
    }
  };

  const inputStyle = {
    minHeight: theme.layout.minTouchTarget,
    borderWidth: 1,
    borderColor: theme.colors.borderStrong,
    borderRadius: theme.radii.md,
    paddingHorizontal: theme.spacing.md,
    color: theme.colors.textPrimary,
    backgroundColor: theme.colors.surfaceElevated,
    fontSize: 15,
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={handleClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.backdrop}
      >
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
              borderRadius: theme.radii.lg,
              padding: theme.spacing.xl,
            },
          ]}
        >
          <View style={styles.headerRow}>
            <AppText variant="title" accessibilityRole="header">
              {mode === 'choose'
                ? 'Add to Library'
                : mode === 'physical'
                  ? 'Add Physical Book'
                  : 'Confirm Book Details'}
            </AppText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close add book modal"
              onPress={handleClose}
              style={[styles.closeButton, { minWidth: 48, minHeight: 48 }]}
            >
              <X size={20} color={theme.colors.textSecondary} strokeWidth={1.75} />
            </Pressable>
          </View>

          {error ? (
            <View
              style={{
                borderStartWidth: 3,
                borderStartColor: theme.colors.danger,
                paddingStart: theme.spacing.md,
                paddingVertical: theme.spacing.xs,
                marginBottom: theme.spacing.md,
              }}
            >
              <AppText variant="bodySmall" tone="danger">
                {error}
              </AppText>
            </View>
          ) : null}

          {mode === 'choose' ? (
            <View style={{ gap: theme.spacing.md }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Import PDF or EPUB from device"
                disabled={busy}
                onPress={() => void handlePickFile()}
                style={({ pressed }) => [
                  styles.optionRow,
                  {
                    borderColor: theme.colors.border,
                    borderRadius: theme.radii.md,
                    backgroundColor: theme.colors.background,
                    padding: theme.spacing.lg,
                    opacity: pressed || busy ? 0.78 : 1,
                  },
                ]}
              >
                <FileUp size={22} color={theme.colors.accent} strokeWidth={1.75} />
                <View style={{ flex: 1, gap: 2 }}>
                  <AppText variant="heading">Import PDF or EPUB</AppText>
                  <AppText variant="bodySmall" tone="secondary">
                    Stored locally on this device — never uploaded automatically.
                  </AppText>
                </View>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Add physical book metadata"
                disabled={busy}
                onPress={() => {
                  setError(null);
                  setMode('physical');
                }}
                style={({ pressed }) => [
                  styles.optionRow,
                  {
                    borderColor: theme.colors.border,
                    borderRadius: theme.radii.md,
                    backgroundColor: theme.colors.background,
                    padding: theme.spacing.lg,
                    opacity: pressed || busy ? 0.78 : 1,
                  },
                ]}
              >
                <BookPlus size={22} color={theme.colors.highlight} strokeWidth={1.75} />
                <View style={{ flex: 1, gap: 2 }}>
                  <AppText variant="heading">Add Physical Book</AppText>
                  <AppText variant="bodySmall" tone="secondary">
                    Track edition, page progress, bookmarks, and private notes.
                  </AppText>
                </View>
              </Pressable>
            </View>
          ) : (
            <ScrollView style={{ maxHeight: 440 }} contentContainerStyle={{ gap: theme.spacing.md }}>
              {pickedFile && mode === 'confirm_file' ? (
                <Surface variant="subtle" padding="md">
                  <AppText variant="caption" tone="secondary">
                    {pickedFile.format.toUpperCase()} · {pickedFile.fileName} ·{' '}
                    {formatFileSize(pickedFile.sizeBytes)}
                  </AppText>
                </Surface>
              ) : null}

              <View style={{ gap: 6 }}>
                <AppText variant="label" tone="secondary">
                  Title
                </AppText>
                <TextInput
                  value={title}
                  onChangeText={setTitle}
                  placeholder="Enter book title"
                  placeholderTextColor={theme.colors.textMuted}
                  style={inputStyle}
                  accessibilityLabel="Book title"
                />
              </View>

              <View style={{ gap: 6 }}>
                <AppText variant="label" tone="secondary">
                  Author
                </AppText>
                <TextInput
                  value={author}
                  onChangeText={setAuthor}
                  placeholder="Author name (optional)"
                  placeholderTextColor={theme.colors.textMuted}
                  style={inputStyle}
                  accessibilityLabel="Book author"
                />
              </View>

              <View style={{ flexDirection: 'row', gap: theme.spacing.md }}>
                <View style={{ flex: 1, gap: 6 }}>
                  <AppText variant="label" tone="secondary">
                    Edition
                  </AppText>
                  <TextInput
                    value={edition}
                    onChangeText={setEdition}
                    placeholder="Optional"
                    placeholderTextColor={theme.colors.textMuted}
                    style={inputStyle}
                    accessibilityLabel="Book edition"
                  />
                </View>
                <View style={{ flex: 1, gap: 6 }}>
                  <AppText variant="label" tone="secondary">
                    Total Pages
                  </AppText>
                  <TextInput
                    value={totalPagesText}
                    onChangeText={setTotalPagesText}
                    placeholder="Optional"
                    placeholderTextColor={theme.colors.textMuted}
                    keyboardType="number-pad"
                    style={inputStyle}
                    accessibilityLabel="Total pages"
                  />
                </View>
              </View>

              <View style={{ gap: 6 }}>
                <AppText variant="label" tone="secondary">
                  Language
                </AppText>
                <View style={styles.chipWrap}>
                  {LANGUAGE_OPTIONS.map((opt) => {
                    const selected = language === opt.key;
                    return (
                      <Pressable
                        key={opt.key}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        onPress={() => setLanguage(opt.key)}
                        style={{
                          minHeight: 40,
                          paddingHorizontal: theme.spacing.md,
                          borderRadius: theme.radii.pill,
                          justifyContent: 'center',
                          borderWidth: 1,
                          borderColor: selected ? theme.colors.accent : theme.colors.border,
                          backgroundColor: selected ? theme.colors.accentSubtle : 'transparent',
                        }}
                      >
                        <AppText variant="caption" tone={selected ? 'accent' : 'secondary'}>
                          {opt.label}
                        </AppText>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <View style={{ gap: 6 }}>
                <AppText variant="label" tone="secondary">
                  Shelf
                </AppText>
                <View style={styles.chipWrap}>
                  {SHELF_OPTIONS.map((opt) => {
                    const selected = shelf === opt.key;
                    return (
                      <Pressable
                        key={opt.key}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        onPress={() => setShelf(opt.key)}
                        style={{
                          minHeight: 40,
                          paddingHorizontal: theme.spacing.md,
                          borderRadius: theme.radii.pill,
                          justifyContent: 'center',
                          borderWidth: 1,
                          borderColor: selected ? theme.colors.accent : theme.colors.border,
                          backgroundColor: selected ? theme.colors.accentSubtle : 'transparent',
                        }}
                      >
                        <AppText variant="caption" tone={selected ? 'accent' : 'secondary'}>
                          {opt.label}
                        </AppText>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <View style={{ flexDirection: 'row', gap: theme.spacing.md, paddingTop: theme.spacing.sm }}>
                <AppButton
                  label="Back"
                  variant="secondary"
                  disabled={busy}
                  onPress={() => {
                    setError(null);
                    setMode('choose');
                  }}
                  style={{ flex: 1 }}
                />
                <AppButton
                  label="Save Book"
                  loading={busy}
                  onPress={() => void handleSave()}
                  style={{ flex: 1 }}
                />
              </View>
            </ScrollView>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(18, 22, 20, 0.56)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  sheet: {
    width: '100%',
    maxWidth: 520,
    borderWidth: 1,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  closeButton: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderWidth: 1,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
});
