import React, { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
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
  Check,
  History,
  Maximize2,
  Minimize2,
  Pencil,
  Plus,
  Send,
  Trash2,
  X,
} from 'lucide-react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { ShareToRoomModal } from '@/features/rooms/ShareToRoomModal';
import {
  formatExplanationForNote,
  formatReadingQuestionForNote,
} from '@/features/voice/noteOrganizer';
import { SaveToNoteModal } from '@/features/voice/SaveToNoteModal';
import { TtsControls } from '@/features/voice/TtsControls';
import {
  addAiMessage,
  createAiConversation,
  DEFAULT_AI_USER_SETTINGS,
  deleteAiConversation,
  getAiUserSettings,
  listAiMessages,
  listBookConversations,
  renameAiConversation,
  saveExplanationPrivately,
  updateAiConversationContext,
} from '@/data/sqlite/aiRepositories';
import { saveKnowledgeItem } from '@/data/sqlite/knowledgeRepositories';
import type { LocatorType } from '@/domain/models';
import { aiKeyStore } from '@/services/aiKeyStore';
import { usePreferencesStore } from '@/store/usePreferencesStore';
import { useTheme } from '@/theme/ThemeProvider';
import type { StreamPhase } from './adapters/sseTransport';
import { AnswerActionsBar } from './AnswerActionsBar';
import {
  buildBoundedConversationContext,
  buildCompactSourceExcerpt,
  formatMessageSourceMeta,
  formatStructuredAnswerPlainText,
  generateConversationTitle,
  serializeReadingQuestionAnswer,
  serializeStructuredExplanation,
  shouldPersistConversationAutomatically,
  tryParseStructuredAnswer,
  type ActiveSelectionSnapshot,
  type TempReadingSessionSnapshot,
} from './conversationEngine';
import { sharedAiRouter } from './sharedRouter';
import { StructuredExplanationView } from './StructuredExplanationView';
import {
  AiProviderError,
  type AiConversationRecord,
  type AiDetailLevel,
  type AiMessageRecord,
  type AiProviderId,
  type AiQuestionContext,
  type AiResponseResult,
  type AiSourceContext,
  type AiStructuredAnswer,
  type AiTargetLanguage,
  type AiUserSettings,
} from './types';

export interface ActiveOcrPageContext {
  pageLabel: string;
  locatorValue: string;
  extractedText: string;
}

export type ActiveSelectionContext = ActiveSelectionSnapshot;

export interface ReadingConversationPanelProps {
  bookId: string;
  bookTitle: string;
  bookAuthor?: string;
  bookEdition?: string | null;
  chapterLabel?: string | null;
  locatorType?: LocatorType;
  currentPageLabel: string;
  currentLocatorValue: string;
  /** Optional OCR page text pushed when user taps Explain after full-page OCR */
  incomingOcrPage?: ActiveOcrPageContext | null;
  onIncomingOcrConsumed?: () => void;
  /** Optional selected passage pushed when user taps Explain on PDF/EPUB selection */
  incomingSelection?: ActiveSelectionContext | null;
  onIncomingSelectionConsumed?: () => void;
  /**
   * Optional reader-scoped in-memory snapshot ref so temporary OCR conversations
   * survive closing/reopening the phone sheet or toggling tablet tabs with ZERO
   * database or AsyncStorage writes until the user taps Save Chat.
   */
  tempSessionRef?: React.MutableRefObject<TempReadingSessionSnapshot | null>;
  /** Compact bottom-sheet mode on phone vs persistent split pane on tablet */
  presentation: 'phone_sheet' | 'tablet_pane';
  expanded?: boolean;
  onToggleExpand?: () => void;
  onClose?: () => void;
  onNotesChanged?: () => void;
}

const DETAIL_OPTIONS: readonly { key: AiDetailLevel; label: string }[] = [
  { key: 'shorter', label: 'Shorter' },
  { key: 'simple', label: 'Simple' },
  { key: 'more_detail', label: 'Detail' },
  { key: 'example', label: 'Example' },
];

function inferMessageLanguage(text: string, fallback: AiTargetLanguage): AiTargetLanguage {
  if (/[\u0600-\u06FF]/.test(text)) return 'ur';
  return fallback;
}

/**
 * Shared structured Reading Chat engine UI used on BOTH phone (compact expandable
 * bottom sheet) and tablet (persistent resizable side pane).
 *
 * Guarantees parity & Spec compliance:
 * - Structured Iqra educational format (`ExplainSelectionV1` validated via `sharedAiRouter.explain`).
 * - General questions work with NO selected passage while preserving book/edition/chapter/location.
 * - Follow-ups retain bounded conversation history and current page/OCR context.
 * - Preserves progressive streaming phase, cancellation, retry, and provider switching.
 * - Full answer actions under suitable assistant answers:
 *   Save to Notes, Save to Vault (duplicate-guarded), Share with Room, and Room Knowledge.
 * - Legacy plain-text stored messages still render gracefully without crashing.
 * - Temporary by default (`historyEnabled = false`): ZERO DB writes until user taps Save Chat.
 */
