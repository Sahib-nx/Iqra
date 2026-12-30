import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Compass, Plus, RefreshCw, Search, Share2, Sparkles, Trash2, X } from 'lucide-react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { ScreenContainer } from '@/components/ScreenContainer';
import { SimpleMarkdownNote } from '@/components/SimpleMarkdownNote';
import { Surface } from '@/components/Surface';
import { GUEST_USER_ID } from '@/data/sqlite/database';
import {
  deleteKnowledgeItem,
  listFlashcards,
  listKnowledgeItems,
  listLearningRecaps,
  listPendingVaultOutboxOps,
  saveKnowledgeItem,
} from '@/data/sqlite/knowledgeRepositories';
import type { BookLanguage } from '@/domain/models';
import { syncVaultOutbox } from '@/features/knowledge/knowledgeSyncService';
import {
  searchKnowledgeNaturalLanguage,
  type VaultNaturalSearchResult,
} from '@/features/knowledge/knowledgeSearchService';
import { RevisionTab } from '@/features/knowledge/RevisionTab';
import { AiProviderError } from '@/features/ai/types';
import type {
  FlashcardRecord,
  KnowledgeItemRecord,
  KnowledgeSourceType,
  LearningRecapRecord,
} from '@/features/knowledge/types';
import {
  extractUniqueFilterOptions,
  filterKnowledgeItems,
} from '@/features/knowledge/vaultSearch';
import { WhatWeLearnedTab } from '@/features/knowledge/WhatWeLearnedTab';
import { mapVaultSourceTypeToRoomItemType } from '@/features/rooms/roomKnowledge';
import { ShareToRoomModal } from '@/features/rooms/ShareToRoomModal';
import { useTheme } from '@/theme/ThemeProvider';

type KnowledgeTab = 'vault' | 'learned' | 'revision';

const SOURCE_TYPES: readonly { key: KnowledgeSourceType | 'all'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'explanation', label: 'Explanations' },
  { key: 'note', label: 'Notes' },
  { key: 'reflection', label: 'Reflections' },
  { key: 'recap', label: 'Recaps' },
  { key: 'term', label: 'Terms' },
  { key: 'reference', label: 'References' },
];

