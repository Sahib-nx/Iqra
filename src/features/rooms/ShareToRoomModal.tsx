import React, { useEffect, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { Check, FolderPlus, Share2, Users, X } from 'lucide-react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import {
  listCachedRooms,
  listCachedRoomStudyCollections,
} from '@/data/sqlite/roomRepositories';
import { getSupabaseClient } from '@/data/supabase/client';
import type { BookLanguage, LocatorType } from '@/domain/models';
import type { LearningRecapRecord } from '@/features/knowledge/types';
import { useTheme } from '@/theme/ThemeProvider';
import {
  buildWhatWeLearnedShareBody,
  DEFAULT_RECAP_SHARE_SECTIONS,
  defaultProvenanceLabelForItemType,
  type WhatWeLearnedSectionSelection,
} from './roomKnowledge';
import {
  createStudyCollectionWithOutbox,
  fetchActiveRooms,
  getCurrentAuthUser,
  shareItemWithOutbox,
} from './roomsService';
import type {
  ReadingRoom,
  RoomCollectionType,
  RoomSharedItemType,
  RoomStudyCollection,
} from './types';

export interface ShareToRoomModalProps {
  visible: boolean;
  itemType: RoomSharedItemType;
  title: string;
  body: string;
  /** Optional full recap enables per-section sharing (Our Reflections defaults OFF) */
  learningRecap?: LearningRecapRecord | null;
  bookTitle?: string | null;
  bookEdition?: string | null;
  chapterLabel?: string | null;
  locatorType?: LocatorType | null;
  locatorValue?: string | null;
  language?: BookLanguage;
  provenanceLabel?: string | null;
  aiWarnings?: string | null;
  /** If pre-selected (e.g., sharing from inside a room), skips room list step */
  defaultRoomId?: string | null;
  /** When true, highlights Room Knowledge destination and allows choosing knowledge item type */
  knowledgeMode?: boolean;
  /** Allows picking between Explanation, Term, Reference, or Note when publishing */
  allowItemTypeSelection?: boolean;
  onClose: () => void;
  onShared: (message: string) => void;
}

const ROOM_KNOWLEDGE_TYPE_OPTIONS: readonly {
  key: RoomSharedItemType;
  label: string;
  categoryHint: string;
}[] = [
  { key: 'ai_explanation', label: 'Explanation', categoryHint: 'Explanations & Refs' },
  { key: 'term', label: 'Key Term', categoryHint: 'Explanations & Refs' },
  { key: 'reference', label: 'Reference', categoryHint: 'Explanations & Refs' },
  { key: 'note', label: 'Study Note', categoryHint: 'Notes & Reflections' },
];

const RECAP_SECTION_LABELS: readonly {
  key: keyof WhatWeLearnedSectionSelection;
  label: string;
  privateWarning?: boolean;
}[] = [
  { key: 'whatHappened', label: 'What happened' },
  { key: 'whatWeLearned', label: 'What we learned' },
  { key: 'nasiha', label: 'Nasiha (suggested reflection)' },
  { key: 'practicalActions', label: 'Practical actions' },
  { key: 'questionsToInvestigate', label: 'Questions to investigate' },
  { key: 'ourReflections', label: 'Our reflections (private by default)', privateWarning: true },
];

