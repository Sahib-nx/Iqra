import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { Eye, Share2, Sparkles, Trash2 } from 'lucide-react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { Surface } from '@/components/Surface';
import {
  deleteFlashcard,
  reviewFlashcard,
  saveFlashcard,
} from '@/data/sqlite/knowledgeRepositories';
import type { AiTargetLanguage } from '@/features/ai/types';
import {
  generateFlashcardsWithGemini,
  type GeneratedFlashcardDraft,
} from './knowledgeAiService';
import { describeInterval, isCardDue } from './spacedRepetition';
import type { FlashcardRecord, KnowledgeItemRecord, ReviewRating } from './types';
import { serializeRevisionSetPayload } from '@/features/rooms/roomKnowledge';
import { ShareToRoomModal } from '@/features/rooms/ShareToRoomModal';
import { useTheme } from '@/theme/ThemeProvider';

export interface RevisionTabProps {
  vaultItems: readonly KnowledgeItemRecord[];
  cards: readonly FlashcardRecord[];
  onChanged: (message?: string) => Promise<void>;
}

const RATINGS: readonly { key: ReviewRating; label: string; hint: string }[] = [
  { key: 'again', label: 'Again', hint: '10 min' },
  { key: 'hard', label: 'Hard', hint: 'Soon' },
  { key: 'good', label: 'Good', hint: 'Normal' },
  { key: 'easy', label: 'Easy', hint: 'Later' },
];