export default function KnowledgeScreen(): React.JSX.Element {
  const router = useRouter();
  const { theme } = useTheme();
  const [tab, setTab] = useState<KnowledgeTab>('vault');
  const [items, setItems] = useState<KnowledgeItemRecord[]>([]);
  const [recaps, setRecaps] = useState<LearningRecapRecord[]>([]);
  const [cards, setCards] = useState<FlashcardRecord[]>([]);
  const [pendingOps, setPendingOps] = useState(0);
  const [syncLabel, setSyncLabel] = useState('Local offline vault');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Search & filters
  const [query, setQuery] = useState('');
  const [sourceType, setSourceType] = useState<KnowledgeSourceType | 'all'>('all');
  const [bookFilter, setBookFilter] = useState<string | 'all'>('all');
  const [chapterFilter, setChapterFilter] = useState<string | 'all'>('all');
  const [topicFilter, setTopicFilter] = useState<string | 'all'>('all');
  const [roomFilter, setRoomFilter] = useState<string | 'all'>('all');
  const [languageFilter, setLanguageFilter] = useState<BookLanguage | 'all'>('all');

  // Natural-language AI Vault search (Spec §3.6 & §7.5)
  const [nlSearching, setNlSearching] = useState(false);
  const [nlResult, setNlResult] = useState<VaultNaturalSearchResult | null>(null);
  const [nlError, setNlError] = useState<string | null>(null);
  const nlAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      nlAbortRef.current?.abort();
    };
  }, []);

  const handleAskVaultAi = async (): Promise<void> => {
    if (!query.trim()) {
      setNlError('Type a question above first, e.g., “What did I learn about sincerity?”');
      return;
    }
    nlAbortRef.current?.abort();
    const controller = new AbortController();
    nlAbortRef.current = controller;

    setNlSearching(true);
    setNlError(null);
    setNlResult(null);
    try {
      const res = await searchKnowledgeNaturalLanguage({
        query,
        accessibleItems: items,
        currentOwnerId: GUEST_USER_ID,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setNlResult(res);
      }
    } catch (err: unknown) {
      if (controller.signal.aborted) return;
      if (err instanceof AiProviderError && err.kind === 'cancelled') return;
      setNlError(
        err instanceof Error
          ? err.message
          : 'Could not run AI Vault search. Offline keyword search still works below.'
      );
    } finally {
      if (!controller.signal.aborted) {
        setNlSearching(false);
      }
    }
  };

  // Add Vault item modal
  const [shareItem, setShareItem] = useState<KnowledgeItemRecord | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newBody, setNewBody] = useState('');
  const [newBook, setNewBook] = useState('');
  const [newChapter, setNewChapter] = useState('');
  const [newTags, setNewTags] = useState('');
  const [newType, setNewType] = useState<KnowledgeSourceType>('reflection');
  const [newLang, setNewLang] = useState<BookLanguage>('en');
  const [savingNew, setSavingNew] = useState(false);

  const loadAll = useCallback(async (attemptSync = false) => {
    setError(null);
    try {
      if (attemptSync) {
        const res = await syncVaultOutbox();
        setSyncLabel(
          res.mode === 'synced'
            ? 'Synced to Supabase'
            : res.mode === 'guest_local'
              ? 'Local guest mode'
              : res.mode === 'partial'
                ? `Partial sync (${res.remainingCount} queued)`
                : 'Offline — saved locally'
        );
      }

      const [loadedItems, loadedRecaps, loadedCards, pending] = await Promise.all([
        listKnowledgeItems(),
        listLearningRecaps(),
        listFlashcards(),
        listPendingVaultOutboxOps(),
      ]);
      setItems(loadedItems);
      setRecaps(loadedRecaps);
      setCards(loadedCards);
      setPendingOps(pending.length);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load Knowledge Vault.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const t = setTimeout(() => {
      if (active) void loadAll(false);
    }, 0);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [loadAll]);

  const filterOptions = useMemo(() => extractUniqueFilterOptions(items), [items]);
  const filteredItems = useMemo(
    () =>
      filterKnowledgeItems(
        items,
        {
          query,
          sourceType,
          bookTitle: bookFilter,
          chapterLabel: chapterFilter,
          topic: topicFilter,
          roomName: roomFilter,
          language: languageFilter,
        },
        GUEST_USER_ID
      ),
    [items, query, sourceType, bookFilter, chapterFilter, topicFilter, roomFilter, languageFilter]
  );

  const handleCreateManualItem = async (): Promise<void> => {
    if (!newBody.trim()) {
      setError('Write content before saving.');
      return;
    }
    setSavingNew(true);
    setError(null);
    try {
      await saveKnowledgeItem({
        sourceType: newType,
        title: newTitle.trim() || 'Vault Entry',
        body: newBody.trim(),
        bookTitle: newBook.trim() || null,
        chapterLabel: newChapter.trim() || null,
        topicTags: newTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        language: newLang,
        provenanceLabel: 'PERSONAL NOTE',
      });
      setNewTitle('');
      setNewBody('');
      setNewBook('');
      setNewChapter('');
      setNewTags('');
      setAddOpen(false);
      setNotice('Saved privately to your Knowledge Vault.');
      await loadAll(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save Vault item.');
    } finally {
      setSavingNew(false);
    }
  };

  const inputStyle = {
    minHeight: 46,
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
    <ScreenContainer>
      <View style={styles.rowBetween}>
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="title" accessibilityRole="header">
            Knowledge
          </AppText>
          <AppText variant="caption" tone="muted">
            {syncLabel}
            {pendingOps > 0 ? ` · ${pendingOps} queued` : ''}
          </AppText>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open Seerah and History Explorer"
          onPress={() => router.push('/history' as never)}
          style={styles.iconBtn}
        >
          <Compass size={18} color={theme.colors.highlight} strokeWidth={1.75} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Sync Knowledge Vault"
          onPress={() => void loadAll(true)}
          style={styles.iconBtn}
        >
          <RefreshCw size={18} color={theme.colors.accent} strokeWidth={1.75} />
        </Pressable>
      </View>

      <View style={{ flexDirection: 'row', gap: 8 }}>
        {(
          [
            { key: 'vault', label: `Vault (${items.length})` },
            { key: 'learned', label: `Learned (${recaps.length})` },
            { key: 'revision', label: `Revision (${cards.length})` },
          ] as { key: KnowledgeTab; label: string }[]
        ).map((t) => (
          <AppButton
            key={t.key}
            label={t.label}
            variant={tab === t.key ? 'primary' : 'secondary'}
            onPress={() => setTab(t.key)}
            style={{ flex: 1 }}
          />
        ))}
      </View>

      {notice ? (
        <View style={[styles.ruleBlock, { borderStartColor: theme.colors.accent }]}>
          <AppText variant="caption" tone="accent">
            {notice}
          </AppText>
        </View>
      ) : null}

      {error ? (
        <View style={[styles.ruleBlock, { borderStartColor: theme.colors.danger }]}>
          <AppText variant="caption" tone="danger">
            {error}
          </AppText>
        </View>
      ) : null}

      {loading ? (
        <AppText variant="bodySmall" tone="muted">
          Loading Knowledge Vault…
        </AppText>
      ) : tab === 'vault' ? (
        <View style={{ gap: theme.spacing.md }}>
          <View style={styles.searchRow}>
            <Search size={18} color={theme.colors.textMuted} strokeWidth={1.75} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search or ask: “What did I learn about sincerity?”"
              placeholderTextColor={theme.colors.textMuted}
              style={{ flex: 1, fontSize: 15, color: theme.colors.textPrimary, minHeight: 42 }}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add manual Knowledge Vault entry"
              onPress={() => setAddOpen(true)}
              style={[
                styles.addBtn,
                { backgroundColor: theme.colors.accent, borderRadius: theme.radii.md },
              ]}
            >
              <Plus size={18} color={theme.colors.onAccent} strokeWidth={1.75} />
            </Pressable>
          </View>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Ask AI to search only my accessible Knowledge Vault"
              disabled={nlSearching || !query.trim()}
              onPress={() => void handleAskVaultAi()}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                minHeight: 40,
                paddingHorizontal: 12,
                borderWidth: 1,
                borderColor: theme.colors.accent,
                borderRadius: theme.radii.md,
                backgroundColor: theme.colors.accentSubtle,
                opacity: nlSearching || !query.trim() ? 0.55 : 1,
              }}
            >
              {nlSearching ? (
                <ActivityIndicator size="small" color={theme.colors.accent} />
              ) : (
                <Sparkles size={14} color={theme.colors.accent} strokeWidth={1.75} />
              )}
              <AppText variant="caption" tone="accent">
                {nlSearching ? 'Searching Vault…' : 'Ask Vault (AI)'}
              </AppText>
            </Pressable>

            {nlSearching ? (
              <AppButton
                label="Cancel"
                variant="ghost"
                onPress={() => {
                  nlAbortRef.current?.abort();
                  setNlSearching(false);
                }}
              />
            ) : null}

            {nlResult ? (
              <AppButton
                label="Clear AI Results"
                variant="ghost"
                onPress={() => {
                  setNlResult(null);
                  setNlError(null);
                }}
              />
            ) : null}
          </View>

          {nlError ? (
            <View style={[styles.ruleBlock, { borderStartColor: theme.colors.danger }]}>
              <AppText variant="caption" tone="danger">
                {nlError}
              </AppText>
            </View>
          ) : null}

          {nlResult ? (
            <Surface variant="subtle" padding="lg">
              <View style={{ gap: 10 }}>
                <AppText variant="caption" tone="accent">
                  AI VAULT SEARCH · {nlResult.matches.length} MATCH(ES) · ONLY YOUR SAVED RECORDS
                </AppText>
                {nlResult.summaryNote ? (
                  <AppText variant="bodySmall" tone="secondary">
                    {nlResult.summaryNote}
                  </AppText>
                ) : null}
                {nlResult.matches.length === 0 ? (
                  <AppText variant="caption" tone="muted">
                    No matching saved records were found in your Vault.
                  </AppText>
                ) : (
                  nlResult.matches.map((m) => (
                    <View
                      key={m.itemId}
                      style={[
                        styles.ruleBlock,
                        { borderStartColor: theme.colors.highlight, gap: 3 },
                      ]}
                    >
                      <AppText variant="caption" tone="highlight">
                        {m.source.provenanceLabel} ·{' '}
                        {[m.source.bookTitle, m.source.chapterLabel, m.source.roomName]
                          .filter(Boolean)
                          .join(' · ') || m.source.sourceType.toUpperCase()}
                      </AppText>
                      <AppText variant="label">{m.source.title}</AppText>
                      <AppText variant="caption" tone="secondary">
                        “{m.snippet}”
                      </AppText>
                      {m.reason ? (
                        <AppText variant="caption" tone="muted">
                          {m.reason}
                        </AppText>
                      ) : null}
                    </View>
                  ))
                )}
              </View>
            </Surface>
          ) : null}

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {SOURCE_TYPES.map((st) => (
              <AppButton
                key={st.key}
                label={st.label}
                variant={sourceType === st.key ? 'primary' : 'secondary'}
                onPress={() => setSourceType(st.key)}
              />
            ))}
          </ScrollView>

          {/* Multi-facet filters (book, chapter, topic, language, room) */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {(['all', 'en', 'ur', 'ar'] as const).map((lang) => (
              <Pressable
                key={lang}
                accessibilityRole="button"
                accessibilityState={{ selected: languageFilter === lang }}
                onPress={() => setLanguageFilter(lang)}
                style={[
                  styles.filterChip,
                  {
                    borderColor: languageFilter === lang ? theme.colors.accent : theme.colors.border,
                    backgroundColor:
                      languageFilter === lang ? theme.colors.accentSubtle : theme.colors.surfaceSubtle,
                    borderRadius: theme.radii.sm,
                  },
                ]}
              >
                <AppText variant="caption" tone={languageFilter === lang ? 'accent' : 'secondary'}>
                  {lang === 'all' ? 'All Lang' : lang.toUpperCase()}
                </AppText>
              </Pressable>
            ))}

            {filterOptions.books.map((b) => (
              <Pressable
                key={`book-${b}`}
                accessibilityRole="button"
                accessibilityState={{ selected: bookFilter === b }}
                onPress={() => setBookFilter((prev) => (prev === b ? 'all' : b))}
                style={[
                  styles.filterChip,
                  {
                    borderColor: bookFilter === b ? theme.colors.accent : theme.colors.border,
                    backgroundColor:
                      bookFilter === b ? theme.colors.accentSubtle : theme.colors.surfaceSubtle,
                    borderRadius: theme.radii.sm,
                  },
                ]}
              >
                <AppText variant="caption" tone={bookFilter === b ? 'accent' : 'secondary'}>
                  Book: {b}
                </AppText>
              </Pressable>
            ))}

            {filterOptions.chapters.map((c) => (
              <Pressable
                key={`ch-${c}`}
                accessibilityRole="button"
                accessibilityState={{ selected: chapterFilter === c }}
                onPress={() => setChapterFilter((prev) => (prev === c ? 'all' : c))}
                style={[
                  styles.filterChip,
                  {
                    borderColor: chapterFilter === c ? theme.colors.accent : theme.colors.border,
                    backgroundColor:
                      chapterFilter === c ? theme.colors.accentSubtle : theme.colors.surfaceSubtle,
                    borderRadius: theme.radii.sm,
                  },
                ]}
              >
                <AppText variant="caption" tone={chapterFilter === c ? 'accent' : 'secondary'}>
                  Ch: {c}
                </AppText>
              </Pressable>
            ))}

            {filterOptions.topics.map((tag) => (
              <Pressable
                key={`topic-${tag}`}
                accessibilityRole="button"
                accessibilityState={{ selected: topicFilter === tag }}
                onPress={() => setTopicFilter((prev) => (prev === tag ? 'all' : tag))}
                style={[
                  styles.filterChip,
                  {
                    borderColor: topicFilter === tag ? theme.colors.highlight : theme.colors.border,
                    backgroundColor:
                      topicFilter === tag ? theme.colors.surfaceElevated : theme.colors.surfaceSubtle,
                    borderRadius: theme.radii.sm,
                  },
                ]}
              >
                <AppText variant="caption" tone={topicFilter === tag ? 'highlight' : 'secondary'}>
                  #{tag}
                </AppText>
              </Pressable>
            ))}

            {filterOptions.rooms.map((rm) => (
              <Pressable
                key={`room-${rm}`}
                accessibilityRole="button"
                accessibilityState={{ selected: roomFilter === rm }}
                onPress={() => setRoomFilter((prev) => (prev === rm ? 'all' : rm))}
                style={[
                  styles.filterChip,
                  {
                    borderColor: roomFilter === rm ? theme.colors.accent : theme.colors.border,
                    backgroundColor:
                      roomFilter === rm ? theme.colors.accentSubtle : theme.colors.surfaceSubtle,
                    borderRadius: theme.radii.sm,
                  },
                ]}
              >
                <AppText variant="caption" tone={roomFilter === rm ? 'accent' : 'secondary'}>
                  Room: {rm}
                </AppText>
              </Pressable>
            ))}
          </ScrollView>

          {filteredItems.length === 0 ? (
            <Surface variant="bordered" padding="xl">
              <AppText variant="bodySmall" tone="muted">
                No accessible items match your search. Save explanations from the Reader, save
                approved room recaps, or tap + to add a private reflection.
              </AppText>
            </Surface>
          ) : (
            filteredItems.map((item) => (
              <Surface key={item.id} variant="bordered" padding="lg">
                <View style={{ gap: 6 }}>
                  <View style={styles.rowBetween}>
                    <AppText variant="caption" tone="accent" style={{ flex: 1 }}>
                      {item.provenanceLabel} · {item.sourceType.toUpperCase()}
                    </AppText>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Delete vault item"
                      onPress={async () => {
                        await deleteKnowledgeItem(item.id);
                        setNotice('Removed from local vault.');
                        await loadAll(false);
                      }}
                      style={{ minWidth: 36, minHeight: 36, alignItems: 'center', justifyContent: 'center' }}
                    >
                      <Trash2 size={15} color={theme.colors.textMuted} strokeWidth={1.75} />
                    </Pressable>
                  </View>

                  <AppText variant="heading">{item.title}</AppText>

                  {(item.bookTitle || item.chapterLabel || item.roomName) ? (
                    <AppText variant="caption" tone="muted">
                      {[item.bookTitle, item.chapterLabel, item.roomName]
                        .filter(Boolean)
                        .join(' · ')}
                    </AppText>
                  ) : null}

                  <SimpleMarkdownNote content={item.body} />

                  {item.topicTags.length > 0 ? (
                    <AppText variant="caption" tone="highlight">
                      {item.topicTags.map((t) => `#${t}`).join('  ')}
                    </AppText>
                  ) : null}

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Share ${item.title} with room`}
                    onPress={() => setShareItem(item)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 5,
                      alignSelf: 'flex-start',
                      minHeight: 36,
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
              </Surface>
            ))
          )}
        </View>
      ) : tab === 'learned' ? (
        <WhatWeLearnedTab
          vaultItems={items}
          recaps={recaps}
          onSaved={async (msg) => {
            setNotice(msg);
            await loadAll(false);
          }}
        />
      ) : (
        <RevisionTab
          vaultItems={items}
          cards={cards}
          onChanged={async (msg) => {
            if (msg) setNotice(msg);
            await loadAll(false);
          }}
        />
      )}

      {/* Manual add modal */}
      <Modal visible={addOpen} transparent animationType="slide" onRequestClose={() => setAddOpen(false)}>
        <View style={styles.backdrop}>
          <View
            style={[
              styles.sheet,
              { backgroundColor: theme.colors.surface, borderTopColor: theme.colors.border },
            ]}
          >
            <View style={[styles.modalHeader, { borderBottomColor: theme.colors.border }]}>
              <AppText variant="heading" style={{ flex: 1 }}>
                Add to Knowledge Vault
              </AppText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close add vault item modal"
                onPress={() => setAddOpen(false)}
                style={styles.iconBtn}
              >
                <X size={20} color={theme.colors.textPrimary} strokeWidth={1.75} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={{ padding: theme.spacing.lg, gap: theme.spacing.sm }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {(['reflection', 'note', 'term', 'reference'] as KnowledgeSourceType[]).map((t) => (
                  <AppButton
                    key={t}
                    label={t}
                    variant={newType === t ? 'primary' : 'secondary'}
                    onPress={() => setNewType(t)}
                  />
                ))}
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {(['en', 'ur', 'ar'] as BookLanguage[]).map((l) => (
                  <AppButton
                    key={l}
                    label={l.toUpperCase()}
                    variant={newLang === l ? 'primary' : 'secondary'}
                    onPress={() => setNewLang(l)}
                  />
                ))}
              </View>
              <TextInput
                value={newTitle}
                onChangeText={setNewTitle}
                placeholder="Title"
                placeholderTextColor={theme.colors.textMuted}
                style={inputStyle}
              />
              <TextInput
                value={newBody}
                onChangeText={setNewBody}
                placeholder="Content, reflection, term definition, or reference…"
                placeholderTextColor={theme.colors.textMuted}
                multiline
                style={[inputStyle, { minHeight: 96, textAlignVertical: 'top' }]}
              />
              <TextInput
                value={newBook}
                onChangeText={setNewBook}
                placeholder="Book title (optional)"
                placeholderTextColor={theme.colors.textMuted}
                style={inputStyle}
              />
              <TextInput
                value={newChapter}
                onChangeText={setNewChapter}
                placeholder="Chapter / page (optional)"
                placeholderTextColor={theme.colors.textMuted}
                style={inputStyle}
              />
              <TextInput
                value={newTags}
                onChangeText={setNewTags}
                placeholder="Topic tags (comma-separated, e.g. sabr, seerah)"
                placeholderTextColor={theme.colors.textMuted}
                style={inputStyle}
              />
              <AppButton
                label="Save Privately to Vault"
                loading={savingNew}
                onPress={() => void handleCreateManualItem()}
              />
            </ScrollView>
          </View>
        </View>
      </Modal>
      {shareItem ? (
        <ShareToRoomModal
          visible
          itemType={mapVaultSourceTypeToRoomItemType(shareItem.sourceType)}
          title={shareItem.title}
          body={shareItem.body}
          bookTitle={shareItem.bookTitle}
          chapterLabel={shareItem.chapterLabel}
          locatorType={shareItem.locatorType}
          locatorValue={shareItem.locatorValue}
          language={shareItem.language}
          provenanceLabel={shareItem.provenanceLabel}
          onClose={() => setShareItem(null)}
          onShared={(msg) => setNotice(msg)}
        />
      ) : null}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  iconBtn: {
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: '#C3B79E',
    borderRadius: 10,
  },
  addBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterChip: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderWidth: 1,
    justifyContent: 'center',
  },
  ruleBlock: {
    borderStartWidth: 3,
    paddingStart: 12,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(18, 22, 20, 0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    maxHeight: '85%',
    borderTopWidth: 1,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
});
