import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { Share2, Sparkles } from 'lucide-react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { SimpleMarkdownNote } from '@/components/SimpleMarkdownNote';
import { Surface } from '@/components/Surface';
import { saveLearningRecap } from '@/data/sqlite/knowledgeRepositories';
import type { AiTargetLanguage } from '@/features/ai/types';
import { generateWhatWeLearnedWithGemini } from './knowledgeAiService';
import type { KnowledgeItemRecord, LearningRecapRecord } from './types';
import { ShareToRoomModal } from '@/features/rooms/ShareToRoomModal';
import { useTheme } from '@/theme/ThemeProvider';

export interface WhatWeLearnedTabProps {
  vaultItems: readonly KnowledgeItemRecord[];
  recaps: readonly LearningRecapRecord[];
  onSaved: (message: string) => Promise<void>;
}

export function WhatWeLearnedTab({
  vaultItems,
  recaps,
  onSaved,
}: WhatWeLearnedTabProps): React.JSX.Element {
  const { theme } = useTheme();
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);
  const [sourceText, setSourceText] = useState('');
  const [bookTitle, setBookTitle] = useState('');
  const [chapterLabel, setChapterLabel] = useState('');
  const [language, setLanguage] = useState<AiTargetLanguage>('en');

  const [title, setTitle] = useState('');
  const [whatHappened, setWhatHappened] = useState('');
  const [whatWeLearned, setWhatWeLearned] = useState('');
  const [nasiha, setNasiha] = useState('');
  const [practicalActions, setPracticalActions] = useState('');
  const [questionsToInvestigate, setQuestionsToInvestigate] = useState('');
  const [ourReflections, setOurReflections] = useState('');
  const [aiGenerated, setAiGenerated] = useState(false);
  const [aiModel, setAiModel] = useState<string | null>(null);
  const [aiWarnings, setAiWarnings] = useState<string | null>(null);

  const [generating, setGenerating] = useState(false);
  const [shareRecap, setShareRecap] = useState<LearningRecapRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const handlePickSource = (item: KnowledgeItemRecord): void => {
    setSelectedSourceId(item.id);
    setSourceText(item.body);
    setBookTitle(item.bookTitle ?? '');
    setChapterLabel(item.chapterLabel ?? '');
    setTitle(item.title ? `Learned: ${item.title}` : 'What We Learned');
  };

  const handleGenerate = async (): Promise<void> => {
    if (!sourceText.trim()) {
      setError('Paste a passage or pick an approved Vault item first.');
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setGenerating(true);
    setError(null);
    try {
      const draft = await generateWhatWeLearnedWithGemini({
        sourceText,
        bookTitle: bookTitle || null,
        chapterLabel: chapterLabel || null,
        entityKey: [bookTitle, chapterLabel, title].filter(Boolean).join('|') || null,
        language,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setWhatHappened(draft.whatHappened);
      setWhatWeLearned(draft.whatWeLearned);
      setNasiha(draft.nasiha);
      setPracticalActions(draft.practicalActions);
      setQuestionsToInvestigate(draft.questionsToInvestigate);
      setAiGenerated(true);
      setAiModel(draft.model);
      setAiWarnings(draft.warnings);
      if (!title.trim()) {
        setTitle(chapterLabel ? `Learned: ${chapterLabel}` : 'What We Learned');
      }
    } catch (err: unknown) {
      if (controller.signal.aborted) return;
      setError(
        err instanceof Error
          ? err.message
          : 'Could not generate draft. All your notes remain safe.'
      );
    } finally {
      if (!controller.signal.aborted) setGenerating(false);
    }
  };

  const handleSave = async (): Promise<void> => {
    if (!whatHappened.trim() && !whatWeLearned.trim() && !ourReflections.trim()) {
      setError('Add at least a summary, lesson, or personal reflection before saving.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await saveLearningRecap({
        title: title.trim() || 'What We Learned',
        bookTitle: bookTitle.trim() || null,
        chapterLabel: chapterLabel.trim() || null,
        whatHappened,
        whatWeLearned,
        nasiha,
        practicalActions,
        questionsToInvestigate,
        ourReflections,
        aiGenerated,
        aiModel,
        aiWarnings,
        language,
      });
      setSourceText('');
      setSelectedSourceId(null);
      setTitle('');
      setWhatHappened('');
      setWhatWeLearned('');
      setNasiha('');
      setPracticalActions('');
      setQuestionsToInvestigate('');
      setOurReflections('');
      setAiGenerated(false);
      setAiModel(null);
      setAiWarnings(null);
      await onSaved('Saved “What We Learned” privately to your Knowledge Vault.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save reflection.');
    } finally {
      setSaving(false);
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
      <Surface variant="subtle" padding="lg">
        <View style={{ gap: theme.spacing.md }}>
          <View style={{ gap: 2 }}>
            <AppText variant="heading">Create “What We Learned”</AppText>
            <AppText variant="caption" tone="muted">
              Review and edit every AI-drafted section before saving. Source facts, suggested
              Nasiha, and your personal reflections stay clearly separated.
            </AppText>
          </View>

          {vaultItems.length > 0 ? (
            <View style={{ gap: 6 }}>
              <AppText variant="caption" tone="secondary">
                Optional: start from an approved Vault item
              </AppText>
              <View style={styles.wrapRow}>
                {vaultItems.slice(0, 6).map((item) => {
                  const selected = selectedSourceId === item.id;
                  return (
                    <Pressable
                      key={item.id}
                      accessibilityRole="button"
                      onPress={() => handlePickSource(item)}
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
            </View>
          ) : null}

          <TextInput
            value={sourceText}
            onChangeText={setSourceText}
            placeholder="Paste passage, chapter notes, or approved excerpt…"
            placeholderTextColor={theme.colors.textMuted}
            multiline
            style={[inputStyle, { minHeight: 80, textAlignVertical: 'top' }]}
          />

          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TextInput
              value={bookTitle}
              onChangeText={setBookTitle}
              placeholder="Book (optional)"
              placeholderTextColor={theme.colors.textMuted}
              style={[inputStyle, { flex: 1 }]}
            />
            <TextInput
              value={chapterLabel}
              onChangeText={setChapterLabel}
              placeholder="Chapter/Page"
              placeholderTextColor={theme.colors.textMuted}
              style={[inputStyle, { flex: 1 }]}
            />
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
              disabled={generating || !sourceText.trim()}
              onPress={() => void handleGenerate()}
              style={[
                styles.aiBtn,
                {
                  borderColor: theme.colors.accent,
                  backgroundColor: theme.colors.surfaceElevated,
                  borderRadius: theme.radii.md,
                  opacity: generating || !sourceText.trim() ? 0.55 : 1,
                },
              ]}
            >
              {generating ? (
                <ActivityIndicator size="small" color={theme.colors.accent} />
              ) : (
                <Sparkles size={15} color={theme.colors.accent} strokeWidth={1.75} />
              )}
              <AppText variant="label" tone="accent">
                {generating ? 'Drafting…' : 'Generate Draft'}
              </AppText>
            </Pressable>
            {generating ? (
              <AppButton
                label="Cancel"
                variant="ghost"
                onPress={() => {
                  abortRef.current?.abort();
                  setGenerating(false);
                }}
              />
            ) : null}
          </View>

          {error ? (
            <View style={[styles.ruleBlock, { borderStartColor: theme.colors.danger }]}>
              <AppText variant="caption" tone="danger">
                {error}
              </AppText>
            </View>
          ) : null}

          {aiWarnings ? (
            <View style={[styles.ruleBlock, { borderStartColor: theme.colors.warning }]}>
              <AppText variant="caption" tone="warning">
                Provenance notice: {aiWarnings}
              </AppText>
            </View>
          ) : null}

          <View style={{ gap: 8 }}>
            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder="Title"
              placeholderTextColor={theme.colors.textMuted}
              style={inputStyle}
            />
            <TextInput
              value={whatHappened}
              onChangeText={setWhatHappened}
              placeholder="1. What happened? (source summary)"
              placeholderTextColor={theme.colors.textMuted}
              multiline
              style={[inputStyle, { minHeight: 60, textAlignVertical: 'top' }]}
            />
            <TextInput
              value={whatWeLearned}
              onChangeText={setWhatWeLearned}
              placeholder="2. What did we learn? (facts/concepts in source)"
              placeholderTextColor={theme.colors.textMuted}
              multiline
              style={[inputStyle, { minHeight: 68, textAlignVertical: 'top' }]}
            />
            <TextInput
              value={nasiha}
              onChangeText={setNasiha}
              placeholder="3. Nasiha (suggested reflection — not a quotation)"
              placeholderTextColor={theme.colors.textMuted}
              multiline
              style={[inputStyle, { minHeight: 60, textAlignVertical: 'top' }]}
            />
            <TextInput
              value={practicalActions}
              onChangeText={setPracticalActions}
              placeholder="4. Practical actions (possible inspired steps)"
              placeholderTextColor={theme.colors.textMuted}
              multiline
              style={[inputStyle, { minHeight: 60, textAlignVertical: 'top' }]}
            />
            <TextInput
              value={questionsToInvestigate}
              onChangeText={setQuestionsToInvestigate}
              placeholder="5. Questions to investigate"
              placeholderTextColor={theme.colors.textMuted}
              multiline
              style={[inputStyle, { minHeight: 56, textAlignVertical: 'top' }]}
            />
            <TextInput
              value={ourReflections}
              onChangeText={setOurReflections}
              placeholder="6. Our reflections (your personal private thoughts)"
              placeholderTextColor={theme.colors.textMuted}
              multiline
              style={[inputStyle, { minHeight: 64, textAlignVertical: 'top' }]}
            />
          </View>

          <AppButton
            label="Approve & Save to Vault"
            loading={saving}
            onPress={() => void handleSave()}
          />
        </View>
      </Surface>

      <View style={{ gap: theme.spacing.md }}>
        <AppText variant="heading">Saved Learning Summaries ({recaps.length})</AppText>
        {recaps.length === 0 ? (
          <AppText variant="bodySmall" tone="muted">
            No saved “What We Learned” entries yet.
          </AppText>
        ) : (
          recaps.map((r) => (
            <Surface key={r.id} variant="bordered" padding="lg">
              <View style={{ gap: 8 }}>
                <View style={{ gap: 2 }}>
                  <AppText variant="caption" tone={r.aiGenerated ? 'accent' : 'highlight'}>
                    {r.aiGenerated
                      ? `AI DRAFT · USER REVIEWED (${r.aiModel ?? 'Gemini'})`
                      : 'PERSONAL REFLECTION'}
                  </AppText>
                  <AppText variant="heading">{r.title}</AppText>
                  {r.bookTitle || r.chapterLabel ? (
                    <AppText variant="caption" tone="muted">
                      {[r.bookTitle, r.chapterLabel].filter(Boolean).join(' · ')}
                    </AppText>
                  ) : null}
                </View>

                {r.whatHappened ? (
                  <View style={[styles.ruleBlock, { borderStartColor: theme.colors.borderStrong }]}>
                    <AppText variant="caption" tone="secondary">
                      WHAT HAPPENED
                    </AppText>
                    <SimpleMarkdownNote content={r.whatHappened} />
                  </View>
                ) : null}
                {r.whatWeLearned ? (
                  <View style={[styles.ruleBlock, { borderStartColor: theme.colors.accent }]}>
                    <AppText variant="caption" tone="accent">
                      WHAT WE LEARNED (SOURCE)
                    </AppText>
                    <SimpleMarkdownNote content={r.whatWeLearned} />
                  </View>
                ) : null}
                {r.nasiha ? (
                  <View style={[styles.ruleBlock, { borderStartColor: theme.colors.highlight }]}>
                    <AppText variant="caption" tone="highlight">
                      NASIHA (SUGGESTED REFLECTION — NOT A QUOTATION)
                    </AppText>
                    <SimpleMarkdownNote content={r.nasiha} />
                  </View>
                ) : null}
                {r.practicalActions ? (
                  <View style={{ gap: 2 }}>
                    <AppText variant="caption" tone="secondary">
                      PRACTICAL ACTIONS
                    </AppText>
                    <SimpleMarkdownNote content={r.practicalActions} />
                  </View>
                ) : null}
                {r.questionsToInvestigate ? (
                  <View style={{ gap: 2 }}>
                    <AppText variant="caption" tone="warning">
                      QUESTIONS TO INVESTIGATE
                    </AppText>
                    <SimpleMarkdownNote content={r.questionsToInvestigate} />
                  </View>
                ) : null}
                {r.ourReflections ? (
                  <View style={[styles.ruleBlock, { borderStartColor: theme.colors.borderStrong }]}>
                    <AppText variant="caption" tone="muted">
                      OUR REFLECTIONS (PRIVATE)
                    </AppText>
                    <SimpleMarkdownNote content={r.ourReflections} />
                  </View>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Share ${r.title} with room`}
                  onPress={() => setShareRecap(r)}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 5,
                    alignSelf: 'flex-start',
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
            </Surface>
          ))
        )}
      </View>

      {shareRecap ? (
        <ShareToRoomModal
          visible
          itemType="what_we_learned"
          title={shareRecap.title}
          body=""
          learningRecap={shareRecap}
          bookTitle={shareRecap.bookTitle}
          chapterLabel={shareRecap.chapterLabel}
          locatorType={shareRecap.locatorType}
          locatorValue={shareRecap.locatorValue}
          language={shareRecap.language}
          provenanceLabel={
            shareRecap.aiGenerated ? 'WHAT WE LEARNED · AI DRAFT REVIEWED' : 'WHAT WE LEARNED'
          }
          aiWarnings={shareRecap.aiWarnings}
          onClose={() => setShareRecap(null)}
          onShared={(msg) => void onSaved(msg)}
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
  ruleBlock: {
    borderStartWidth: 3,
    paddingStart: 12,
    gap: 3,
  },
});