export function RevisionTab({
  vaultItems,
  cards,
  onChanged,
}: RevisionTabProps): React.JSX.Element {
  const { theme } = useTheme();
  const [showAnswer, setShowAnswer] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Generator state (requires user-approved Vault source + editable preview before saving!)
  const [sourceItemId, setSourceItemId] = useState<string | null>(null);
  const [language, setLanguage] = useState<AiTargetLanguage>('en');
  const [generating, setGenerating] = useState(false);
  const [draftCards, setDraftCards] = useState<GeneratedFlashcardDraft[]>([]);
  const [savingDrafts, setSavingDrafts] = useState(false);
  const [shareDeckKind, setShareDeckKind] = useState<'flashcard' | 'comprehension' | null>(null);

  // Manual card creation
  const [manualQ, setManualQ] = useState('');
  const [manualA, setManualA] = useState('');

  const dueCards = useMemo(() => cards.filter((c) => isCardDue(c)), [cards]);
  const activeCard = dueCards[0] ?? null;
  const reviewedCount = useMemo(
    () => cards.filter((c) => c.lastReviewedAt !== null).length,
    [cards]
  );

  const selectedSource = vaultItems.find((i) => i.id === sourceItemId) ?? null;

  const handleRate = async (rating: ReviewRating): Promise<void> => {
    if (!activeCard || reviewBusy) return;
    setReviewBusy(true);
    setError(null);
    try {
      const updated = await reviewFlashcard(activeCard.id, rating);
      setShowAnswer(false);
      await onChanged(`Scheduled next review: ${describeInterval(updated.intervalDays)}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not update card schedule.');
    } finally {
      setReviewBusy(false);
    }
  };

  const handleGenerate = async (): Promise<void> => {
    if (!selectedSource) {
      setError('Pick an approved Vault item above before generating flashcards.');
      return;
    }
    setGenerating(true);
    setError(null);
    try {
      const drafts = await generateFlashcardsWithGemini({
        sourceText: selectedSource.body,
        bookTitle: selectedSource.bookTitle,
        chapterLabel: selectedSource.chapterLabel,
        entityKey: selectedSource.id,
        language,
      });
      setDraftCards(drafts);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not generate flashcards.');
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveDrafts = async (): Promise<void> => {
    const valid = draftCards.filter((d) => d.question.trim() && d.answer.trim());
    if (valid.length === 0) return;
    setSavingDrafts(true);
    setError(null);
    try {
      for (const draft of valid) {
        await saveFlashcard({
          sourceType: selectedSource?.sourceType ?? 'manual',
          sourceId: selectedSource?.id ?? null,
          bookId: selectedSource?.bookId ?? null,
          bookTitle: selectedSource?.bookTitle ?? null,
          chapterLabel: selectedSource?.chapterLabel ?? null,
          locatorType: selectedSource?.locatorType ?? null,
          locatorValue: selectedSource?.locatorValue ?? null,
          question: draft.question,
          answer: draft.answer,
          cardType: draft.cardType,
          provenanceLabel: 'AI DRAFT · USER APPROVED',
        });
      }
      setDraftCards([]);
      setSourceItemId(null);
      await onChanged(`Saved ${valid.length} card(s) for offline revision.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save flashcards.');
    } finally {
      setSavingDrafts(false);
    }
  };

  const handleAddManual = async (): Promise<void> => {
    if (!manualQ.trim() || !manualA.trim()) {
      setError('Enter both a question and answer.');
      return;
    }
    setError(null);
    try {
      await saveFlashcard({
        question: manualQ,
        answer: manualA,
        cardType: 'flashcard',
        provenanceLabel: 'PERSONAL CARD',
      });
      setManualQ('');
      setManualA('');
      await onChanged('Flashcard added for offline revision.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not add card.');
    }
  };

  const inputStyle = {
    minHeight: 46,
    borderWidth: 1,
    borderColor: theme.colors.borderStrong,
    borderRadius: theme.radii.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14.5,
    color: theme.colors.textPrimary,
    backgroundColor: theme.colors.surfaceElevated,
  };

  return (
    <View style={{ gap: theme.spacing.lg }}>
      {/* Calm revision summary — NO streaks or rankings */}
      <Surface variant="subtle" padding="lg">
        <View style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
          <View style={{ alignItems: 'center' }}>
            <AppText variant="title" tone="accent">
              {dueCards.length}
            </AppText>
            <AppText variant="caption" tone="muted">
              Due now
            </AppText>
          </View>
          <View style={{ alignItems: 'center' }}>
            <AppText variant="title">{reviewedCount}</AppText>
            <AppText variant="caption" tone="muted">
              Reviewed
            </AppText>
          </View>
          <View style={{ alignItems: 'center' }}>
            <AppText variant="title">{cards.length}</AppText>
            <AppText variant="caption" tone="muted">
              Total cards
            </AppText>
          </View>
        </View>
      </Surface>

      {error ? (
        <View style={[styles.ruleBlock, { borderStartColor: theme.colors.danger }]}>
          <AppText variant="caption" tone="danger">
            {error}
          </AppText>
        </View>
      ) : null}

      {/* Active offline review card */}
      {activeCard ? (
        <Surface variant="bordered" padding="xl">
          <View style={{ gap: theme.spacing.md }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <AppText variant="caption" tone="accent">
                {activeCard.cardType === 'comprehension' ? 'COMPREHENSION' : 'FLASHCARD'} ·{' '}
                {activeCard.provenanceLabel}
              </AppText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Delete flashcard"
                onPress={async () => {
                  await deleteFlashcard(activeCard.id);
                  setShowAnswer(false);
                  await onChanged('Card deleted.');
                }}
                style={{ minWidth: 36, minHeight: 36, alignItems: 'center', justifyContent: 'center' }}
              >
                <Trash2 size={15} color={theme.colors.textMuted} strokeWidth={1.75} />
              </Pressable>
            </View>

            {activeCard.bookTitle || activeCard.chapterLabel ? (
              <AppText variant="caption" tone="muted">
                {[activeCard.bookTitle, activeCard.chapterLabel].filter(Boolean).join(' · ')}
              </AppText>
            ) : null}

            <AppText variant="heading">{activeCard.question}</AppText>

            {showAnswer ? (
              <View style={{ gap: theme.spacing.md }}>
                <View style={[styles.ruleBlock, { borderStartColor: theme.colors.highlight }]}>
                  <AppText variant="body">{activeCard.answer}</AppText>
                </View>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {RATINGS.map((r) => (
                    <Pressable
                      key={r.key}
                      accessibilityRole="button"
                      disabled={reviewBusy}
                      onPress={() => void handleRate(r.key)}
                      style={[
                        styles.ratingBtn,
                        {
                          borderColor:
                            r.key === 'again'
                              ? theme.colors.danger
                              : r.key === 'good'
                                ? theme.colors.accent
                                : theme.colors.borderStrong,
                          backgroundColor: theme.colors.surfaceSubtle,
                          borderRadius: theme.radii.md,
                        },
                      ]}
                    >
                      <AppText
                        variant="label"
                        tone={r.key === 'again' ? 'danger' : r.key === 'good' ? 'accent' : 'primary'}
                      >
                        {r.label}
                      </AppText>
                      <AppText variant="caption" tone="muted">
                        {r.hint}
                      </AppText>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : (
              <Pressable
                accessibilityRole="button"
                onPress={() => setShowAnswer(true)}
                style={[
                  styles.revealBtn,
                  {
                    backgroundColor: theme.colors.accentSubtle,
                    borderRadius: theme.radii.md,
                  },
                ]}
              >
                <Eye size={16} color={theme.colors.accent} strokeWidth={1.75} />
                <AppText variant="label" tone="accent">
                  Show Answer
                </AppText>
              </Pressable>
            )}
          </View>
        </Surface>
      ) : (
        <Surface variant="bordered" padding="lg">
          <AppText variant="bodySmall" tone="muted">
            No cards due right now. All saved cards remain available offline whenever you want to
            review — take your time, no streaks or penalties.
          </AppText>
        </Surface>
      )}

      {/* Generate from approved Vault material */}
      <Surface variant="subtle" padding="lg">
        <View style={{ gap: theme.spacing.md }}>
          <AppText variant="heading">Generate Flashcards from Approved Material</AppText>
          {vaultItems.length === 0 ? (
            <AppText variant="caption" tone="muted">
              Save a note, explanation, or “What We Learned” item in your Vault first to generate
              cards.
            </AppText>
          ) : (
            <>
              <View style={styles.wrapRow}>
                {vaultItems.slice(0, 8).map((item) => {
                  const selected = sourceItemId === item.id;
                  return (
                    <Pressable
                      key={item.id}
                      accessibilityRole="button"
                      onPress={() => setSourceItemId(item.id)}
                      style={[
                        styles.chip,
                        {
                          borderColor: selected ? theme.colors.accent : theme.colors.border,
                          backgroundColor: selected
                            ? theme.colors.accentSubtle
                            : theme.colors.surface,
                          borderRadius: theme.radii.sm,
                        },
                      ]}
                    >
                      <AppText variant="caption" tone={selected ? 'accent' : 'secondary'} numberOfLines={1}>
                        {item.title || item.sourceType}
                      </AppText>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.wrapRow}>
                {(['en', 'ur'] as AiTargetLanguage[]).map((lang) => (
                  <AppButton
                    key={lang}
                    label={lang === 'en' ? 'English' : 'اُردو'}
                    variant={language === lang ? 'primary' : 'secondary'}
                    onPress={() => setLanguage(lang)}
                  />
                ))}
                <Pressable
                  accessibilityRole="button"
                  disabled={generating || !selectedSource}
                  onPress={() => void handleGenerate()}
                  style={[
                    styles.aiBtn,
                    {
                      borderColor: theme.colors.accent,
                      backgroundColor: theme.colors.surfaceElevated,
                      borderRadius: theme.radii.md,
                      opacity: generating || !selectedSource ? 0.55 : 1,
                    },
                  ]}
                >
                  {generating ? (
                    <ActivityIndicator size="small" color={theme.colors.accent} />
                  ) : (
                    <Sparkles size={15} color={theme.colors.accent} strokeWidth={1.75} />
                  )}
                  <AppText variant="label" tone="accent">
                    {generating ? 'Generating…' : 'Generate Cards'}
                  </AppText>
                </Pressable>
              </View>
            </>
          )}

          {draftCards.length > 0 ? (
            <View style={{ gap: theme.spacing.sm }}>
              <AppText variant="caption" tone="accent">
                EDITABLE PREVIEW — REVIEW BEFORE SAVING
              </AppText>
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
                  label={`Approve & Save (${draftCards.length})`}
                  loading={savingDrafts}
                  onPress={() => void handleSaveDrafts()}
                />
                <AppButton label="Discard" variant="ghost" onPress={() => setDraftCards([])} />
              </View>
            </View>
          ) : null}
        </View>
      </Surface>

      {/* Manual card entry */}
      <Surface variant="bordered" padding="lg">
        <View style={{ gap: theme.spacing.sm }}>
          <AppText variant="label">Add Manual Flashcard</AppText>
          <TextInput
            value={manualQ}
            onChangeText={setManualQ}
            placeholder="Question"
            placeholderTextColor={theme.colors.textMuted}
            style={inputStyle}
          />
          <TextInput
            value={manualA}
            onChangeText={setManualA}
            placeholder="Answer"
            placeholderTextColor={theme.colors.textMuted}
            multiline
            style={inputStyle}
          />
          <AppButton label="Save Card" variant="secondary" onPress={() => void handleAddManual()} />
        </View>
      </Surface>

      {/* Share Flashcard Deck / Comprehension Set with Room */}
      {cards.length > 0 ? (
        <Surface variant="subtle" padding="lg">
          <View style={{ gap: theme.spacing.sm }}>
            <AppText variant="label">Share Study Sets with Room</AppText>
            <AppText variant="caption" tone="muted">
              Publishes a copy of the questions and answers only — your review schedule stays
              private.
            </AppText>
            <View style={styles.wrapRow}>
              <Pressable
                accessibilityRole="button"
                disabled={!cards.some((c) => c.cardType === 'flashcard')}
                onPress={() => setShareDeckKind('flashcard')}
                style={[
                  styles.aiBtn,
                  {
                    borderColor: theme.colors.borderStrong,
                    backgroundColor: theme.colors.surface,
                    borderRadius: theme.radii.md,
                    opacity: cards.some((c) => c.cardType === 'flashcard') ? 1 : 0.45,
                  },
                ]}
              >
                <Share2 size={14} color={theme.colors.accent} strokeWidth={1.75} />
                <AppText variant="caption" tone="accent">
                  Share Flashcards ({cards.filter((c) => c.cardType === 'flashcard').length})
                </AppText>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                disabled={!cards.some((c) => c.cardType === 'comprehension')}
                onPress={() => setShareDeckKind('comprehension')}
                style={[
                  styles.aiBtn,
                  {
                    borderColor: theme.colors.borderStrong,
                    backgroundColor: theme.colors.surface,
                    borderRadius: theme.radii.md,
                    opacity: cards.some((c) => c.cardType === 'comprehension') ? 1 : 0.45,
                  },
                ]}
              >
                <Share2 size={14} color={theme.colors.accent} strokeWidth={1.75} />
                <AppText variant="caption" tone="accent">
                  Share Comprehension ({cards.filter((c) => c.cardType === 'comprehension').length})
                </AppText>
              </Pressable>
            </View>
          </View>
        </Surface>
      ) : null}

      {shareDeckKind ? (
        <ShareToRoomModal
          visible
          itemType={shareDeckKind === 'comprehension' ? 'comprehension_set' : 'flashcard_deck'}
          title={
            shareDeckKind === 'comprehension'
              ? 'Comprehension Questions'
              : 'Flashcard Deck'
          }
          body={serializeRevisionSetPayload({
            cards: cards
              .filter((c) => c.cardType === shareDeckKind)
              .map((c) => ({
                question: c.question,
                answer: c.answer,
                cardType: c.cardType,
              })),
            provenanceLabel: 'USER APPROVED STUDY SET',
          })}
          provenanceLabel={
            shareDeckKind === 'comprehension'
              ? 'SHARED COMPREHENSION SET'
              : 'SHARED FLASHCARD DECK'
          }
          onClose={() => setShareDeckKind(null)}
          onShared={(msg) => void onChanged(msg)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
  },
  chip: {
    minHeight: 38,
    maxWidth: 180,
    paddingHorizontal: 10,
    borderWidth: 1,
    justifyContent: 'center',
  },
  aiBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    borderWidth: 1,
    paddingHorizontal: 14,
  },
  revealBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 48,
  },
  ratingBtn: {
    flex: 1,
    minHeight: 54,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  ruleBlock: {
    borderStartWidth: 3,
    paddingStart: 12,
    gap: 4,
  },
});
