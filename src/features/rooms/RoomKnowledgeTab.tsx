import React, { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import {
  BookmarkPlus,
  Eye,
  FolderPlus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { SimpleMarkdownNote } from '@/components/SimpleMarkdownNote';
import { Surface } from '@/components/Surface';
import { saveFlashcard, saveKnowledgeItem } from '@/data/sqlite/knowledgeRepositories';
import type { BookLanguage } from '@/domain/models';
import type { AiTargetLanguage } from '@/features/ai/types';
import {
  generateFlashcardsWithGemini,
  type GeneratedFlashcardDraft,
} from '@/features/knowledge/knowledgeAiService';
import type { KnowledgeSourceType } from '@/features/knowledge/types';
import { useTheme } from '@/theme/ThemeProvider';
import {
  computeRoomKnowledgeCounts,
  filterRoomRecaps,
  filterRoomSharedItems,
  parseRevisionSetPayload,
  ROOM_KNOWLEDGE_CATEGORIES,
  serializeRevisionSetPayload,
  type RoomKnowledgeCategory,
  type SharedRevisionCard,
} from './roomKnowledge';
import {
  createStudyCollectionWithOutbox,
  shareItemWithOutbox,
  unshareItemWithOutbox,
} from './roomsService';
import type {
  ReadingRoom,
  RoomCollectionType,
  RoomSessionRecap,
  RoomSharedItem,
  RoomStudyCollection,
} from './types';

export interface RoomKnowledgeTabProps {
  room: ReadingRoom;
  currentUserId: string | null;
  collections: readonly RoomStudyCollection[];
  sharedItems: readonly RoomSharedItem[];
  recaps: readonly RoomSessionRecap[];
  onRefresh: () => Promise<void>;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}

function mapSharedTypeToVaultSource(itemType: RoomSharedItem['itemType']): KnowledgeSourceType {
  switch (itemType) {
    case 'ai_explanation':
      return 'explanation';
    case 'reflection':
      return 'reflection';
    case 'what_we_learned':
      return 'recap';
    case 'term':
      return 'term';
    case 'reference':
      return 'reference';
    default:
      return 'note';
  }
}

export function RoomKnowledgeTab({
  room,
  currentUserId,
  collections,
  sharedItems,
  recaps,
  onRefresh,
  onNotice,
  onError,
}: RoomKnowledgeTabProps): React.JSX.Element {
  const { theme } = useTheme();
  const [category, setCategory] = useState<RoomKnowledgeCategory>('learned');
  const [selectedCollectionId, setSelectedCollectionId] = useState<string | 'all'>('all');
  const [languageFilter, setLanguageFilter] = useState<BookLanguage | 'all'>('all');
  const [query, setQuery] = useState('');

  // Create collection form
  const [showNewColl, setShowNewColl] = useState(false);
  const [collTitle, setCollTitle] = useState('');
  const [collType, setCollType] = useState<RoomCollectionType>('chapter');
  const [creatingColl, setCreatingColl] = useState(false);

  // Private local-only study deck state (NEVER synced back as public score/streak)
  const [activeDeckItemId, setActiveDeckItemId] = useState<string | null>(null);
  const [activeCardIndex, setActiveCardIndex] = useState(0);
  const [showDeckAnswer, setShowDeckAnswer] = useState(false);
  const [deckDoneCount, setDeckDoneCount] = useState(0);

  // Generate shared flashcards from selected approved room material
  const [genSourceId, setGenSourceId] = useState<string | null>(null);
  const [genLang, setGenLang] = useState<AiTargetLanguage>(
    room.bookLanguage === 'ur' ? 'ur' : 'en'
  );
  const [genTitle, setGenTitle] = useState('');
  const [generating, setGenerating] = useState(false);
  const [draftCards, setDraftCards] = useState<GeneratedFlashcardDraft[]>([]);
  const [publishingDeck, setPublishingDeck] = useState(false);
  const genAbortRef = useRef<AbortController | null>(null);

  const counts = useMemo(
    () => computeRoomKnowledgeCounts(sharedItems, recaps),
    [sharedItems, recaps]
  );

  const filteredItems = useMemo(
    () =>
      filterRoomSharedItems(sharedItems, {
        category,
        collectionId: selectedCollectionId,
        language: languageFilter,
        query,
      }),
    [sharedItems, category, selectedCollectionId, languageFilter, query]
  );

  const filteredRecaps = useMemo(
    () =>
      category === 'learned' && selectedCollectionId === 'all' && languageFilter === 'all'
        ? filterRoomRecaps(recaps, query)
        : [],
    [category, selectedCollectionId, languageFilter, recaps, query]
  );

  const approvedSourceCandidates = useMemo(
    () =>
      sharedItems.filter(
        (i) => i.itemType !== 'flashcard_deck' && i.itemType !== 'comprehension_set'
      ),
    [sharedItems]
  );

  const collectionTitleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of collections) {
      map.set(c.id, c.title);
    }
    return map;
  }, [collections]);

  const handleCreateCollection = async (): Promise<void> => {
    if (!collTitle.trim()) return;
    setCreatingColl(true);
    try {
      const res = await createStudyCollectionWithOutbox({
        roomId: room.id,
        title: collTitle,
        collectionType: collType,
      });
      setCollTitle('');
      setShowNewColl(false);
      onNotice(
        res.synced
          ? `Created collection “${res.collection.title}”.`
          : `Collection “${res.collection.title}” queued offline.`
      );
      await onRefresh();
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Could not create collection.');
    } finally {
      setCreatingColl(false);
    }
  };

  const handleConfirmUnshare = (item: RoomSharedItem): void => {
    Alert.alert(
      'Unshare Item?',
      `Remove “${item.title || 'this item'}” from “${room.name}”? Your personal Vault record (if you have one) will NOT be deleted.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Unshare',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              try {
                const res = await unshareItemWithOutbox({ roomId: room.id, itemId: item.id });
                onNotice(
                  res.synced ? 'Unshared from room.' : 'Removed locally — will sync when online.'
                );
                await onRefresh();
              } catch (err: unknown) {
                onError(err instanceof Error ? err.message : 'Could not unshare item.');
              }
            })();
          },
        },
      ]
    );
  };

  const handleSaveItemToVault = async (item: RoomSharedItem): Promise<void> => {
    try {
      await saveKnowledgeItem({
        sourceType: mapSharedTypeToVaultSource(item.itemType),
        sourceId: item.id,
        bookTitle: item.bookTitle ?? room.bookTitle ?? null,
        chapterLabel: item.chapterLabel ?? room.sharedChapterLabel ?? null,
        locatorType: item.locatorType,
        locatorValue: item.locatorValue,
        roomId: room.id,
        roomName: room.name,
        title: item.title || item.provenanceLabel,
        body: item.body,
        topicTags: ['from-room'],
        language: item.language,
        provenanceLabel: `${item.provenanceLabel} · FROM ${item.authorName || 'ROOM'}`,
      });
      onNotice('Saved a private copy to your Knowledge Vault.');
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Could not save to Knowledge Vault.');
    }
  };

  const handleSaveDeckToPersonalRevision = async (
    item: RoomSharedItem,
    cards: readonly SharedRevisionCard[]
  ): Promise<void> => {
    try {
      for (const card of cards) {
        await saveFlashcard({
          sourceType: 'room_deck',
          sourceId: item.id,
          bookTitle: item.bookTitle ?? room.bookTitle ?? null,
          chapterLabel: item.chapterLabel ?? room.sharedChapterLabel ?? null,
          locatorType: item.locatorType,
          locatorValue: item.locatorValue,
          question: card.question,
          answer: card.answer,
          cardType: card.cardType,
          provenanceLabel: `${item.provenanceLabel} · PRIVATE COPY`,
        });
      }
      onNotice(
        `Saved ${cards.length} card(s) to your private Revision tab. Progress stays completely private.`
      );
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Could not copy cards.');
    }
  };

  const handleGenerateDeck = async (): Promise<void> => {
    const src = approvedSourceCandidates.find((s) => s.id === genSourceId);
    if (!src) {
      onError('Choose an approved shared room item first.');
      return;
    }
    genAbortRef.current?.abort();
    const controller = new AbortController();
    genAbortRef.current = controller;
    setGenerating(true);
    try {
      const cards = await generateFlashcardsWithGemini({
        sourceText: src.body,
        bookTitle: src.bookTitle ?? room.bookTitle,
        chapterLabel: src.chapterLabel ?? room.sharedChapterLabel,
        entityKey: `${room.id}:${src.id}`,
        language: genLang,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setDraftCards(cards);
        setGenTitle(src.title ? `Deck: ${src.title}` : `Deck: ${room.bookTitle}`);
      }
    } catch (err: unknown) {
      if (!controller.signal.aborted) {
        onError(
          err instanceof Error
            ? err.message
            : 'Could not generate cards. Room material is unchanged.'
        );
      }
    } finally {
      if (!controller.signal.aborted) setGenerating(false);
    }
  };

  const handlePublishDeck = async (): Promise<void> => {
    const valid = draftCards.filter((c) => c.question.trim() && c.answer.trim());
    if (valid.length === 0) {
      onError('Add at least one complete card before publishing.');
      return;
    }
    const allComprehension = valid.every((c) => c.cardType === 'comprehension');
    setPublishingDeck(true);
    try {
      const res = await shareItemWithOutbox({
        roomId: room.id,
        itemType: allComprehension ? 'comprehension_set' : 'flashcard_deck',
        collectionId: selectedCollectionId === 'all' ? null : selectedCollectionId,
        title: genTitle.trim() || `Shared Deck · ${room.bookTitle}`,
        body: serializeRevisionSetPayload({
          cards: valid,
          sourceTitle: room.bookTitle,
          provenanceLabel: 'AI DRAFT · USER APPROVED',
        }),
        bookTitle: room.bookTitle,
        chapterLabel: room.sharedChapterLabel,
        language: genLang,
        provenanceLabel: 'AI DRAFT · USER APPROVED',
        aiWarnings: 'Generated from approved room material and reviewed before publishing.',
      });
      setDraftCards([]);
      setGenSourceId(null);
      setGenTitle('');
      onNotice(
        res.duplicate
          ? 'This deck was already published in the room.'
          : res.synced
            ? `Published ${valid.length} card(s) to room Revision.`
            : 'Deck queued offline for publishing.'
      );
      await onRefresh();
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Could not publish deck.');
    } finally {
      setPublishingDeck(false);
    }
  };

  const inputStyle = {
    minHeight: 44,
    borderWidth: 1,
    borderColor: theme.colors.borderStrong,
    borderRadius: theme.radii.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14.5,
    color: theme.colors.textPrimary,
    backgroundColor: theme.colors.surfaceElevated,
  };

  const countForCategory = (key: RoomKnowledgeCategory): number => {
    if (key === 'learned') return counts.learned;
    if (key === 'notes') return counts.notes;
    if (key === 'explanations') return counts.explanations;
    return counts.revision;
  };

  const ruleColorForItem = (item: RoomSharedItem): string => {
    if (item.itemType === 'ai_explanation') return theme.colors.borderStrong;
    if (item.itemType === 'reference' || item.itemType === 'term') return theme.colors.highlight;
    if (item.itemType === 'what_we_learned') return theme.colors.accent;
    return theme.colors.highlight;
  };

  return (
    <View style={{ gap: theme.spacing.md }}>
      {/* Calm 4-category selector with counts */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8 }}
      >
        {ROOM_KNOWLEDGE_CATEGORIES.map((cat) => {
          const active = category === cat.key;
          return (
            <Pressable
              key={cat.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => setCategory(cat.key)}
              style={[
                styles.catPill,
                {
                  borderColor: active ? theme.colors.accent : theme.colors.border,
                  backgroundColor: active
                    ? theme.colors.accentSubtle
                    : theme.colors.surfaceSubtle,
                  borderRadius: theme.radii.sm,
                },
              ]}
            >
              <AppText variant="caption" tone={active ? 'accent' : 'secondary'}>
                {cat.label} ({countForCategory(cat.key)})
              </AppText>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* Search + Language filter */}
      <View
        style={[
          styles.searchBar,
          {
            borderColor: theme.colors.borderStrong,
            backgroundColor: theme.colors.surfaceElevated,
            borderRadius: theme.radii.md,
          },
        ]}
      >
        <Search size={16} color={theme.colors.textMuted} strokeWidth={1.75} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search shared room knowledge…"
          placeholderTextColor={theme.colors.textMuted}
          style={{
            flex: 1,
            fontSize: 14.5,
            color: theme.colors.textPrimary,
            minHeight: 40,
          }}
        />
      </View>

      {/* Optional Study Collections strip (Chapter / Session / Topic) */}
      <View style={{ gap: 8 }}>
        <View style={styles.rowBetween}>
          <AppText variant="caption" tone="muted">
            STUDY COLLECTIONS
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Create study collection"
            onPress={() => setShowNewColl((v) => !v)}
            style={styles.inlineLink}
          >
            <FolderPlus size={14} color={theme.colors.accent} strokeWidth={1.75} />
            <AppText variant="caption" tone="accent">
              New
            </AppText>
          </Pressable>
        </View>

        {showNewColl ? (
          <Surface variant="subtle" padding="md">
            <View style={{ gap: 8 }}>
              <TextInput
                value={collTitle}
                onChangeText={setCollTitle}
                placeholder="e.g. Chapter 1 · Sincerity"
                placeholderTextColor={theme.colors.textMuted}
                style={inputStyle}
              />
              <View style={styles.wrapRow}>
                {(['chapter', 'session', 'topic'] as RoomCollectionType[]).map((ct) => (
                  <AppButton
                    key={ct}
                    label={ct}
                    variant={collType === ct ? 'primary' : 'secondary'}
                    onPress={() => setCollType(ct)}
                  />
                ))}
                <AppButton
                  label="Create"
                  loading={creatingColl}
                  onPress={() => void handleCreateCollection()}
                />
              </View>
            </View>
          </Surface>
        ) : null}

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
        >
          <Pressable
            accessibilityRole="button"
            onPress={() => setSelectedCollectionId('all')}
            style={[
              styles.chip,
              {
                borderColor:
                  selectedCollectionId === 'all' ? theme.colors.accent : theme.colors.border,
                backgroundColor:
                  selectedCollectionId === 'all'
                    ? theme.colors.accentSubtle
                    : theme.colors.surfaceSubtle,
                borderRadius: theme.radii.sm,
              },
            ]}
          >
            <AppText
              variant="caption"
              tone={selectedCollectionId === 'all' ? 'accent' : 'secondary'}
            >
              All ({sharedItems.length})
            </AppText>
          </Pressable>

          {collections.map((col) => {
            const count = sharedItems.filter((i) => i.collectionId === col.id).length;
            const active = selectedCollectionId === col.id;
            return (
              <Pressable
                key={col.id}
                accessibilityRole="button"
                onPress={() => setSelectedCollectionId(active ? 'all' : col.id)}
                style={[
                  styles.chip,
                  {
                    borderColor: active ? theme.colors.accent : theme.colors.border,
                    backgroundColor: active
                      ? theme.colors.accentSubtle
                      : theme.colors.surfaceSubtle,
                    borderRadius: theme.radii.sm,
                  },
                ]}
              >
                <AppText variant="caption" tone={active ? 'accent' : 'secondary'}>
                  {col.collectionType.toUpperCase()} · {col.title} ({count})
                </AppText>
              </Pressable>
            );
          })}

          {(['all', 'en', 'ur', 'ar'] as const).map((lang) => {
            const active = languageFilter === lang;
            return (
              <Pressable
                key={`lang-${lang}`}
                accessibilityRole="button"
                onPress={() => setLanguageFilter(lang)}
                style={[
                  styles.chip,
                  {
                    borderColor: active ? theme.colors.highlight : theme.colors.border,
                    backgroundColor: active
                      ? theme.colors.surfaceElevated
                      : theme.colors.surfaceSubtle,
                    borderRadius: theme.radii.sm,
                  },
                ]}
              >
                <AppText variant="caption" tone={active ? 'highlight' : 'muted'}>
                  {lang === 'all' ? 'All Lang' : lang.toUpperCase()}
                </AppText>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Revision generator (reuses Phase 5 Gemini BYOK + editable preview) */}
      {category === 'revision' ? (
        <Surface variant="subtle" padding="lg">
          <View style={{ gap: theme.spacing.sm }}>
            <AppText variant="heading">Create Shared Deck from Room Material</AppText>
            <AppText variant="caption" tone="muted">
              Generates cards only from approved shared items in this room. Review and edit before
              publishing. Study progress remains private to each member.
            </AppText>
            {approvedSourceCandidates.length === 0 ? (
              <AppText variant="caption" tone="secondary">
                Share a note, lesson, or explanation into this room first to generate cards from it.
              </AppText>
            ) : (
              <>
                <View style={styles.wrapRow}>
                  {approvedSourceCandidates.slice(0, 8).map((src) => {
                    const selected = genSourceId === src.id;
                    return (
                      <Pressable
                        key={src.id}
                        accessibilityRole="button"
                        onPress={() => setGenSourceId(src.id)}
                        style={[
                          styles.chip,
                          {
                            maxWidth: 190,
                            borderColor: selected ? theme.colors.accent : theme.colors.border,
                            backgroundColor: selected
                              ? theme.colors.accentSubtle
                              : theme.colors.surface,
                            borderRadius: theme.radii.sm,
                          },
                        ]}
                      >
                        <AppText
                          variant="caption"
                          tone={selected ? 'accent' : 'secondary'}
                          numberOfLines={1}
                        >
                          {src.title || src.provenanceLabel}
                        </AppText>
                      </Pressable>
                    );
                  })}
                </View>

                <View style={styles.wrapRow}>
                  {(['en', 'ur'] as AiTargetLanguage[]).map((l) => (
                    <AppButton
                      key={l}
                      label={l === 'en' ? 'English' : 'اُردو'}
                      variant={genLang === l ? 'primary' : 'secondary'}
                      onPress={() => setGenLang(l)}
                    />
                  ))}
                  <Pressable
                    accessibilityRole="button"
                    disabled={generating || !genSourceId}
                    onPress={() => void handleGenerateDeck()}
                    style={[
                      styles.aiBtn,
                      {
                        borderColor: theme.colors.accent,
                        backgroundColor: theme.colors.surfaceElevated,
                        borderRadius: theme.radii.md,
                        opacity: generating || !genSourceId ? 0.55 : 1,
                      },
                    ]}
                  >
                    {generating ? (
                      <ActivityIndicator size="small" color={theme.colors.accent} />
                    ) : (
                      <Sparkles size={15} color={theme.colors.accent} strokeWidth={1.75} />
                    )}
                    <AppText variant="label" tone="accent">
                      {generating ? 'Generating…' : 'Generate Deck'}
                    </AppText>
                  </Pressable>
                </View>
              </>
            )}

            {draftCards.length > 0 ? (
              <View style={{ gap: 8, marginTop: 4 }}>
                <AppText variant="caption" tone="accent">
                  REVIEW & EDIT BEFORE PUBLISHING
                </AppText>
                <TextInput
                  value={genTitle}
                  onChangeText={setGenTitle}
                  placeholder="Deck title"
                  placeholderTextColor={theme.colors.textMuted}
                  style={inputStyle}
                />
                {draftCards.map((draft, idx) => (
                  <Surface key={idx} variant="bordered" padding="md">
                    <View style={{ gap: 6 }}>
                      <AppText variant="caption" tone="muted">
                        {draft.cardType.toUpperCase()}
                      </AppText>
                      <TextInput
                        value={draft.question}
                        onChangeText={(q) =>
                          setDraftCards((prev) =>
                            prev.map((d, i) => (i === idx ? { ...d, question: q } : d))
                          )
                        }
                        style={inputStyle}
                      />
                      <TextInput
                        value={draft.answer}
                        onChangeText={(a) =>
                          setDraftCards((prev) =>
                            prev.map((d, i) => (i === idx ? { ...d, answer: a } : d))
                          )
                        }
                        multiline
                        style={inputStyle}
                      />
                    </View>
                  </Surface>
                ))}
                <View style={styles.wrapRow}>
                  <AppButton
                    label={`Publish Deck (${draftCards.length})`}
                    loading={publishingDeck}
                    onPress={() => void handlePublishDeck()}
                  />
                  <AppButton
                    label="Discard"
                    variant="ghost"
                    onPress={() => setDraftCards([])}
                  />
                </View>
              </View>
            ) : null}
          </View>
        </Surface>
      ) : null}

      {/* Approved Session Recaps shown inside What We Learned */}
      {filteredRecaps.map((r) => (
        <Surface key={`recap-${r.id}`} variant="bordered" padding="lg">
          <View style={{ gap: 8 }}>
            <View style={[styles.ruleBlock, { borderStartColor: theme.colors.accent }]}>
              <AppText variant="caption" tone="accent">
                SESSION RECAP{r.readingRange ? ` · ${r.readingRange}` : ''}
                {r.aiGenerated ? ` · AI DRAFT (${r.aiModel ?? 'Gemini'})` : ''}
              </AppText>
              <SimpleMarkdownNote content={r.summary} />
            </View>
            {r.keyTakeaways ? (
              <View style={{ gap: 2 }}>
                <AppText variant="caption" tone="highlight">
                  KEY TAKEAWAYS
                </AppText>
                <SimpleMarkdownNote content={r.keyTakeaways} />
              </View>
            ) : null}
            {r.sharedQuestions ? (
              <View style={{ gap: 2 }}>
                <AppText variant="caption" tone="secondary">
                  OPEN QUESTIONS
                </AppText>
                <SimpleMarkdownNote content={r.sharedQuestions} />
              </View>
            ) : null}
            {r.nextReadingPoint ? (
              <AppText variant="caption" tone="highlight">
                Next reading point: {r.nextReadingPoint}
              </AppText>
            ) : null}
            {r.aiWarnings ? (
              <View style={[styles.ruleBlock, { borderStartColor: theme.colors.warning }]}>
                <AppText variant="caption" tone="warning">
                  {r.aiWarnings}
                </AppText>
              </View>
            ) : null}
            <AppButton
              label="Save to Vault"
              variant="secondary"
              onPress={async () => {
                try {
                  const body = [
                    r.summary,
                    r.keyTakeaways ? `### Key Takeaways\n${r.keyTakeaways}` : '',
                    r.sharedQuestions ? `### Open Questions\n${r.sharedQuestions}` : '',
                    r.nextReadingPoint ? `**Next reading point:** ${r.nextReadingPoint}` : '',
                  ]
                    .filter(Boolean)
                    .join('\n\n');
                  await saveKnowledgeItem({
                    sourceType: 'recap',
                    sourceId: r.id,
                    bookTitle: room.bookTitle,
                    chapterLabel: r.readingRange || room.sharedChapterLabel,
                    roomId: room.id,
                    roomName: room.name,
                    title: r.readingRange ? `Recap: ${r.readingRange}` : `Recap: ${room.name}`,
                    body,
                    topicTags: ['room-recap'],
                    language: room.bookLanguage,
                    provenanceLabel: r.aiGenerated
                      ? 'ROOM RECAP · AI DRAFT REVIEWED'
                      : 'APPROVED ROOM RECAP',
                  });
                  onNotice('Saved private copy of recap to your Knowledge Vault.');
                } catch {
                  onError('Could not save recap to Knowledge Vault.');
                }
              }}
              style={{ alignSelf: 'flex-start' }}
            />
          </View>
        </Surface>
      ))}

      {/* Filtered shared items */}
      {filteredItems.length === 0 && filteredRecaps.length === 0 ? (
        <Surface variant="bordered" padding="xl">
          <AppText variant="bodySmall" tone="muted">
            No items in {ROOM_KNOWLEDGE_CATEGORIES.find((c) => c.key === category)?.label} yet.
            Share explicitly selected items from your Reader or Knowledge Vault using “Share with
            Room”. Private records stay hidden by default.
          </AppText>
        </Surface>
      ) : (
        filteredItems.map((item) => {
          const isAuthor = Boolean(currentUserId && item.authorId === currentUserId);
          const collectionLabel = item.collectionId
            ? collectionTitleById.get(item.collectionId)
            : null;
          const revisionPayload =
            item.itemType === 'flashcard_deck' || item.itemType === 'comprehension_set'
              ? parseRevisionSetPayload(item.body)
              : null;
          const isStudying = activeDeckItemId === item.id;
          const activeCard =
            isStudying && revisionPayload
              ? revisionPayload.cards[activeCardIndex] ?? null
              : null;

          return (
            <Surface key={item.id} variant="bordered" padding="lg">
              <View style={{ gap: 8 }}>
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <AppText variant="caption" tone="accent">
                      {item.provenanceLabel} · {item.authorName || 'Member'}
                      {item.language !== 'en' ? ` · ${item.language.toUpperCase()}` : ''}
                    </AppText>
                    {item.bookTitle || item.chapterLabel || collectionLabel ? (
                      <AppText variant="caption" tone="muted">
                        {[
                          item.bookTitle,
                          item.chapterLabel,
                          item.locatorValue,
                          collectionLabel ? `Collection: ${collectionLabel}` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </AppText>
                    ) : null}
                  </View>
                  {isAuthor ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Unshare item"
                      onPress={() => handleConfirmUnshare(item)}
                      style={styles.iconBtn}
                    >
                      <Trash2 size={16} color={theme.colors.danger} strokeWidth={1.75} />
                    </Pressable>
                  ) : null}
                </View>

                {item.title ? <AppText variant="heading">{item.title}</AppText> : null}

                {revisionPayload ? (
                  <View style={{ gap: 10 }}>
                    <AppText variant="caption" tone="secondary">
                      {revisionPayload.cards.length} card(s) · Your study progress stays private
                    </AppText>

                    {isStudying && activeCard ? (
                      <View
                        style={[
                          styles.ruleBlock,
                          { borderStartColor: theme.colors.accent, gap: 8 },
                        ]}
                      >
                        <AppText variant="caption" tone="muted">
                          {activeCard.cardType.toUpperCase()} · {activeCardIndex + 1}/
                          {revisionPayload.cards.length} · Reviewed privately: {deckDoneCount}
                        </AppText>
                        <AppText variant="label">{activeCard.question}</AppText>
                        {showDeckAnswer ? (
                          <>
                            <View
                              style={[
                                styles.ruleBlock,
                                { borderStartColor: theme.colors.highlight },
                              ]}
                            >
                              <AppText variant="bodySmall">{activeCard.answer}</AppText>
                            </View>
                            <View style={styles.wrapRow}>
                              {(['Again', 'Hard', 'Good', 'Easy'] as const).map((label) => (
                                <AppButton
                                  key={label}
                                  label={label}
                                  variant={label === 'Good' ? 'primary' : 'secondary'}
                                  onPress={() => {
                                    setDeckDoneCount((n) => n + 1);
                                    setShowDeckAnswer(false);
                                    if (activeCardIndex + 1 < revisionPayload.cards.length) {
                                      setActiveCardIndex((i) => i + 1);
                                    } else {
                                      setActiveDeckItemId(null);
                                      setActiveCardIndex(0);
                                      onNotice(
                                        'Finished private review session. Save a personal copy for spaced repetition.'
                                      );
                                    }
                                  }}
                                />
                              ))}
                            </View>
                          </>
                        ) : (
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => setShowDeckAnswer(true)}
                            style={[
                              styles.chip,
                              {
                                alignSelf: 'flex-start',
                                backgroundColor: theme.colors.accentSubtle,
                                borderColor: theme.colors.accent,
                                borderRadius: theme.radii.md,
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 6,
                              },
                            ]}
                          >
                            <Eye size={14} color={theme.colors.accent} strokeWidth={1.75} />
                            <AppText variant="caption" tone="accent">
                              Show Answer
                            </AppText>
                          </Pressable>
                        )}
                      </View>
                    ) : null}

                    <View style={styles.wrapRow}>
                      <AppButton
                        label={isStudying ? 'Close Study' : 'Study Privately'}
                        variant={isStudying ? 'ghost' : 'primary'}
                        onPress={() => {
                          if (isStudying) {
                            setActiveDeckItemId(null);
                            setActiveCardIndex(0);
                            setShowDeckAnswer(false);
                          } else {
                            setActiveDeckItemId(item.id);
                            setActiveCardIndex(0);
                            setShowDeckAnswer(false);
                            setDeckDoneCount(0);
                          }
                        }}
                      />
                      <AppButton
                        label="Save Personal Copy"
                        variant="secondary"
                        onPress={() =>
                          void handleSaveDeckToPersonalRevision(item, revisionPayload.cards)
                        }
                      />
                    </View>
                  </View>
                ) : (
                  <View
                    style={[
                      styles.ruleBlock,
                      { borderStartColor: ruleColorForItem(item) },
                    ]}
                  >
                    <SimpleMarkdownNote content={item.body} />
                  </View>
                )}

                {item.aiWarnings ? (
                  <View style={[styles.ruleBlock, { borderStartColor: theme.colors.warning }]}>
                    <AppText variant="caption" tone="warning">
                      {item.aiWarnings}
                    </AppText>
                  </View>
                ) : null}

                {!revisionPayload ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => void handleSaveItemToVault(item)}
                    style={[
                      styles.inlineLink,
                      {
                        alignSelf: 'flex-start',
                        backgroundColor: theme.colors.surfaceSubtle,
                        borderRadius: theme.radii.sm,
                        paddingHorizontal: 10,
                      },
                    ]}
                  >
                    <BookmarkPlus size={14} color={theme.colors.accent} strokeWidth={1.75} />
                    <AppText variant="caption" tone="accent">
                      Save Private Copy to Vault
                    </AppText>
                  </Pressable>
                ) : null}
              </View>
            </Surface>
          );
        })
      )}
    </View>
  );
}

const styles = StyleSheet.create({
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
  catPill: {
    minHeight: 40,
    paddingHorizontal: 12,
    borderWidth: 1,
    justifyContent: 'center',
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    paddingHorizontal: 10,
    gap: 8,
  },
  inlineLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 38,
    paddingHorizontal: 6,
  },
  chip: {
    minHeight: 38,
    paddingHorizontal: 12,
    borderWidth: 1,
    justifyContent: 'center',
  },
  iconBtn: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ruleBlock: {
    borderStartWidth: 3,
    paddingStart: 12,
    gap: 4,
  },
  aiBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    borderWidth: 1,
    paddingHorizontal: 14,
  },
});
