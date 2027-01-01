import React, { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Bookmark, Pencil, Share2, Sparkles, Trash2, X } from 'lucide-react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { SimpleMarkdownNote } from '@/components/SimpleMarkdownNote';
import type { BookmarkRecord, HighlightRecord, NoteRecord } from '@/domain/models';
import { organizeNoteWithGemini } from '@/features/voice/noteOrganizer';
import { ShareToRoomModal } from '@/features/rooms/ShareToRoomModal';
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
  onUpdateNote: (id: string, title: string, body: string) => Promise<void>;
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
  onUpdateNote,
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

  // Per-note editing state
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editBody, setEditBody] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Per-note "Organize with AI" preview state
  const [organizingNoteId, setOrganizingNoteId] = useState<string | null>(null);
  const [organizingLoading, setOrganizingLoading] = useState(false);
  const [organizedPreview, setOrganizedPreview] = useState<string | null>(null);
  const [organizeError, setOrganizeError] = useState<string | null>(null);
  const [applyingOrganized, setApplyingOrganized] = useState(false);
  const [shareNoteTarget, setShareNoteTarget] = useState<NoteRecord | null>(null);
  const [shareNotice, setShareNotice] = useState<string | null>(null);
  const organizeAbortRef = useRef<AbortController | null>(null);

  const handleStartEdit = (note: NoteRecord): void => {
    setEditingNoteId(note.id);
    setEditTitle(note.title);
    setEditBody(note.body);
    setEditError(null);
  };

  const handleSaveEdit = async (noteId: string): Promise<void> => {
    if (!editBody.trim()) {
      setEditError('Note text cannot be empty.');
      return;
    }
    setEditSaving(true);
    setEditError(null);
    try {
      await onUpdateNote(noteId, editTitle.trim(), editBody.trim());
      setEditingNoteId(null);
    } catch (err: unknown) {
      setEditError(err instanceof Error ? err.message : 'Unable to update note.');
    } finally {
      setEditSaving(false);
    }
  };

  const handleCancelOrganize = (): void => {
    organizeAbortRef.current?.abort();
    setOrganizingNoteId(null);
    setOrganizingLoading(false);
    setOrganizedPreview(null);
    setOrganizeError(null);
  };

  const handleRunOrganize = async (note: NoteRecord): Promise<void> => {
    organizeAbortRef.current?.abort();
    const controller = new AbortController();
    organizeAbortRef.current = controller;

    setOrganizingNoteId(note.id);
    setOrganizingLoading(true);
    setOrganizedPreview(null);
    setOrganizeError(null);

    try {
      const res = await organizeNoteWithGemini({
        noteId: note.id,
        noteBody: note.body,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setOrganizedPreview(res.organizedMarkdown);
      }
    } catch (err: unknown) {
      if (controller.signal.aborted) return;
      setOrganizeError(
        err instanceof Error ? err.message : 'Unable to organize note. Your original note is unchanged.'
      );
    } finally {
      if (!controller.signal.aborted) {
        setOrganizingLoading(false);
      }
    }
  };

  const handleApplyOrganized = async (note: NoteRecord): Promise<void> => {
    if (!organizedPreview) return;
    setApplyingOrganized(true);
    setOrganizeError(null);
    try {
      await onUpdateNote(note.id, note.title, organizedPreview);
      handleCancelOrganize();
    } catch (err: unknown) {
      setOrganizeError(err instanceof Error ? err.message : 'Could not apply organized note.');
    } finally {
      setApplyingOrganized(false);
    }
  };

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
                {notes.map((note) => {
                  const isEditing = editingNoteId === note.id;
                  const isOrganizing = organizingNoteId === note.id;
                  return (
                    <View
                      key={note.id}
                      style={{
                        borderStartWidth: 3,
                        borderStartColor: isOrganizing
                          ? theme.colors.accent
                          : theme.colors.borderStrong,
                        paddingStart: theme.spacing.md,
                        paddingBottom: theme.spacing.md,
                        borderBottomWidth: 1,
                        borderBottomColor: theme.colors.border,
                        gap: 6,
                      }}
                    >
                      <View style={styles.rowBetween}>
                        <AppText variant="caption" tone="muted" numberOfLines={2} style={{ flex: 1 }}>
                          PRIVATE REFLECTION
                        </AppText>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="Edit note"
                          onPress={() => handleStartEdit(note)}
                          style={{ minWidth: 36, minHeight: 36, alignItems: 'center', justifyContent: 'center' }}
                        >
                          <Pencil size={14} color={theme.colors.textSecondary} strokeWidth={1.75} />
                        </Pressable>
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

                      {isEditing ? (
                        <View style={{ gap: theme.spacing.sm }}>
                          <TextInput
                            value={editTitle}
                            onChangeText={setEditTitle}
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
                            value={editBody}
                            onChangeText={setEditBody}
                            multiline
                            textAlignVertical="top"
                            style={{
                              minHeight: 120,
                              borderWidth: 1,
                              borderColor: theme.colors.borderStrong,
                              borderRadius: theme.radii.md,
                              padding: theme.spacing.md,
                              color: theme.colors.textPrimary,
                              backgroundColor: theme.colors.background,
                            }}
                          />
                          {editError ? (
                            <AppText variant="caption" tone="danger">
                              {editError}
                            </AppText>
                          ) : null}
                          <View style={{ flexDirection: 'row', gap: 8 }}>
                            <AppButton
                              label="Save"
                              loading={editSaving}
                              onPress={() => void handleSaveEdit(note.id)}
                            />
                            <AppButton
                              label="Cancel"
                              variant="secondary"
                              onPress={() => setEditingNoteId(null)}
                            />
                          </View>
                        </View>
                      ) : (
                        <>
                          {note.title ? <AppText variant="label">{note.title}</AppText> : null}
                          <SimpleMarkdownNote content={note.body} />

                          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel="Organize note with AI"
                              onPress={() => void handleRunOrganize(note)}
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 5,
                                minHeight: 38,
                                paddingHorizontal: 10,
                                borderRadius: theme.radii.sm,
                                backgroundColor: theme.colors.surfaceSubtle,
                                borderWidth: 1,
                                borderColor: theme.colors.border,
                              }}
                            >
                              <Sparkles size={14} color={theme.colors.accent} strokeWidth={1.75} />
                              <AppText variant="caption" tone="accent">
                                Organize with AI
                              </AppText>
                            </Pressable>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel="Share note with room"
                              onPress={() => setShareNoteTarget(note)}
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 5,
                                minHeight: 38,
                                paddingHorizontal: 10,
                                borderRadius: theme.radii.sm,
                                backgroundColor: theme.colors.surfaceSubtle,
                                borderWidth: 1,
                                borderColor: theme.colors.border,
                              }}
                            >
                              <Share2 size={13} color={theme.colors.accent} strokeWidth={1.75} />
                              <AppText variant="caption" tone="accent">
                                Share with Room
                              </AppText>
                            </Pressable>
                          </View>
                        </>
                      )}

                      {isOrganizing ? (
                        <View
                          style={{
                            marginTop: 6,
                            padding: theme.spacing.md,
                            borderRadius: theme.radii.md,
                            backgroundColor: theme.colors.background,
                            borderWidth: 1,
                            borderColor: theme.colors.accent,
                            gap: theme.spacing.sm,
                          }}
                        >
                          <AppText variant="caption" tone="accent">
                            ORGANIZED PREVIEW — ORIGINAL UNCHANGED UNTIL APPLIED
                          </AppText>

                          {organizingLoading ? (
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                              <ActivityIndicator size="small" color={theme.colors.accent} />
                              <AppText variant="caption" tone="muted">
                                Organizing headings, bullets, and bold highlights…
                              </AppText>
                            </View>
                          ) : organizeError ? (
                            <View style={{ gap: theme.spacing.sm }}>
                              <AppText variant="caption" tone="danger">
                                {organizeError}
                              </AppText>
                              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                                <AppButton
                                  label="Retry"
                                  onPress={() => void handleRunOrganize(note)}
                                />
                                <AppButton
                                  label="Cancel"
                                  variant="secondary"
                                  onPress={handleCancelOrganize}
                                />
                              </View>
                            </View>
                          ) : organizedPreview ? (
                            <View style={{ gap: theme.spacing.sm }}>
                              <SimpleMarkdownNote content={organizedPreview} />
                              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                                <AppButton
                                  label="Apply"
                                  loading={applyingOrganized}
                                  onPress={() => void handleApplyOrganized(note)}
                                />
                                <AppButton
                                  label="Retry"
                                  variant="secondary"
                                  onPress={() => void handleRunOrganize(note)}
                                />
                                <AppButton
                                  label="Cancel"
                                  variant="ghost"
                                  onPress={handleCancelOrganize}
                                />
                              </View>
                            </View>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  );
                })}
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

      {shareNotice ? (
        <View style={{ paddingHorizontal: 16, paddingVertical: 8, backgroundColor: theme.colors.accentSubtle }}>
          <AppText variant="caption" tone="accent">
            {shareNotice}
          </AppText>
        </View>
      ) : null}

      {shareNoteTarget ? (
        <ShareToRoomModal
          visible
          itemType="note"
          title={shareNoteTarget.title || `${bookTitle} · Note`}
          body={shareNoteTarget.body}
          bookTitle={bookTitle}
          chapterLabel={shareNoteTarget.chapterLabel}
          locatorType={shareNoteTarget.locatorType}
          locatorValue={shareNoteTarget.locatorValue}
          provenanceLabel="SHARED NOTE"
          onClose={() => setShareNoteTarget(null)}
          onShared={(msg) => setShareNotice(msg)}
        />
      ) : null}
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
