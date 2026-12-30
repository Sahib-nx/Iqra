import React, { useEffect, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { FilePlus2, FileText, X } from 'lucide-react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import {
  addNote,
  appendToNote,
  listNotesPrioritizingBook,
} from '@/data/sqlite/repositories';
import type { LocatorType, NoteRecord } from '@/domain/models';
import { useTheme } from '@/theme/ThemeProvider';

export interface SaveToNoteModalProps {
  visible: boolean;
  currentBookId: string | null;
  currentBookTitle: string;
  locatorType: LocatorType | null;
  locatorValue: string | null;
  chapterLabel: string | null;
  defaultNewTitle: string;
  formattedAddition: string;
  onClose: () => void;
  onSaved: (message: string, updatedBookNotes: boolean) => void;
}

export function SaveToNoteModal({
  visible,
  currentBookId,
  currentBookTitle,
  locatorType,
  locatorValue,
  chapterLabel,
  defaultNewTitle,
  formattedAddition,
  onClose,
  onSaved,
}: SaveToNoteModalProps): React.JSX.Element {
  const { theme } = useTheme();
  const [notes, setNotes] = useState<NoteRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [newTitle, setNewTitle] = useState(defaultNewTitle);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    listNotesPrioritizingBook(currentBookId)
      .then((list) => {
        if (active) setNotes(list);
      })
      .catch(() => {
        if (active) setError('Could not load existing notes.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [visible, currentBookId]);

  const handleAppendToExisting = async (note: NoteRecord): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      await appendToNote({ noteId: note.id, addition: formattedAddition });
      const label = note.title ? `“${note.title}”` : 'your note';
      onSaved(`Appended to ${label}.`, note.bookId === currentBookId);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to append to note.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateNew = async (): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      const title = newTitle.trim() || `${currentBookTitle} · AI Note`;
      await addNote({
        bookId: currentBookId,
        title,
        body: formattedAddition,
        noteType: 'personal',
        locatorType,
        locatorValue,
        chapterLabel,
      });
      onSaved(`Saved to new note “${title}”.`, true);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to create note.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: theme.colors.surface,
              borderTopColor: theme.colors.border,
            },
          ]}
        >
          <View style={[styles.header, { borderBottomColor: theme.colors.border }]}>
            <View style={{ flex: 1 }}>
              <AppText variant="heading">Save to Notes</AppText>
              <AppText variant="caption" tone="muted" numberOfLines={1}>
                Appends cleanly without overwriting existing content
              </AppText>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close note picker"
              onPress={onClose}
              style={styles.iconBtn}
            >
              <X size={20} color={theme.colors.textPrimary} strokeWidth={1.75} />
            </Pressable>
          </View>

          <ScrollView
            contentContainerStyle={{ padding: theme.spacing.lg, gap: theme.spacing.lg }}
            keyboardShouldPersistTaps="handled"
          >
            {error ? (
              <View style={[styles.ruleBlock, { borderStartColor: theme.colors.danger }]}>
                <AppText variant="caption" tone="danger">
                  {error}
                </AppText>
              </View>
            ) : null}

            <View style={{ gap: theme.spacing.sm }}>
              <View style={styles.row}>
                <FilePlus2 size={16} color={theme.colors.accent} strokeWidth={1.75} />
                <AppText variant="label">Create a new note</AppText>
              </View>
              <TextInput
                value={newTitle}
                onChangeText={setNewTitle}
                placeholder="Note title (optional)"
                placeholderTextColor={theme.colors.textMuted}
                accessibilityLabel="New note title"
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
              <AppButton
                label="Create & Save Note"
                loading={saving}
                onPress={() => void handleCreateNew()}
              />
            </View>

            <View style={{ gap: theme.spacing.sm }}>
              <AppText variant="label">Or append to an existing note</AppText>
              {loading ? (
                <AppText variant="caption" tone="muted">
                  Loading notes…
                </AppText>
              ) : notes.length === 0 ? (
                <AppText variant="bodySmall" tone="muted">
                  No existing notes yet — create a new one above.
                </AppText>
              ) : (
                notes.map((note) => {
                  const isCurrentBook =
                    currentBookId !== null && note.bookId === currentBookId;
                  return (
                    <Pressable
                      key={note.id}
                      accessibilityRole="button"
                      disabled={saving}
                      onPress={() => void handleAppendToExisting(note)}
                      style={[
                        styles.noteRow,
                        {
                          backgroundColor: isCurrentBook
                            ? theme.colors.accentSubtle
                            : theme.colors.surfaceSubtle,
                          borderColor: isCurrentBook
                            ? theme.colors.accent
                            : theme.colors.border,
                          borderRadius: theme.radii.md,
                        },
                      ]}
                    >
                      <FileText
                        size={16}
                        color={isCurrentBook ? theme.colors.accent : theme.colors.textSecondary}
                        strokeWidth={1.75}
                      />
                      <View style={{ flex: 1, gap: 2 }}>
                        <View style={styles.rowBetween}>
                          <AppText variant="label" numberOfLines={1} style={{ flex: 1 }}>
                            {note.title || 'Untitled note'}
                          </AppText>
                          {isCurrentBook ? (
                            <AppText variant="caption" tone="accent">
                              This book
                            </AppText>
                          ) : null}
                        </View>
                        <AppText variant="caption" tone="muted" numberOfLines={2}>
                          {note.body.replace(/\s+/g, ' ').trim()}
                        </AppText>
                      </View>
                    </Pressable>
                  );
                })
              )}
            </View>
          </ScrollView>
        </View>
      </View>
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
    maxHeight: '80%',
    borderTopWidth: 1,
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
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  input: {
    minHeight: 48,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 15,
  },
  noteRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderWidth: 1,
    padding: 12,
    gap: 10,
  },
  ruleBlock: {
    borderStartWidth: 3,
    paddingStart: 12,
  },
});
