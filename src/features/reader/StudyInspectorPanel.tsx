import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Bookmark, Trash2, X } from 'lucide-react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import type { BookmarkRecord, HighlightRecord, NoteRecord } from '@/domain/models';
import { useTheme } from '@/theme/ThemeProvider';

export type InspectorTab = 'notes' | 'highlights' | 'bookmarks';

export interface StudyInspectorPanelProps {
  bookTitle: string;
  bookEdition?: string | null;
  bookmarks: readonly BookmarkRecord[];
  highlights: readonly HighlightRecord[];
  notes: readonly NoteRecord[];
  currentLocatorLabel: string;
  onAddNote: (title: string, body: string) => Promise<void>;
  onDeleteNote: (id: string) => Promise<void>;
  onDeleteBookmark: (id: string) => Promise<void>;
  onJumpToBookmark: (bookmark: BookmarkRecord) => void;
  onDeleteHighlight: (id: string) => Promise<void>;
  onClose?: () => void;
}

function formatSourceLocator(params: {
  bookTitle: string;
  bookEdition?: string | null;
  chapterLabel?: string | null;
  locatorValue?: string | null;
}): string {
  const parts: string[] = [];
  if (params.bookTitle) parts.push(params.bookTitle);
  if (params.bookEdition) parts.push(params.bookEdition);
  if (params.chapterLabel) parts.push(params.chapterLabel);
  if (params.locatorValue && params.locatorValue !== params.chapterLabel) {
    parts.push(params.locatorValue);
  }
  return parts.join(' · ');
}