export function ShareToRoomModal({
  visible,
  itemType,
  title,
  body,
  learningRecap = null,
  bookTitle,
  bookEdition = null,
  chapterLabel,
  locatorType,
  locatorValue,
  language = 'en',
  provenanceLabel,
  aiWarnings,
  defaultRoomId = null,
  knowledgeMode = false,
  allowItemTypeSelection = false,
  onClose,
  onShared,
}: ShareToRoomModalProps): React.JSX.Element {
  const { theme } = useTheme();
  const [rooms, setRooms] = useState<ReadingRoom[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(defaultRoomId);
  const [selectedItemType, setSelectedItemType] = useState<RoomSharedItemType>(itemType);
  const [collections, setCollections] = useState<RoomStudyCollection[]>([]);
  const [selectedCollectionId, setSelectedCollectionId] = useState<string | null>(null);
  const [creatingColl, setCreatingColl] = useState(false);
  const [newCollTitle, setNewCollTitle] = useState('');
  const [newCollType, setNewCollType] = useState<RoomCollectionType>('chapter');
  const [sectionSelection, setSectionSelection] = useState<WhatWeLearnedSectionSelection>(
    DEFAULT_RECAP_SHARE_SECTIONS
  );

  const [loading, setLoading] = useState(true);
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    (async () => {
      if (active) {
        setError(null);
        setCreatingColl(false);
        setNewCollTitle('');
        setSelectedCollectionId(null);
        setSelectedItemType(itemType);
        setSectionSelection(DEFAULT_RECAP_SHARE_SECTIONS);
        setLoading(true);
      }
      try {
        const user = await getCurrentAuthUser();
        const list = user ? await fetchActiveRooms() : await listCachedRooms();
        if (!active) return;
        setRooms(list);
        if (defaultRoomId && list.some((r) => r.id === defaultRoomId)) {
          setSelectedRoomId(defaultRoomId);
        } else if (list.length === 1) {
          setSelectedRoomId(list[0]!.id);
        } else {
          setSelectedRoomId(null);
        }
      } catch {
        const cached = await listCachedRooms().catch(() => []);
        if (!active) return;
        setRooms(cached);
        setSelectedRoomId(
          defaultRoomId && cached.some((r) => r.id === defaultRoomId)
            ? defaultRoomId
            : cached.length === 1
              ? cached[0]!.id
              : null
        );
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [visible, defaultRoomId, itemType]);

  useEffect(() => {
    if (!visible || !selectedRoomId) {
      return;
    }
    let active = true;
    (async () => {
      const cached = await listCachedRoomStudyCollections(selectedRoomId).catch(() => []);
      if (active) setCollections(cached);
      const client = getSupabaseClient();
      if (!client) return;
      const { data } = await client
        .from('room_study_collections')
        .select('*')
        .eq('room_id', selectedRoomId)
        .order('collection_type', { ascending: true })
        .order('created_at', { ascending: false });
      if (!active || !data) return;
      setCollections(
        data.map((row) => ({
          id: String(row.id),
          roomId: String(row.room_id),
          createdBy: String(row.created_by ?? ''),
          title: String(row.title ?? ''),
          collectionType:
            row.collection_type === 'chapter' ||
            row.collection_type === 'session' ||
            row.collection_type === 'topic'
              ? row.collection_type
              : 'topic',
          description: String(row.description ?? ''),
          createdAt: String(row.created_at ?? ''),
          updatedAt: String(row.updated_at ?? ''),
        }))
      );
    })();
    return () => {
      active = false;
    };
  }, [visible, selectedRoomId]);

  const selectedRoom = rooms.find((r) => r.id === selectedRoomId) ?? null;
  const visibleCollections = selectedRoomId ? collections : [];

  const handleCreateCollection = async (): Promise<void> => {
    if (!selectedRoom || !newCollTitle.trim()) return;
    setError(null);
    try {
      const { collection } = await createStudyCollectionWithOutbox({
        roomId: selectedRoom.id,
        title: newCollTitle,
        collectionType: newCollType,
      });
      setCollections((prev) => [collection, ...prev]);
      setSelectedCollectionId(collection.id);
      setNewCollTitle('');
      setCreatingColl(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not create study collection.');
    }
  };

  const handlePublish = async (): Promise<void> => {
    if (!selectedRoom) {
      setError('Select an active room first.');
      return;
    }

    const finalBody = learningRecap
      ? buildWhatWeLearnedShareBody(learningRecap, sectionSelection)
      : body;

    if (!finalBody.trim()) {
      setError('Select at least one non-empty section to share.');
      return;
    }

    setSharing(true);
    setError(null);
    try {
      const effectiveItemType = allowItemTypeSelection || knowledgeMode ? selectedItemType : itemType;
      const effectiveBookTitle = (() => {
        const base = (bookTitle ?? selectedRoom.bookTitle ?? '').trim();
        const ed = (bookEdition ?? '').trim();
        if (!base) return null;
        if (ed && !base.toLowerCase().includes(ed.toLowerCase())) {
          return `${base} (${ed})`;
        }
        return base;
      })();

      const res = await shareItemWithOutbox({
        roomId: selectedRoom.id,
        itemType: effectiveItemType,
        collectionId: selectedCollectionId,
        title,
        body: finalBody,
        bookTitle: effectiveBookTitle,
        chapterLabel: chapterLabel ?? selectedRoom.sharedChapterLabel ?? null,
        locatorType: locatorType ?? null,
        locatorValue: locatorValue ?? null,
        language,
        provenanceLabel:
          provenanceLabel?.trim() || defaultProvenanceLabelForItemType(effectiveItemType),
        aiWarnings: aiWarnings ?? null,
      });

      const destLabel = knowledgeMode
        ? `“${selectedRoom.name}” Room Knowledge`
        : `“${selectedRoom.name}”`;
      if (res.duplicate) {
        onShared(`Already shared in ${destLabel} — skipped duplicate.`);
      } else if (res.synced) {
        onShared(`Shared a copy with ${destLabel}.`);
      } else {
        onShared(`Queued to share with ${destLabel} when online.`);
      }
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to share item.');
    } finally {
      setSharing(false);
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
              <AppText variant="heading">
                {knowledgeMode ? 'Share with Room Knowledge' : 'Share with Room'}
              </AppText>
              <AppText variant="caption" tone="muted">
                {defaultProvenanceLabelForItemType(
                  allowItemTypeSelection || knowledgeMode ? selectedItemType : itemType
                )}{' '}
                · {knowledgeMode ? 'Saved to Room Knowledge' : 'Separate snapshot copy'}
              </AppText>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close share modal"
              onPress={onClose}
              style={styles.iconBtn}
            >
              <X size={20} color={theme.colors.textPrimary} strokeWidth={1.75} />
            </Pressable>
          </View>

          <ScrollView
            contentContainerStyle={{ padding: theme.spacing.lg, gap: theme.spacing.md }}
            keyboardShouldPersistTaps="handled"
          >
            <View style={[styles.ruleBlock, { borderStartColor: theme.colors.accent }]}>
              <AppText variant="caption" tone="secondary">
                Publishes an explicit copy only. Your private Vault item, personal notes, voice
                recordings, bookmarks, and API keys stay private.
              </AppText>
            </View>

            {error ? (
              <View style={[styles.ruleBlock, { borderStartColor: theme.colors.danger }]}>
                <AppText variant="caption" tone="danger">
                  {error}
                </AppText>
              </View>
            ) : null}

            {/* Optional per-section selector when sharing a What We Learned recap */}
            {learningRecap ? (
              <View style={{ gap: 6 }}>
                <AppText variant="label">Sections to share</AppText>
                {RECAP_SECTION_LABELS.map((sec) => {
                  const hasText = Boolean(learningRecap[sec.key]?.trim());
                  if (!hasText) return null;
                  const checked = sectionSelection[sec.key];
                  return (
                    <Pressable
                      key={sec.key}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked }}
                      onPress={() =>
                        setSectionSelection((prev) => ({ ...prev, [sec.key]: !prev[sec.key] }))
                      }
                      style={[
                        styles.checkRow,
                        {
                          borderColor: checked
                            ? theme.colors.accent
                            : theme.colors.border,
                          backgroundColor: checked
                            ? theme.colors.accentSubtle
                            : theme.colors.surfaceSubtle,
                          borderRadius: theme.radii.sm,
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.checkbox,
                          {
                            borderColor: checked
                              ? theme.colors.accent
                              : theme.colors.borderStrong,
                            backgroundColor: checked
                              ? theme.colors.accent
                              : 'transparent',
                          },
                        ]}
                      >
                        {checked ? (
                          <Check size={13} color={theme.colors.onAccent} strokeWidth={2.5} />
                        ) : null}
                      </View>
                      <AppText
                        variant="caption"
                        tone={sec.privateWarning && !checked ? 'muted' : 'primary'}
                        style={{ flex: 1 }}
                      >
                        {sec.label}
                      </AppText>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            {allowItemTypeSelection || knowledgeMode ? (
              <View style={{ gap: 6 }}>
                <AppText variant="label">Room Knowledge destination</AppText>
                <View style={styles.wrapRow}>
                  {ROOM_KNOWLEDGE_TYPE_OPTIONS.map((opt) => {
                    const active = selectedItemType === opt.key;
                    return (
                      <Pressable
                        key={opt.key}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => setSelectedItemType(opt.key)}
                        style={[
                          styles.chip,
                          {
                            borderColor: active
                              ? theme.colors.accent
                              : theme.colors.borderStrong,
                            backgroundColor: active
                              ? theme.colors.accentSubtle
                              : theme.colors.surfaceSubtle,
                            borderRadius: theme.radii.sm,
                          },
                        ]}
                      >
                        <AppText
                          variant="caption"
                          tone={active ? 'accent' : 'secondary'}
                        >
                          {opt.label}
                        </AppText>
                      </Pressable>
                    );
                  })}
                </View>
                <AppText variant="caption" tone="muted">
                  Saves into{' '}
                  {ROOM_KNOWLEDGE_TYPE_OPTIONS.find((o) => o.key === selectedItemType)
                    ?.categoryHint ?? 'Explanations & Refs'}{' '}
                  inside Room Knowledge (members only; private notes remain private).
                </AppText>
              </View>
            ) : null}

            <AppText variant="label">Choose room</AppText>
            {loading ? (
              <AppText variant="caption" tone="muted">
                Loading your rooms…
              </AppText>
            ) : rooms.length === 0 ? (
              <AppText variant="bodySmall" tone="muted">
                No active reading rooms found. Create or join a room in the Rooms tab first (and
                sign in with your Supabase account).
              </AppText>
            ) : (
              rooms.map((room) => {
                const isSelected = selectedRoomId === room.id;
                return (
                  <Pressable
                    key={room.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                    onPress={() => {
                      setSelectedRoomId(room.id);
                      setSelectedCollectionId(null);
                    }}
                    style={[
                      styles.roomRow,
                      {
                        backgroundColor: isSelected
                          ? theme.colors.accentSubtle
                          : theme.colors.surfaceSubtle,
                        borderColor: isSelected
                          ? theme.colors.accent
                          : theme.colors.border,
                        borderRadius: theme.radii.md,
                      },
                    ]}
                  >
                    <Users
                      size={18}
                      color={isSelected ? theme.colors.accent : theme.colors.textSecondary}
                      strokeWidth={1.75}
                    />
                    <View style={{ flex: 1, gap: 2 }}>
                      <AppText variant="label">{room.name}</AppText>
                      <AppText variant="caption" tone="muted" numberOfLines={1}>
                        {room.bookTitle || 'Shared study circle'}
                      </AppText>
                    </View>
                    {isSelected ? (
                      <Check size={16} color={theme.colors.accent} strokeWidth={2.2} />
                    ) : null}
                  </Pressable>
                );
              })
            )}

            {/* Optional Study Collection picker */}
            {selectedRoom ? (
              <View style={{ gap: 8 }}>
                <View style={styles.rowBetween}>
                  <AppText variant="label">Study collection (optional)</AppText>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Create study collection"
                    onPress={() => setCreatingColl((v) => !v)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 4,
                      minHeight: 36,
                      paddingHorizontal: 8,
                    }}
                  >
                    <FolderPlus size={14} color={theme.colors.accent} strokeWidth={1.75} />
                    <AppText variant="caption" tone="accent">
                      New
                    </AppText>
                  </Pressable>
                </View>

                {creatingColl ? (
                  <View style={{ gap: 8 }}>
                    <TextInput
                      value={newCollTitle}
                      onChangeText={setNewCollTitle}
                      placeholder="e.g. Chapter 1 · Sincerity"
                      placeholderTextColor={theme.colors.textMuted}
                      style={[
                        styles.input,
                        {
                          borderColor: theme.colors.borderStrong,
                          color: theme.colors.textPrimary,
                          backgroundColor: theme.colors.surfaceElevated,
                          borderRadius: theme.radii.md,
                        },
                      ]}
                    />
                    <View style={styles.wrapRow}>
                      {(['chapter', 'session', 'topic'] as RoomCollectionType[]).map((ct) => (
                        <AppButton
                          key={ct}
                          label={ct}
                          variant={newCollType === ct ? 'primary' : 'secondary'}
                          onPress={() => setNewCollType(ct)}
                        />
                      ))}
                      <AppButton
                        label="Add"
                        onPress={() => void handleCreateCollection()}
                      />
                    </View>
                  </View>
                ) : null}

                <View style={styles.wrapRow}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setSelectedCollectionId(null)}
                    style={[
                      styles.chip,
                      {
                        borderColor:
                          selectedCollectionId === null
                            ? theme.colors.accent
                            : theme.colors.border,
                        backgroundColor:
                          selectedCollectionId === null
                            ? theme.colors.accentSubtle
                            : theme.colors.surfaceSubtle,
                        borderRadius: theme.radii.sm,
                      },
                    ]}
                  >
                    <AppText
                      variant="caption"
                      tone={selectedCollectionId === null ? 'accent' : 'secondary'}
                    >
                      General
                    </AppText>
                  </Pressable>
                  {visibleCollections.map((c) => {
                    const active = selectedCollectionId === c.id;
                    return (
                      <Pressable
                        key={c.id}
                        accessibilityRole="button"
                        onPress={() => setSelectedCollectionId(c.id)}
                        style={[
                          styles.chip,
                          {
                            borderColor: active
                              ? theme.colors.accent
                              : theme.colors.border,
                            backgroundColor: active
                              ? theme.colors.accentSubtle
                              : theme.colors.surfaceSubtle,
                            borderRadius: theme.radii.sm,
                          },
                        ]}
                      >
                        <AppText
                          variant="caption"
                          tone={active ? 'accent' : 'secondary'}
                          numberOfLines={1}
                        >
                          {c.title}
                        </AppText>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}

            {selectedRoom ? (
              <Pressable
                accessibilityRole="button"
                disabled={sharing}
                onPress={() => void handlePublish()}
                style={[
                  styles.publishBtn,
                  {
                    backgroundColor: theme.colors.accent,
                    borderRadius: theme.radii.md,
                    opacity: sharing ? 0.6 : 1,
                  },
                ]}
              >
                <Share2 size={16} color={theme.colors.onAccent} strokeWidth={1.75} />
                <AppText variant="label" tone="onAccent">
                  {sharing
                    ? 'Publishing copy…'
                    : knowledgeMode
                      ? `Save to ${selectedRoom.name} Knowledge`
                      : `Share Copy with ${selectedRoom.name}`}
                </AppText>
              </Pressable>
            ) : null}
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
    maxHeight: '82%',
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
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  wrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
  },
  ruleBlock: {
    borderStartWidth: 3,
    paddingStart: 12,
  },
  roomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    padding: 14,
    gap: 12,
  },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    paddingHorizontal: 12,
    minHeight: 44,
    gap: 10,
  },
  checkbox: {
    width: 18,
    height: 18,
    borderWidth: 1.5,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chip: {
    minHeight: 38,
    maxWidth: 200,
    paddingHorizontal: 12,
    borderWidth: 1,
    justifyContent: 'center',
  },
  input: {
    minHeight: 44,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 14.5,
  },
  publishBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 48,
    paddingHorizontal: 16,
    marginTop: 4,
  },
});