export function ReadingConversationPanel({
  bookId,
  bookTitle,
  bookAuthor = '',
  bookEdition = null,
  chapterLabel = null,
  locatorType = 'pdf_page',
  currentPageLabel,
  currentLocatorValue,
  incomingOcrPage = null,
  onIncomingOcrConsumed,
  incomingSelection = null,
  onIncomingSelectionConsumed,
  tempSessionRef,
  presentation,
  expanded = false,
  onToggleExpand,
  onClose,
  onNotesChanged,
}: ReadingConversationPanelProps): React.JSX.Element {
  const { theme } = useTheme();
  const urduScript = usePreferencesStore((s) => s.urduScript);

  const [view, setView] = useState<'chat' | 'history'>('chat');
  const [settings, setSettings] = useState<AiUserSettings>(DEFAULT_AI_USER_SETTINGS);
  const [language, setLanguage] = useState<AiTargetLanguage>('en');
  const [detail, setDetail] = useState<AiDetailLevel>('simple');

  const [historyEnabled, setHistoryEnabled] = useState(false);
  const [savingHistory, setSavingHistory] = useState(false);
  const [activeConv, setActiveConv] = useState<AiConversationRecord | null>(null);
  const [conversations, setConversations] = useState<AiConversationRecord[]>([]);
  const [messages, setMessages] = useState<AiMessageRecord[]>([]);
  const [activePageCtx, setActivePageCtx] = useState<ActiveOcrPageContext | null>(null);
  const [activePassageCtx, setActivePassageCtx] = useState<ActiveSelectionContext | null>(null);
  const [contextSummary, setContextSummary] = useState('');

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [phase, setPhase] = useState<StreamPhase>('connecting');
  const [activeProvider, setActiveProvider] = useState<AiProviderId>('gemini');
  const [hasNvidiaKey, setHasNvidiaKey] = useState(false);
  const [hasGeminiKey, setHasGeminiKey] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<{
    promptText: string;
    ocrCtx?: ActiveOcrPageContext | null;
    passageCtx?: ActiveSelectionContext | null;
    explainSelectionTask?: boolean;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  // Per-message answer actions state
  const [savingVaultId, setSavingVaultId] = useState<string | null>(null);
  const [savedVaultIds, setSavedVaultIds] = useState<Record<string, true>>({});
  const [notePickerTarget, setNotePickerTarget] = useState<{
    title: string;
    formattedAddition: string;
    chapterLabel: string | null;
    locatorValue: string;
  } | null>(null);
  const [shareRoomTarget, setShareRoomTarget] = useState<{
    title: string;
    body: string;
    chapterLabel: string | null;
    locatorValue: string;
    language: AiTargetLanguage;
    provenanceLabel: string;
    aiWarnings: string | null;
    knowledgeMode: boolean;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const consumedOcrRef = useRef<string | null>(null);
  const consumedSelectionRef = useRef<string | null>(null);
  const mountedBookRef = useRef<string>(bookId);
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);

  const loadBookHistoryList = useCallback(async (targetBookId: string): Promise<void> => {
    try {
      const list = await listBookConversations(targetBookId);
      if (mountedBookRef.current === targetBookId) {
        setConversations(list);
      }
    } catch {
      // Keep UI usable if local DB lookup fails
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([
      getAiUserSettings().catch(() => DEFAULT_AI_USER_SETTINGS),
      aiKeyStore.hasKey('gemini').catch(() => false),
      aiKeyStore.hasKey('nvidia').catch(() => false),
    ]).then(([loadedSettings, g, n]) => {
      if (!active) return;
      setSettings(loadedSettings);
      setLanguage(loadedSettings.defaultLanguage);
      setHasGeminiKey(g);
      setHasNvidiaKey(n);
    });
    return () => {
      active = false;
    };
  }, []);

  // Reset cleanly on book switch; restore reader-scoped in-memory snapshot if same book
  useEffect(() => {
    mountedBookRef.current = bookId;
    abortRef.current?.abort();
    consumedOcrRef.current = null;
    consumedSelectionRef.current = null;
    const snap = tempSessionRef?.current;
    const canRestore = Boolean(snap && snap.bookId === bookId);

    const t = setTimeout(() => {
      setView('chat');
      setDraft('');
      setError(null);
      setLastFailedPrompt(null);
      setNotice(null);
      setRenamingId(null);
      setRenameDraft('');
      setSavedVaultIds({});
      if (canRestore && snap) {
        setHistoryEnabled(snap.historyEnabled);
        setMessages(snap.messages);
        setContextSummary(snap.contextSummary);
        setActivePassageCtx(snap.activePassage ?? null);
        setActivePageCtx(
          snap.activePageLabel && snap.activeLocatorValue && snap.activeExtractedText
            ? {
                pageLabel: snap.activePageLabel,
                locatorValue: snap.activeLocatorValue,
                extractedText: snap.activeExtractedText,
              }
            : null
        );
        if (snap.activeConvId) {
          void listBookConversations(bookId).then((list) => {
            if (mountedBookRef.current !== bookId) return;
            setConversations(list);
            const found = list.find((c) => c.id === snap.activeConvId) ?? null;
            setActiveConv(found);
          });
          return;
        }
        setActiveConv(null);
      } else {
        setHistoryEnabled(false);
        setActiveConv(null);
        setMessages([]);
        setActivePageCtx(null);
        setActivePassageCtx(null);
        setContextSummary('');
      }
      void loadBookHistoryList(bookId);
    }, 0);
    return () => {
      clearTimeout(t);
      abortRef.current?.abort();
    };
  }, [bookId, loadBookHistoryList, tempSessionRef]);

  // Keep reader-scoped in-memory snapshot synchronized (zero DB writes)
  useEffect(() => {
    if (!tempSessionRef || mountedBookRef.current !== bookId) return;
    if (messages.length === 0 && !activeConv && !activePageCtx && !activePassageCtx) {
      if (tempSessionRef.current?.bookId === bookId) {
        tempSessionRef.current = null;
      }
      return;
    }
    tempSessionRef.current = {
      bookId,
      activeConvId: activeConv?.id ?? null,
      historyEnabled,
      messages,
      contextSummary,
      activePageLabel: activePageCtx?.pageLabel ?? null,
      activeLocatorValue: activePageCtx?.locatorValue ?? null,
      activeExtractedText: activePageCtx?.extractedText ?? null,
      activePassage: activePassageCtx,
    };
  }, [activeConv, activePageCtx, activePassageCtx, bookId, contextSummary, historyEnabled, messages, tempSessionRef]);

  const handleEnableAndSaveHistory = async (): Promise<void> => {
    if (historyEnabled || savingHistory) return;
    setSavingHistory(true);
    setError(null);
    setNotice(null);
    try {
      const firstUserMsg = messages.find((m) => m.role === 'user');
      const lastMsg = messages[messages.length - 1];
      const title = generateConversationTitle({
        bookTitle,
        pageLabel: activePageCtx?.pageLabel ?? currentPageLabel,
        firstPrompt: firstUserMsg?.content ?? null,
      });

      const created = await createAiConversation({
        bookId,
        mode: 'ocr_persistent',
        title,
        contextSummary,
        lastPageLabel: lastMsg?.pageLabel ?? activePageCtx?.pageLabel ?? currentPageLabel,
        lastLocatorValue:
          lastMsg?.locatorValue ?? activePageCtx?.locatorValue ?? currentLocatorValue,
      });

      // Flush all in-memory messages to SQLite preserving per-message page locators & excerpts
      const persisted: AiMessageRecord[] = [];
      for (const m of messages) {
        const row = await addAiMessage({
          conversationId: created.id,
          role: m.role,
          content: m.content,
          provider: m.provider,
          model: m.model,
          taskType: m.taskType,
          pageLabel: m.pageLabel,
          locatorValue: m.locatorValue,
          sourceExcerpt: m.sourceExcerpt,
        });
        persisted.push(row);
      }

      setActiveConv(created);
      setHistoryEnabled(true);
      setMessages(persisted);
      setNotice('History enabled — this conversation is now saved locally.');
      await loadBookHistoryList(bookId);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save conversation history.');
    } finally {
      setSavingHistory(false);
    }
  };

  const buildAnswerContext = (
    msg: AiMessageRecord,
    questionText: string
  ): { ctx: AiSourceContext; effectiveLang: AiTargetLanguage } => {
    const resolvedChapter = msg.pageLabel || chapterLabel || currentPageLabel;
    const resolvedLocator = msg.locatorValue || currentLocatorValue;
    const effectiveLang = inferMessageLanguage(msg.content, language);
    return {
      ctx: {
        bookId,
        bookTitle,
        bookAuthor,
        bookEdition,
        chapterLabel: resolvedChapter,
        locatorType,
        locatorValue: resolvedLocator,
        selectedText: questionText || msg.sourceExcerpt || '',
      },
      effectiveLang,
    };
  };

  const formatMessageExportBody = (params: {
    msg: AiMessageRecord;
    structured: AiStructuredAnswer | null;
    questionText: string;
  }): { body: string; effectiveLang: AiTargetLanguage; provenanceLabel: string; warnings: string | null } => {
    const { ctx, effectiveLang } = buildAnswerContext(params.msg, params.questionText);
    const provider = params.msg.provider === 'nvidia' ? 'nvidia' : 'gemini';
    const model = params.msg.model ?? 'AI';
    const provenanceLabel =
      params.structured?.kind === 'answer_reading_question'
        ? `AI READING ANSWER · ${provider.toUpperCase()} (${model})`
        : `AI EXPLANATION · ${provider.toUpperCase()} (${model})`;

    if (params.structured?.kind === 'explain_selection') {
      const syntheticResult: AiResponseResult = {
        data: params.structured.data,
        provider,
        model,
        promptVersion: '1.0',
        fromCache: false,
        usedFallback: false,
        fallbackReason: null,
        latencyMs: 0,
        timeToFirstTokenMs: null,
      };
      return {
        body: formatExplanationForNote({
          context: ctx,
          result: syntheticResult,
        }),
        effectiveLang,
        provenanceLabel,
        warnings: params.structured.data.uncertainty_note ?? null,
      };
    }

    if (params.structured?.kind === 'answer_reading_question') {
      const qCtx: AiQuestionContext = {
        bookId,
        bookTitle,
        bookAuthor,
        bookEdition,
        chapterLabel: ctx.chapterLabel,
        locatorType,
        locatorValue: ctx.locatorValue,
        selectedPassage: params.msg.sourceExcerpt || activePassageCtx?.selectedText || null,
      };
      return {
        body: formatReadingQuestionForNote({
          context: qCtx,
          question: params.questionText,
          data: params.structured.data,
          provider,
          model,
        }),
        effectiveLang,
        provenanceLabel,
        warnings: params.structured.data.uncertainty_note ?? null,
      };
    }

    const sourceParts = [
      bookTitle,
      bookEdition ?? undefined,
      ctx.chapterLabel ?? undefined,
      locatorType === 'pdf_page' || locatorType === 'physical_page'
        ? `Page ${ctx.locatorValue}`
        : ctx.locatorValue,
    ].filter((s): s is string => Boolean(s));
    const lines = [
      '### AI Study Answer',
      `**Source:** ${sourceParts.join(' · ')}`,
      `**Model:** ${provider === 'nvidia' ? 'NVIDIA' : 'Gemini'} · ${model}`,
      ...(params.questionText ? ['', `**Question:** ${params.questionText}`] : []),
      '',
      params.msg.content,
    ];
    return {
      body: lines.join('\n'),
      effectiveLang,
      provenanceLabel,
      warnings: null,
    };
  };

  const handleSaveMessageToVault = async (params: {
    msg: AiMessageRecord;
    structured: AiStructuredAnswer | null;
    questionText: string;
  }): Promise<void> => {
    if (savingVaultId || savedVaultIds[params.msg.id]) return;
    setSavingVaultId(params.msg.id);
    setNotice(null);
    setError(null);
    try {
      const { ctx, effectiveLang } = buildAnswerContext(params.msg, params.questionText);
      const formatted = formatMessageExportBody(params);
      const provider: AiProviderId = params.msg.provider === 'nvidia' ? 'nvidia' : 'gemini';
      const model = params.msg.model ?? 'AI';

      let sourceId: string = params.msg.id;
      if (params.structured?.kind === 'explain_selection') {
        const saved = await saveExplanationPrivately({
          bookId,
          bookTitle,
          bookEdition,
          chapterLabel: ctx.chapterLabel,
          locatorType,
          locatorValue: ctx.locatorValue,
          selectedText: params.questionText || params.msg.sourceExcerpt || bookTitle,
          explanation: params.structured.data,
          language: effectiveLang,
          provider,
          model,
        });
        sourceId = saved.id;
      }

      const topicTags =
        params.structured?.data.important_terms.slice(0, 4).map((t) => t.term) ?? [];

      await saveKnowledgeItem({
        id: `chat-vault-${params.msg.id}`,
        sourceType: 'explanation',
        sourceId,
        bookId,
        bookTitle,
        chapterLabel: ctx.chapterLabel,
        locatorType,
        locatorValue: ctx.locatorValue,
        title: ctx.chapterLabel ? `${bookTitle} · ${ctx.chapterLabel}` : bookTitle,
        body: formatted.body,
        topicTags,
        language: effectiveLang,
        provenanceLabel: formatted.provenanceLabel,
      });

      setSavedVaultIds((prev) => ({ ...prev, [params.msg.id]: true }));
      setNotice('Saved privately to your Knowledge Vault.');
    } catch {
      setError('Could not save this answer to your Knowledge Vault.');
    } finally {
      setSavingVaultId(null);
    }
  };

  const sendMessage = useCallback(
    async (params: {
      promptText: string;
      ocrCtx?: ActiveOcrPageContext | null;
      passageCtx?: ActiveSelectionContext | null;
      explainSelectionTask?: boolean;
      preferredProvider?: AiProviderId;
      /** True when retrying an already-appended failed user message */
      isRetry?: boolean;
    }) => {
      const question = params.promptText.trim();
      if (!question || sending) return;

      const effPassage =
        params.passageCtx !== undefined ? params.passageCtx : activePassageCtx;
      const effPage = params.ocrCtx !== undefined ? params.ocrCtx : activePageCtx;
      const pageLabel = effPassage?.chapterLabel || effPage?.pageLabel || currentPageLabel;
      const locatorValue = effPassage?.locatorValue || effPage?.locatorValue || currentLocatorValue;
      const effLocatorType = effPassage?.locatorType || locatorType;
      const sourceMeta = formatMessageSourceMeta({
        bookTitle,
        bookEdition,
        chapterLabel: effPassage?.chapterLabel || chapterLabel,
        pageLabel,
      });
      const excerpt = buildCompactSourceExcerpt(
        effPassage?.selectedText || effPage?.extractedText
      );
      const shouldPersist = shouldPersistConversationAutomatically('ocr_persistent', historyEnabled);
      const taskType = params.explainSelectionTask && effPassage ? 'explain_selection' : 'reading_followup';

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      requestSeqRef.current += 1;
      const mySeq = requestSeqRef.current;

      setSending(true);
      setPhase('connecting');
      setActiveProvider(params.preferredProvider ?? 'gemini');
      setError(null);
      setLastFailedPrompt(null);
      setNotice(null);
      setView('chat');

      const requestBookId = bookId;
      try {
        let conv = activeConv && activeConv.bookId === requestBookId ? activeConv : null;
        let updatedHistory = messages;

        if (!params.isRetry) {
          let userMsg: AiMessageRecord;
          if (shouldPersist) {
            if (!conv) {
              conv = await createAiConversation({
                bookId: requestBookId,
                mode: 'ocr_persistent',
                title: generateConversationTitle({
                  bookTitle,
                  pageLabel,
                  firstPrompt: question,
                }),
                contextSummary,
                lastPageLabel: sourceMeta || pageLabel,
                lastLocatorValue: locatorValue,
              });
              setActiveConv(conv);
            }
            userMsg = await addAiMessage({
              conversationId: conv.id,
              role: 'user',
              content: question,
              taskType,
              pageLabel: sourceMeta || pageLabel,
              locatorValue,
              sourceExcerpt: excerpt,
            });
          } else {
            // Temporary mode: strictly in-memory — ZERO database records created
            userMsg = {
              id: `temp-u-${Date.now()}-${mySeq}`,
              conversationId: 'temporary',
              ownerId: 'local-guest',
              role: 'user',
              content: question,
              provider: null,
              model: null,
              taskType,
              pageLabel: sourceMeta || pageLabel,
              locatorValue,
              sourceExcerpt: excerpt,
              createdAt: new Date().toISOString(),
            };
          }

          updatedHistory = [...messages, userMsg];
          setMessages(updatedHistory);
          setDraft('');
        }

        // Prior turns only — current question goes into `followUpQuestion`
        const priorMessages =
          updatedHistory.length > 0 && updatedHistory[updatedHistory.length - 1]?.role === 'user'
            ? updatedHistory.slice(0, -1)
            : updatedHistory;

        const bounded = buildBoundedConversationContext({
          existingSummary: conv?.contextSummary ?? contextSummary,
          messages: priorMessages,
        });

        // Dedicated Spec §7.5 task routing:
        // - Selected passage Explain (`explainSelectionTask === true` with pinned passage)
        //   -> `sharedAiRouter.explain()` (`ExplainSelectionV1`).
        // - General reading questions & contextual follow-ups
        //   -> `sharedAiRouter.answerReadingQuestion()` (`AnswerReadingQuestionV1`).
        let serialized: string;
        let usedProvider: AiProviderId;
        let usedModel: string;
        let usedFallback: boolean;
        let fallbackReason: string | null;

        if (taskType === 'explain_selection' && effPassage) {
          const sourceContext: AiSourceContext = {
            bookId: requestBookId,
            bookTitle,
            bookAuthor,
            bookEdition,
            chapterLabel: sourceMeta || chapterLabel || pageLabel,
            locatorType: effLocatorType,
            locatorValue,
            selectedText: effPassage.selectedText,
            beforeText: effPassage.beforeText,
            afterText: effPassage.afterText,
          };

          const routed = await sharedAiRouter.explain({
            requestId: `reading_chat:${Date.now()}:${mySeq}`,
            scopeKey: `reading_chat:${requestBookId}`,
            task: 'explain_selection',
            context: sourceContext,
            language,
            detail,
            settings,
            history: bounded.recentTurns,
            contextSummary: bounded.contextSummary,
            preferredProvider: params.preferredProvider,
            enableStreaming: true,
            signal: controller.signal,
            onPhase: (nextPhase, provider) => {
              if (requestSeqRef.current === mySeq && !controller.signal.aborted) {
                setPhase(nextPhase);
                setActiveProvider(provider);
              }
            },
          });
          serialized = serializeStructuredExplanation(routed.data);
          usedProvider = routed.provider;
          usedModel = routed.model;
          usedFallback = routed.usedFallback;
          fallbackReason = routed.fallbackReason;
        } else {
          const questionContext: AiQuestionContext = {
            bookId: requestBookId,
            bookTitle,
            bookAuthor,
            bookEdition,
            chapterLabel: sourceMeta || chapterLabel || pageLabel,
            locatorType: effLocatorType,
            locatorValue,
            selectedPassage: effPassage?.selectedText ?? effPage?.extractedText ?? null,
            beforeText: effPassage?.beforeText,
            afterText: effPassage?.afterText,
          };

          const routed = await sharedAiRouter.answerReadingQuestion({
            requestId: `reading_chat:${Date.now()}:${mySeq}`,
            scopeKey: `reading_chat:${requestBookId}`,
            question,
            context: questionContext,
            language,
            detail,
            settings,
            history: bounded.recentTurns,
            contextSummary: bounded.contextSummary,
            preferredProvider: params.preferredProvider,
            enableStreaming: true,
            signal: controller.signal,
            onPhase: (nextPhase, provider) => {
              if (requestSeqRef.current === mySeq && !controller.signal.aborted) {
                setPhase(nextPhase);
                setActiveProvider(provider);
              }
            },
          });
          serialized = serializeReadingQuestionAnswer(routed.data);
          usedProvider = routed.provider;
          usedModel = routed.model;
          usedFallback = routed.usedFallback;
          fallbackReason = routed.fallbackReason;
        }

        if (
          controller.signal.aborted ||
          requestSeqRef.current !== mySeq ||
          mountedBookRef.current !== requestBookId
        ) {
          return;
        }

        const assistantMsg: AiMessageRecord =
          shouldPersist && conv
            ? await addAiMessage({
                conversationId: conv.id,
                role: 'assistant',
                content: serialized,
                provider: usedProvider,
                model: usedModel,
                taskType,
                pageLabel: sourceMeta || pageLabel,
                locatorValue,
                sourceExcerpt: excerpt,
              })
            : {
                id: `temp-a-${Date.now()}-${mySeq}`,
                conversationId: 'temporary',
                ownerId: 'local-guest',
                role: 'assistant',
                content: serialized,
                provider: usedProvider,
                model: usedModel,
                taskType,
                pageLabel: sourceMeta || pageLabel,
                locatorValue,
                sourceExcerpt: excerpt,
                createdAt: new Date().toISOString(),
              };

        setMessages((prev) => [...prev, assistantMsg]);
        if (usedFallback && fallbackReason) {
          setNotice(fallbackReason);
        }

        if (bounded.prunedCount > 0) {
          setContextSummary(bounded.contextSummary);
          if (shouldPersist && conv) {
            await updateAiConversationContext({
              conversationId: conv.id,
              contextSummary: bounded.contextSummary,
              lastPageLabel: sourceMeta || pageLabel,
              lastLocatorValue: locatorValue,
            });
            setActiveConv((prev) =>
              prev ? { ...prev, contextSummary: bounded.contextSummary } : prev
            );
          }
        }

        if (shouldPersist) {
          await loadBookHistoryList(requestBookId);
        }
        setTimeout(() => {
          scrollRef.current?.scrollToEnd({ animated: true });
        }, 60);
      } catch (err: unknown) {
        if (controller.signal.aborted || requestSeqRef.current !== mySeq) return;
        if (err instanceof AiProviderError && err.kind === 'cancelled') return;
        setLastFailedPrompt({
          promptText: question,
          ocrCtx: effPage,
          passageCtx: effPassage,
          explainSelectionTask: params.explainSelectionTask,
        });
        setError(
          err instanceof Error
            ? err.message
            : 'Could not send message. Your conversation state is preserved — tap Retry.'
        );
      } finally {
        if (requestSeqRef.current === mySeq) {
          setSending(false);
        }
      }
    },
    [
      activeConv,
      activePageCtx,
      activePassageCtx,
      bookAuthor,
      bookEdition,
      bookId,
      bookTitle,
      chapterLabel,
      contextSummary,
      currentLocatorValue,
      currentPageLabel,
      detail,
      historyEnabled,
      language,
      loadBookHistoryList,
      locatorType,
      messages,
      sending,
      settings,
    ]
  );

  const handleCancelSending = (): void => {
    abortRef.current?.abort();
    requestSeqRef.current += 1;
    setSending(false);
  };

  // When a new OCR page arrives -> continue the active chat (temporary or saved) without creating another chat
  useEffect(() => {
    if (!incomingOcrPage) return;
    const key = `${bookId}:${incomingOcrPage.locatorValue}:${incomingOcrPage.extractedText.slice(0, 64)}`;
    if (consumedOcrRef.current === key) return;
    consumedOcrRef.current = key;
    const t = setTimeout(() => {
      setActivePassageCtx(null);
      setActivePageCtx(incomingOcrPage);
      onIncomingOcrConsumed?.();
      void sendMessage({
        promptText: `Explain ${incomingOcrPage.pageLabel} based on the extracted OCR text.`,
        ocrCtx: incomingOcrPage,
        passageCtx: null,
      });
    }, 0);
    return () => clearTimeout(t);
  }, [bookId, incomingOcrPage, onIncomingOcrConsumed, sendMessage]);

  // When selected PDF/EPUB text is sent via Explain -> pin it as active passage context
  // and immediately explain it inside Reading Chat (follow-ups inherit it until cleared).
  useEffect(() => {
    if (!incomingSelection) return;
    const key = `${bookId}:${incomingSelection.locatorValue}:${incomingSelection.selectedText.slice(0, 96)}`;
    if (consumedSelectionRef.current === key) return;
    consumedSelectionRef.current = key;
    const preview =
      incomingSelection.selectedText.length > 180
        ? `${incomingSelection.selectedText.slice(0, 177).trimEnd()}…`
        : incomingSelection.selectedText;
    const t = setTimeout(() => {
      setActivePageCtx(null);
      setActivePassageCtx(incomingSelection);
      onIncomingSelectionConsumed?.();
      void sendMessage({
        promptText: `Explain this selected passage:\n“${preview}”`,
        ocrCtx: null,
        passageCtx: incomingSelection,
        explainSelectionTask: true,
      });
    }, 0);
    return () => clearTimeout(t);
  }, [bookId, incomingSelection, onIncomingSelectionConsumed, sendMessage]);

  const handleStartNewConversation = (): void => {
    abortRef.current?.abort();
    requestSeqRef.current += 1;
    consumedOcrRef.current = null;
    consumedSelectionRef.current = null;
    if (tempSessionRef && tempSessionRef.current?.bookId === bookId) {
      tempSessionRef.current = null;
    }
    setSending(false);
    setLastFailedPrompt(null);
    setHistoryEnabled(false);
    setActiveConv(null);
    setActivePageCtx(null);
    setActivePassageCtx(null);
    setContextSummary('');
    setMessages([]);
    setDraft('');
    setError(null);
    setNotice(null);
    setSavedVaultIds({});
    setView('chat');
  };

  const handleSelectConversation = async (conv: AiConversationRecord): Promise<void> => {
    if (conv.bookId !== bookId) return;
    abortRef.current?.abort();
    setSending(false);
    setActiveConv(conv);
    setHistoryEnabled(true);
    setActivePageCtx(null);
    setContextSummary(conv.contextSummary);
    setView('chat');
    setError(null);
    setNotice(null);
    const msgs = await listAiMessages(conv.id);
    setMessages(msgs);
  };

  const handleDeleteConversation = (conv: AiConversationRecord): void => {
    Alert.alert('Delete Conversation?', `Remove “${conv.title}” from chat history?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            await deleteAiConversation(conv.id);
            if (activeConv?.id === conv.id) {
              setActiveConv(null);
              setHistoryEnabled(false);
              setActivePageCtx(null);
              setContextSummary('');
              setMessages([]);
            }
            await loadBookHistoryList(bookId);
          })();
        },
      },
    ]);
  };

  const handleSaveRename = async (id: string): Promise<void> => {
    const trimmed = renameDraft.trim();
    if (!trimmed) return;
    await renameAiConversation(id, trimmed);
    setRenamingId(null);
    setRenameDraft('');
    if (activeConv?.id === id) {
      setActiveConv((prev) => (prev ? { ...prev, title: trimmed } : prev));
    }
    await loadBookHistoryList(bookId);
  };

  const findPrecedingUserQuestion = (index: number): string => {
    for (let i = index - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === 'user') {
        return messages[i]!.content;
      }
    }
    return '';
  };

  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
          borderTopWidth: presentation === 'phone_sheet' ? 1 : 0,
          borderStartWidth: presentation === 'tablet_pane' ? 1 : 0,
        },
      ]}
    >
      {/* Compact header */}
      <View style={[styles.header, { borderBottomColor: theme.colors.border }]}>
        <View style={{ flex: 1 }}>
          <AppText variant="label" numberOfLines={1}>
            {activeConv ? activeConv.title : 'Reading Chat (Temporary)'}
          </AppText>
          <AppText variant="caption" tone="muted" numberOfLines={1}>
            {historyEnabled ? 'History saved' : 'Not saved yet'} ·{' '}
            {activePageCtx?.pageLabel ?? currentPageLabel}
          </AppText>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            historyEnabled ? 'Conversation history enabled' : 'Save chat and enable history'
          }
          disabled={historyEnabled || savingHistory}
          onPress={() => void handleEnableAndSaveHistory()}
          style={[
            styles.savePill,
            {
              borderColor: historyEnabled ? theme.colors.accent : theme.colors.borderStrong,
              backgroundColor: historyEnabled
                ? theme.colors.accentSubtle
                : theme.colors.surfaceSubtle,
              borderRadius: theme.radii.sm,
            },
          ]}
        >
          {historyEnabled ? (
            <Check size={13} color={theme.colors.accent} strokeWidth={2} />
          ) : (
            <BookmarkPlus size={13} color={theme.colors.accent} strokeWidth={1.75} />
          )}
          <AppText variant="caption" tone="accent">
            {historyEnabled ? 'Saved' : savingHistory ? 'Saving…' : 'Save Chat'}
          </AppText>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Toggle reading chat history"
          onPress={() => setView((v) => (v === 'chat' ? 'history' : 'chat'))}
          style={styles.iconBtn}
        >
          <History
            size={17}
            color={view === 'history' ? theme.colors.highlight : theme.colors.accent}
            strokeWidth={1.75}
          />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Start new temporary conversation"
          onPress={handleStartNewConversation}
          style={styles.iconBtn}
        >
          <Plus size={18} color={theme.colors.accent} strokeWidth={1.75} />
        </Pressable>
        {onToggleExpand ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={expanded ? 'Compact chat sheet' : 'Expand chat full screen'}
            onPress={onToggleExpand}
            style={styles.iconBtn}
          >
            {expanded ? (
              <Minimize2 size={16} color={theme.colors.textSecondary} strokeWidth={1.75} />
            ) : (
              <Maximize2 size={16} color={theme.colors.textSecondary} strokeWidth={1.75} />
            )}
          </Pressable>
        ) : null}
        {onClose ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close reading chat"
            onPress={onClose}
            style={styles.iconBtn}
          >
            <X size={18} color={theme.colors.textSecondary} strokeWidth={1.75} />
          </Pressable>
        ) : null}
      </View>

      {notice ? (
        <View
          style={{
            backgroundColor: theme.colors.accentSubtle,
            paddingHorizontal: 10,
            paddingVertical: 5,
            borderBottomWidth: 1,
            borderBottomColor: theme.colors.border,
          }}
        >
          <AppText variant="caption" tone="accent">
            {notice}
          </AppText>
        </View>
      ) : null}

      {view === 'history' ? (
        <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.sm }}>
          <AppText variant="caption" tone="muted">
            Explicitly saved conversations for {bookTitle}
          </AppText>
          {conversations.length === 0 ? (
            <AppText variant="bodySmall" tone="muted">
              No saved conversations yet. Chats are temporary until you tap Save Chat.
            </AppText>
          ) : (
            conversations.map((conv) => (
              <View
                key={conv.id}
                style={[
                  styles.historyCard,
                  {
                    backgroundColor: theme.colors.surfaceSubtle,
                    borderColor:
                      activeConv?.id === conv.id ? theme.colors.accent : theme.colors.border,
                    borderRadius: theme.radii.md,
                  },
                ]}
              >
                {renamingId === conv.id ? (
                  <View style={{ gap: 6 }}>
                    <TextInput
                      value={renameDraft}
                      onChangeText={setRenameDraft}
                      style={[
                        styles.input,
                        {
                          borderColor: theme.colors.borderStrong,
                          backgroundColor: theme.colors.surfaceElevated,
                          color: theme.colors.textPrimary,
                          borderRadius: theme.radii.sm,
                        },
                      ]}
                    />
                    <View style={styles.row}>
                      <AppButton label="Save" onPress={() => void handleSaveRename(conv.id)} />
                      <AppButton
                        label="Cancel"
                        variant="ghost"
                        onPress={() => setRenamingId(null)}
                      />
                    </View>
                  </View>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => void handleSelectConversation(conv)}
                    style={{ gap: 4 }}
                  >
                    <AppText variant="label">{conv.title}</AppText>
                    <AppText variant="caption" tone="muted">
                      {conv.lastPageLabel ? `${conv.lastPageLabel} · ` : ''}
                      {new Date(conv.updatedAt).toLocaleDateString()}
                    </AppText>
                    <View style={[styles.row, { marginTop: 4 }]}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Rename ${conv.title}`}
                        onPress={() => {
                          setRenamingId(conv.id);
                          setRenameDraft(conv.title);
                        }}
                        style={styles.miniAction}
                      >
                        <Pencil size={13} color={theme.colors.textSecondary} strokeWidth={1.75} />
                        <AppText variant="caption" tone="secondary">
                          Rename
                        </AppText>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Delete ${conv.title}`}
                        onPress={() => handleDeleteConversation(conv)}
                        style={styles.miniAction}
                      >
                        <Trash2 size={13} color={theme.colors.danger} strokeWidth={1.75} />
                        <AppText variant="caption" tone="danger">
                          Delete
                        </AppText>
                      </Pressable>
                    </View>
                  </Pressable>
                )}
              </View>
            ))
          )}
        </ScrollView>
      ) : (
        <>
          {/* Compact language & detail controls matching ExplainSheet */}
          <View style={[styles.controlStrip, { borderBottomColor: theme.colors.border }]}>
            {(['en', 'ur'] as AiTargetLanguage[]).map((lang) => (
              <Pressable
                key={lang}
                accessibilityRole="button"
                accessibilityLabel={`Reply in ${lang === 'en' ? 'English' : 'Urdu'}`}
                onPress={() => setLanguage(lang)}
                style={[
                  styles.smallChip,
                  {
                    borderColor:
                      language === lang ? theme.colors.accent : theme.colors.border,
                    backgroundColor:
                      language === lang ? theme.colors.accentSubtle : theme.colors.surfaceSubtle,
                    borderRadius: theme.radii.sm,
                  },
                ]}
              >
                <AppText variant="caption" tone={language === lang ? 'accent' : 'secondary'}>
                  {lang === 'en' ? 'EN' : 'اُردو'}
                </AppText>
              </Pressable>
            ))}
            {DETAIL_OPTIONS.map((opt) => (
              <Pressable
                key={opt.key}
                accessibilityRole="button"
                accessibilityLabel={`Detail level: ${opt.label}`}
                onPress={() => setDetail(opt.key)}
                style={[
                  styles.smallChip,
                  {
                    borderColor:
                      detail === opt.key ? theme.colors.accent : theme.colors.border,
                    backgroundColor:
                      detail === opt.key ? theme.colors.accentSubtle : theme.colors.surface,
                    borderRadius: theme.radii.sm,
                  },
                ]}
              >
                <AppText variant="caption" tone={detail === opt.key ? 'accent' : 'secondary'}>
                  {opt.label}
                </AppText>
              </Pressable>
            ))}
          </View>

          {activePassageCtx ? (
            <View
              style={[
                styles.activePassageBar,
                {
                  borderBottomColor: theme.colors.border,
                  backgroundColor: theme.colors.surfaceSubtle,
                },
              ]}
            >
              <View style={[styles.ruleBlock, { borderStartColor: theme.colors.highlight, flex: 1 }]}>
                <AppText variant="caption" tone="highlight" numberOfLines={1}>
                  ACTIVE PASSAGE · {activePassageCtx.chapterLabel}
                </AppText>
                <AppText variant="caption" tone="secondary" numberOfLines={2}>
                  “{activePassageCtx.selectedText}”
                </AppText>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear active passage context"
                onPress={() => {
                  setActivePassageCtx(null);
                  consumedSelectionRef.current = null;
                }}
                style={styles.clearPassageBtn}
              >
                <AppText variant="caption" tone="accent">
                  Clear
                </AppText>
              </Pressable>
            </View>
          ) : null}

          <ScrollView
            ref={scrollRef}
            style={{ flex: 1 }}
            contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.sm }}
            keyboardShouldPersistTaps="handled"
          >
            {messages.length === 0 ? (
              <View style={[styles.ruleBlock, { borderStartColor: theme.colors.accent, gap: 4 }]}>
                <AppText variant="caption" tone="accent">
                  STRUCTURED READING CHAT
                </AppText>
                <AppText variant="caption" tone="muted">
                  Ask any question about {bookTitle} — no text selection required. Answers follow
                  Iqra&apos;s structured study format with meaning, explanation, terms, source notes
                  and uncertainty labels. Temporary until you tap Save Chat.
                </AppText>
              </View>
            ) : (
              messages.map((m, idx) => {
                if (m.role === 'user') {
                  return (
                    <View
                      key={m.id}
                      style={[
                        styles.bubble,
                        {
                          backgroundColor: theme.colors.accentSubtle,
                          borderColor: theme.colors.border,
                          borderRadius: theme.radii.md,
                        },
                      ]}
                    >
                      <AppText variant="caption" tone="accent">
                        YOU{m.pageLabel ? ` · ${m.pageLabel}` : ''}
                      </AppText>
                      <AppText variant="bodySmall">{m.content}</AppText>
                    </View>
                  );
                }

                const structured = tryParseStructuredAnswer(m.content);
                const questionText = findPrecedingUserQuestion(idx);
                const readableText = structured
                  ? formatStructuredAnswerPlainText(structured.data)
                  : m.content;
                const msgLang = inferMessageLanguage(readableText, language);

                return (
                  <View
                    key={m.id}
                    style={[
                      styles.bubble,
                      {
                        backgroundColor: theme.colors.surfaceSubtle,
                        borderColor: theme.colors.border,
                        borderRadius: theme.radii.md,
                        gap: theme.spacing.sm,
                      },
                    ]}
                  >
                    {structured ? (
                      <StructuredExplanationView
                        data={structured.kind === 'explain_selection' ? structured.data : undefined}
                        questionData={
                          structured.kind === 'answer_reading_question'
                            ? structured.data
                            : undefined
                        }
                        language={msgLang}
                        urduScript={urduScript}
                        provider={m.provider}
                        model={m.model}
                        sourceMeta={m.pageLabel}
                        followUpDisabled={sending}
                        onSelectFollowUp={(q) => void sendMessage({ promptText: q })}
                      />
                    ) : (
                      <>
                        <AppText variant="caption" tone="highlight">
                          {`${m.provider === 'nvidia' ? 'NVIDIA' : 'GEMINI'} · ${m.model ?? 'AI'}`}
                          {m.pageLabel ? ` · ${m.pageLabel}` : ''}
                        </AppText>
                        <AppText variant="bodySmall" language={msgLang} urduScript={urduScript}>
                          {m.content}
                        </AppText>
                      </>
                    )}

                    <TtsControls text={readableText} language={msgLang} />

                    <AnswerActionsBar
                      compact
                      savingVault={savingVaultId === m.id}
                      savedToVault={Boolean(savedVaultIds[m.id])}
                      onSaveToNotes={() => {
                        const formatted = formatMessageExportBody({
                          msg: m,
                          structured,
                          questionText,
                        });
                        setNotePickerTarget({
                          title: m.pageLabel || `${bookTitle} · Reading Chat Note`,
                          formattedAddition: formatted.body,
                          chapterLabel: m.pageLabel || chapterLabel || currentPageLabel,
                          locatorValue: m.locatorValue || currentLocatorValue,
                        });
                      }}
                      onSaveToVault={() =>
                        void handleSaveMessageToVault({
                          msg: m,
                          structured,
                          questionText,
                        })
                      }
                      onShareWithRoom={() => {
                        const formatted = formatMessageExportBody({
                          msg: m,
                          structured,
                          questionText,
                        });
                        setShareRoomTarget({
                          title: m.pageLabel || `${bookTitle} · AI Explanation`,
                          body: formatted.body,
                          chapterLabel: m.pageLabel || chapterLabel || currentPageLabel,
                          locatorValue: m.locatorValue || currentLocatorValue,
                          language: formatted.effectiveLang,
                          provenanceLabel: formatted.provenanceLabel,
                          aiWarnings: formatted.warnings,
                          knowledgeMode: false,
                        });
                      }}
                      onShareWithRoomKnowledge={() => {
                        const formatted = formatMessageExportBody({
                          msg: m,
                          structured,
                          questionText,
                        });
                        setShareRoomTarget({
                          title: m.pageLabel || `${bookTitle} · AI Explanation`,
                          body: formatted.body,
                          chapterLabel: m.pageLabel || chapterLabel || currentPageLabel,
                          locatorValue: m.locatorValue || currentLocatorValue,
                          language: formatted.effectiveLang,
                          provenanceLabel: formatted.provenanceLabel,
                          aiWarnings: formatted.warnings,
                          knowledgeMode: true,
                        });
                      }}
                    />
                  </View>
                );
              })
            )}

            {sending ? (
              <View
                style={[
                  styles.bubble,
                  {
                    backgroundColor: theme.colors.surfaceSubtle,
                    borderColor: theme.colors.border,
                    borderRadius: theme.radii.md,
                  },
                ]}
              >
                <View style={[styles.row, { justifyContent: 'space-between' }]}>
                  <View style={styles.row}>
                    <ActivityIndicator size="small" color={theme.colors.accent} />
                    <AppText variant="caption" tone="muted">
                      {phase === 'receiving'
                        ? `Receiving structured answer from ${activeProvider === 'nvidia' ? 'NVIDIA' : 'Gemini'}…`
                        : phase === 'validating'
                          ? 'Validating response integrity…'
                          : `Connecting to ${activeProvider === 'nvidia' ? 'NVIDIA' : 'Gemini'}…`}
                    </AppText>
                  </View>
                  <AppButton label="Cancel" variant="ghost" onPress={handleCancelSending} />
                </View>
              </View>
            ) : null}

            {error ? (
              <View style={[styles.ruleBlock, { borderStartColor: theme.colors.danger, gap: 6 }]}>
                <AppText variant="caption" tone="danger">
                  {error}
                </AppText>
                {lastFailedPrompt ? (
                  <View style={styles.row}>
                    <AppButton
                      label="Retry"
                      variant="secondary"
                      onPress={() =>
                        void sendMessage({
                          promptText: lastFailedPrompt.promptText,
                          ocrCtx: lastFailedPrompt.ocrCtx,
                          passageCtx: lastFailedPrompt.passageCtx,
                          explainSelectionTask: lastFailedPrompt.explainSelectionTask,
                          isRetry: true,
                        })
                      }
                    />
                    {(activeProvider === 'gemini' ? hasNvidiaKey : hasGeminiKey) ? (
                      <AppButton
                        label={`Switch to ${activeProvider === 'gemini' ? 'NVIDIA' : 'Gemini'}`}
                        variant="ghost"
                        onPress={() =>
                          void sendMessage({
                            promptText: lastFailedPrompt.promptText,
                            ocrCtx: lastFailedPrompt.ocrCtx,
                            passageCtx: lastFailedPrompt.passageCtx,
                            explainSelectionTask: lastFailedPrompt.explainSelectionTask,
                            preferredProvider: activeProvider === 'gemini' ? 'nvidia' : 'gemini',
                            isRetry: true,
                          })
                        }
                      />
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : null}
          </ScrollView>

          <View style={[styles.composerRow, { borderTopColor: theme.colors.border }]}>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder={`Ask about ${activePageCtx?.pageLabel ?? currentPageLabel}…`}
              placeholderTextColor={theme.colors.textMuted}
              multiline
              style={[
                styles.input,
                {
                  flex: 1,
                  borderColor: theme.colors.borderStrong,
                  backgroundColor: theme.colors.surfaceElevated,
                  color: theme.colors.textPrimary,
                  borderRadius: theme.radii.md,
                },
              ]}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Send reading chat message"
              disabled={!draft.trim() || sending}
              onPress={() => void sendMessage({ promptText: draft })}
              style={[
                styles.sendBtn,
                {
                  backgroundColor: theme.colors.accent,
                  borderRadius: theme.radii.md,
                  opacity: !draft.trim() || sending ? 0.5 : 1,
                },
              ]}
            >
              <Send size={16} color={theme.colors.onAccent} strokeWidth={1.75} />
            </Pressable>
          </View>
        </>
      )}

      {notePickerTarget ? (
        <SaveToNoteModal
          visible
          currentBookId={bookId}
          currentBookTitle={bookTitle}
          locatorType={locatorType}
          locatorValue={notePickerTarget.locatorValue}
          chapterLabel={notePickerTarget.chapterLabel}
          defaultNewTitle={notePickerTarget.title}
          formattedAddition={notePickerTarget.formattedAddition}
          onClose={() => setNotePickerTarget(null)}
          onSaved={(msg, updatedCurrentBook) => {
            setNotice(msg);
            if (updatedCurrentBook) {
              onNotesChanged?.();
            }
          }}
        />
      ) : null}

      {shareRoomTarget ? (
        <ShareToRoomModal
          visible
          itemType="ai_explanation"
          title={shareRoomTarget.title}
          body={shareRoomTarget.body}
          bookTitle={bookTitle}
          bookEdition={bookEdition}
          chapterLabel={shareRoomTarget.chapterLabel}
          locatorType={locatorType}
          locatorValue={shareRoomTarget.locatorValue}
          language={shareRoomTarget.language}
          provenanceLabel={shareRoomTarget.provenanceLabel}
          aiWarnings={shareRoomTarget.aiWarnings}
          knowledgeMode={shareRoomTarget.knowledgeMode}
          allowItemTypeSelection={shareRoomTarget.knowledgeMode}
          onClose={() => setShareRoomTarget(null)}
          onShared={(msg) => setNotice(msg)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    paddingHorizontal: 10,
    minHeight: 48,
    gap: 4,
  },
  savePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 32,
    paddingHorizontal: 8,
    borderWidth: 1,
  },
  iconBtn: {
    minWidth: 36,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  controlStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: 1,
  },
  smallChip: {
    minHeight: 30,
    paddingHorizontal: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activePassageBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderBottomWidth: 1,
  },
  clearPassageBtn: {
    minHeight: 32,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyCard: {
    borderWidth: 1,
    padding: 10,
  },
  bubble: {
    borderWidth: 1,
    padding: 10,
    gap: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  miniAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  ruleBlock: {
    borderStartWidth: 3,
    paddingStart: 10,
  },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    padding: 10,
    borderTopWidth: 1,
  },
  input: {
    minHeight: 42,
    maxHeight: 96,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
  },
  sendBtn: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