export function StudyInspectorPanel({
  bookTitle,
  bookEdition,
  bookmarks,
  highlights,
  notes,
  currentLocatorLabel,
  onAddNote,
  onDeleteNote,
  onDeleteBookmark,
  onJumpToBookmark,
  onDeleteHighlight,
  onClose,
}: StudyInspectorPanelProps): React.JSX.Element {
  const { theme } = useTheme();
  const [tab, setTab] = useState<InspectorTab>('notes');
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSaveNote = async (): Promise<void> => {
    const trimmed = noteBody.trim();
    if (!trimmed) {
      setError('Write a note before saving.');
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await onAddNote(noteTitle.trim(), trimmed);
      setNoteTitle('');
      setNoteBody('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to save note.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: theme.colors.surface,
          borderStartColor: theme.colors.border,
        },
      ]}
    >
      <View
        style={[
          styles.header,
          { borderBottomColor: theme.colors.border, paddingHorizontal: theme.spacing.lg },
        ]}
      >
        <View style={{ flexDirection: 'row', gap: theme.spacing.sm, flex: 1 }}>
          {(['notes', 'highlights', 'bookmarks'] as const).map((key) => {
            const selected = tab === key;
            const label =
              key === 'notes'
                ? `Notes (${notes.length})`
                : key === 'highlights'
                  ? `Highlights (${highlights.length})`
                  : `Marks (${bookmarks.length})`;
            return (
              <Pressable
                key={key}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                onPress={() => setTab(key)}
                style={{
                  minHeight: 48,
                  justifyContent: 'center',
                  paddingHorizontal: theme.spacing.xs,
                  borderBottomWidth: selected ? 2 : 0,
                  borderBottomColor: theme.colors.accent,
                }}
              >
                <AppText variant="caption" tone={selected ? 'accent' : 'muted'}>
                  {label}
                </AppText>
              </Pressable>
            );
          })}
        </View>
        {onClose ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close study panel"
            onPress={onClose}
            style={{ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}
          >
            <X size={18} color={theme.colors.textSecondary} strokeWidth={1.75} />
          </Pressable>
        ) : null}
      </View>

      <ScrollView contentContainerStyle={{ padding: theme.spacing.lg, gap: theme.spacing.lg }}>
        {tab === 'notes' ? (
          <>
            <View style={{ gap: theme.spacing.sm }}>
              <AppText variant="caption" tone="muted">
                PRIVATE NOTE · {currentLocatorLabel}
              </AppText>
              <TextInput
                value={noteTitle}
                onChangeText={setNoteTitle}
                placeholder="Title (optional)"
                placeholderTextColor={theme.colors.textMuted}
                style={{
                  minHeight: 44,
                  borderWidth: 1,
                  borderColor: theme.colors.borderStrong,
                  borderRadius: theme.radii.md,
                  paddingHorizontal: theme.spacing.md,
                  color: theme.colors.textPrimary,
                  backgroundColor: theme.colors.background,
                }}
              />
              <TextInput
                value={noteBody}
                onChangeText={setNoteBody}
                placeholder="Write a personal note or reflection…"
                placeholderTextColor={theme.colors.textMuted}
                multiline
                textAlignVertical="top"
                style={{
                  minHeight: 88,
                  borderWidth: 1,
                  borderColor: theme.colors.borderStrong,
                  borderRadius: theme.radii.md,
                  padding: theme.spacing.md,
                  color: theme.colors.textPrimary,
                  backgroundColor: theme.colors.background,
                }}
              />
              {error ? (
                <AppText variant="caption" tone="danger">
                  {error}
                </AppText>
              ) : null}
              <AppButton label="Save Private Note" loading={saving} onPress={() => void handleSaveNote()} />
            </View>

            {notes.length === 0 ? (
              <AppText variant="bodySmall" tone="muted">
                No notes for this book yet. All notes remain private on this device.
              </AppText>
            ) : (
              <View style={{ gap: theme.spacing.md }}>
                {notes.map((note) => (
                  <View
                    key={note.id}
                    style={{
                      borderStartWidth: 3,
                      borderStartColor: theme.colors.borderStrong,
                      paddingStart: theme.spacing.md,
                      paddingBottom: theme.spacing.md,
                      borderBottomWidth: 1,
                      borderBottomColor: theme.colors.border,
                      gap: 4,
                    }}
                  >
                    <View style={styles.rowBetween}>
                      <AppText variant="caption" tone="muted" numberOfLines={2} style={{ flex: 1 }}>
                        PRIVATE REFLECTION
                      </AppText>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Delete note"
                        onPress={() => void onDeleteNote(note.id)}
                        style={{ minWidth: 36, minHeight: 36, alignItems: 'center', justifyContent: 'center' }}
                      >
                        <Trash2 size={15} color={theme.colors.textMuted} strokeWidth={1.75} />
                      </Pressable>
                    </View>
                    <AppText variant="caption" tone="muted" numberOfLines={2}>
                      {formatSourceLocator({
                        bookTitle,
                        bookEdition,
                        chapterLabel: note.chapterLabel,
                        locatorValue: note.locatorValue,
                      })}
                    </AppText>
                    {note.title ? <AppText variant="label">{note.title}</AppText> : null}
                    <AppText variant="bodySmall" tone="secondary">
                      {note.body}
                    </AppText>
                  </View>
                ))}
              </View>
            )}
          </>
        ) : null}

        {tab === 'highlights' ? (
          highlights.length === 0 ? (
            <AppText variant="bodySmall" tone="muted">
              Select text inside a PDF or EPUB to save a highlighted passage here.
            </AppText>
          ) : (
            <View style={{ gap: theme.spacing.md }}>
              {highlights.map((item) => {
                const ruleColor =
                  item.color === 'emerald'
                    ? theme.colors.accent
                    : item.color === 'neutral'
                      ? theme.colors.borderStrong
                      : theme.colors.highlight;
                return (
                  <View
                    key={item.id}
                    style={{
                      borderStartWidth: 3,
                      borderStartColor: ruleColor,
                      paddingStart: theme.spacing.md,
                      paddingBottom: theme.spacing.md,
                      borderBottomWidth: 1,
                      borderBottomColor: theme.colors.border,
                      gap: 4,
                    }}
                  >
                    <View style={styles.rowBetween}>
                      <AppText variant="caption" tone="highlight" style={{ flex: 1 }}>
                        SOURCE QUOTE
                      </AppText>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Delete highlight"
                        onPress={() => void onDeleteHighlight(item.id)}
                        style={{ minWidth: 36, minHeight: 36, alignItems: 'center', justifyContent: 'center' }}
                      >
                        <Trash2 size={15} color={theme.colors.textMuted} strokeWidth={1.75} />
                      </Pressable>
                    </View>
                    <AppText variant="caption" tone="muted" numberOfLines={2}>
                      {formatSourceLocator({
                        bookTitle,
                        bookEdition,
                        chapterLabel: item.chapterLabel,
                        locatorValue: item.locatorValue,
                      })}
                    </AppText>
                    <AppText variant="bodySmall" fontRole="editorial">
                      “{item.selectedText}”
                    </AppText>
                  </View>
                );
              })}
            </View>
          )
        ) : null}

        {tab === 'bookmarks' ? (
          bookmarks.length === 0 ? (
            <AppText variant="bodySmall" tone="muted">
              Tap the bookmark icon in the reader header to save your place.
            </AppText>
          ) : (
            <View style={{ gap: theme.spacing.sm }}>
              {bookmarks.map((bm) => (
                <View
                  key={bm.id}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    borderBottomWidth: 1,
                    borderBottomColor: theme.colors.border,
                    paddingVertical: theme.spacing.sm,
                    gap: theme.spacing.sm,
                  }}
                >
                  <Bookmark size={16} color={theme.colors.highlight} strokeWidth={1.75} />
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => onJumpToBookmark(bm)}
                    style={{ flex: 1, minHeight: 40, justifyContent: 'center' }}
                  >
                    <AppText variant="label">{bm.label || 'Saved place'}</AppText>
                    <AppText variant="caption" tone="muted">
                      {bm.locatorValue}
                    </AppText>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Delete bookmark"
                    onPress={() => void onDeleteBookmark(bm.id)}
                    style={{ minWidth: 40, minHeight: 40, alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Trash2 size={15} color={theme.colors.textMuted} strokeWidth={1.75} />
                  </Pressable>
                </View>
              ))}
            </View>
          )
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    borderStartWidth: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    minHeight: 52,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
