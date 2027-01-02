import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import {
  ArrowLeft,
  BookOpen,
  Bookmark,
  Camera,
  ChevronLeft,
  ChevronRight,
  Copy,
  FilePlus2,
  Highlighter,
  MessageSquareText,
  Mic,
  Minus,
  NotebookPen,
  PanelRight,
  Plus,
  Sparkles,
  Type,
  X,
} from 'lucide-react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { SkeletonBlock } from '@/components/SkeletonBlock';
import { Surface } from '@/components/Surface';
import {
  addBookmark,
  addHighlight,
  addNote,
  getBookById,
  listBookmarks,
  listHighlights,
  listNotes,
  listReadingSessions,
  recordReadingSession,
  removeBookmark,
  removeHighlight,
  removeNote,
  updateNote,
  upsertReadingProgress,
  type ReadingSessionRecord,
} from '@/data/sqlite/repositories';
import type {
  BookmarkRecord,
  BookWithProgress,
  HighlightRecord,
  HighlightRect,
  NoteRecord,
} from '@/domain/models';
import {
  buildEpubCfi,
  parseEpubCfi,
  parseEpubFromBase64,
  type ParsedEpub,
} from '@/features/reader/epubParser';
import {
  buildEpubChapterHtml,
  buildOfflinePdfShellHtml,
  getPaperColors,
} from '@/features/reader/readerHtml';
import { ReaderSettingsModal } from '@/features/reader/ReaderSettingsModal';
import { StudyInspectorPanel } from '@/features/reader/StudyInspectorPanel';
import { ExplainSheet } from '@/features/ai/ExplainSheet';
import {
  ReadingConversationPanel,
  type ActiveOcrPageContext,
  type ActiveSelectionContext,
} from '@/features/ai/ReadingConversationPanel';
import type { TempReadingSessionSnapshot } from '@/features/ai/conversationEngine';
import type { AiSourceContext } from '@/features/ai/types';
import { SaveToNoteModal } from '@/features/voice/SaveToNoteModal';
import { VoiceComposer } from '@/features/voice/VoiceComposer';
import { OcrCaptureModal } from '@/features/ocr/OcrCaptureModal';
import { logDebug } from '@/core/logger';
import {
  closeNativePdf,
  isNativePdfRendererAvailable,
  openNativePdf,
  renderNativePdfPage,
  renderNativePdfPageBase64,
} from '../../../modules/iqra-installer/src';
import { perf } from '@/core/perf';
import { formatFileSize, readLocalBookBase64 } from '@/services/bookStorage';
import { loadEpubFontFaceCss, loadOfflinePdfJsScript } from '@/services/offlineAssets';
import { usePreferencesStore } from '@/store/usePreferencesStore';
import { useTheme } from '@/theme/ThemeProvider';

const BASE64_CHUNK_SIZE = 120_000;
/** Soft warning threshold for WebView base64 PDF loading */
const PDF_LARGE_FILE_WARN_BYTES = 20 * 1024 * 1024;
/** Hard safety cap preventing Android WebView OOM crashes on huge base64 strings */
const PDF_WEBVIEW_HARD_LIMIT_BYTES = 40 * 1024 * 1024;

interface PdfWebViewHandle {
  injectJavaScript: (script: string) => void;
}

export default function ReaderScreen(): React.JSX.Element {
  const params = useLocalSearchParams<{ bookId: string }>();
  const bookId = typeof params.bookId === 'string' ? params.bookId : '';
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme, layout } = useTheme();
  const { width: windowWidth } = useWindowDimensions();

  const paperTheme = usePreferencesStore((s) => s.paperTheme);
  const urduScript = usePreferencesStore((s) => s.urduScript);
  const fontSize = usePreferencesStore((s) => s.fontSize);
  const lineHeightMultiplier = usePreferencesStore((s) => s.lineHeightMultiplier);
  const paperColors = useMemo(() => getPaperColors(paperTheme), [paperTheme]);

  const [book, setBook] = useState<BookWithProgress | null>(null);
  const [bookmarks, setBookmarks] = useState<BookmarkRecord[]>([]);
  const [highlights, setHighlights] = useState<HighlightRecord[]>([]);
  const [notes, setNotes] = useState<NoteRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [warningNote, setWarningNote] = useState<string | null>(null);

  // EPUB state (official EPUB CFI 1.1 DOM position)
  const [epub, setEpub] = useState<ParsedEpub | null>(null);
  const [epubChapterIndex, setEpubChapterIndex] = useState(0);
  const [epubCfi, setEpubCfi] = useState<string>('epubcfi(/6/2!/4)');
  const [epubRestoreSteps, setEpubRestoreSteps] = useState<number[]>([]);
  const [epubRestoreOffset, setEpubRestoreOffset] = useState<number | null>(null);
  const [epubProgressPct, setEpubProgressPct] = useState(0);
  const [epubFontCss, setEpubFontCss] = useState('');

  // PDF state (stable shell HTML — theme changes use live setTheme(), never reload!)
  const pdfWebViewRef = useRef<PdfWebViewHandle | null>(null);
  const [pdfShellHtml] = useState(() => buildOfflinePdfShellHtml(paperTheme));
  const [pdfPage, setPdfPage] = useState(1);
  const [pdfNumPages, setPdfNumPages] = useState(0);
  const [pdfZoom, setPdfZoom] = useState(1.0);
  const [pdfHasTextLayer, setPdfHasTextLayer] = useState(true);
  const [pdfBase64, setPdfBase64] = useState<string | null>(null);
  const [pdfEngineScript, setPdfEngineScript] = useState<string | null>(null);
  const [pdfShellReady, setPdfShellReady] = useState(false);
  const [pdfMode, setPdfMode] = useState<'webview' | 'native'>('webview');
  const nativePdfSessionRef = useRef<string | null>(null);
  const nativePdfRenderSeqRef = useRef(0);
  const [nativePdfSessionId, setNativePdfSessionId] = useState<string | null>(null);
  const [nativePdfPageImage, setNativePdfPageImage] = useState<{
    uri: string;
    width: number;
    height: number;
  } | null>(null);
  const [nativePdfRendering, setNativePdfRendering] = useState(false);
  const [nativePdfOcrBusy, setNativePdfOcrBusy] = useState(false);

  // Physical state & reading history
  const [physicalPageInput, setPhysicalPageInput] = useState('1');
  const [physicalChapterInput, setPhysicalChapterInput] = useState('');
  const [readingHistory, setReadingHistory] = useState<ReadingSessionRecord[]>([]);

  // OCR state (physical book camera/gallery + scanned PDF page capture fallback)
  const [ocrModalOpen, setOcrModalOpen] = useState(false);
  const [pdfOcrBase64, setPdfOcrBase64] = useState<string | null>(null);
  const [pdfOcrLabel, setPdfOcrLabel] = useState<string | null>(null);
  const pendingPageCaptureRef = useRef<{
    resolve: (val: { base64: string; mimeType: string; sourceLabel: string } | null) => void;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);

  // Adjustable tablet inspector width & shared Study Notes / Reading Chat state
  const [wideInspector, setWideInspector] = useState(false);
  const [sideTab, setSideTab] = useState<'notes' | 'chat'>('notes');
  const [phoneChatOpen, setPhoneChatOpen] = useState(false);
  const [phoneChatExpanded, setPhoneChatExpanded] = useState(false);
  const [incomingOcrPage, setIncomingOcrPage] = useState<ActiveOcrPageContext | null>(null);
  const tempChatSessionRef = useRef<TempReadingSessionSnapshot | null>(null);

  // Shared UI state
  const epubWebViewRef = useRef<PdfWebViewHandle | null>(null);
  const [selectedText, setSelectedText] = useState('');
  const [selectionCfi, setSelectionCfi] = useState('');
  const [selectedRects, setSelectedRects] = useState<HighlightRect[] | null>(null);
  const [selectionBeforeText, setSelectionBeforeText] = useState('');
  const [selectionAfterText, setSelectionAfterText] = useState('');
  const [incomingSelection, setIncomingSelection] = useState<ActiveSelectionContext | null>(null);
  const [selectionNoteTarget, setSelectionNoteTarget] = useState<{
    title: string;
    formattedAddition: string;
    locatorValue: string;
  } | null>(null);
  const [explainContext, setExplainContext] = useState<AiSourceContext | null>(null);
  const [explainIsVoice, setExplainIsVoice] = useState(false);
  const [voiceModalOpen, setVoiceModalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);

  const isTabletSplit = layout.sizeClass === 'expanded';

  const loadBook = useCallback(async () => {
    if (!bookId) {
      setError('Missing book identifier.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    setWarningNote(null);
    perf.markNavigationStart('reader_open');
    try {
      const [loadedBook, bms, hls, nts, sessions] = await Promise.all([
        getBookById(bookId),
        listBookmarks(bookId),
        listHighlights(bookId),
        listNotes(bookId),
        listReadingSessions(bookId, 12),
      ]);
      if (!loadedBook) {
        setError('Book not found in local library.');
        setLoading(false);
        return;
      }
      setBook(loadedBook);
      setBookmarks(bms);
      setHighlights(hls);
      setNotes(nts);
      setReadingHistory(sessions);
      if (loadedBook.sourceType === 'room_shared') {
        setWarningNote('Shared room book — your progress, bookmarks, and notes stay private.');
      }

      if (loadedBook.format === 'physical') {
        setPhysicalPageInput(loadedBook.progress?.locatorValue || '1');
        setPhysicalChapterInput(loadedBook.progress?.chapterLabel || '');
        const evt = perf.markNavigationInteractive('reader_open');
        logDebug('Perf', 'Reader open (physical, dev-mode)', { durationMs: evt.durationMs, isDevelopmentBuild: evt.isDevelopmentBuild });
      } else if (loadedBook.format === 'pdf') {
        if (!loadedBook.localUri) {
          throw new Error('Local PDF file reference is missing.');
        }
        const sizeBytes = loadedBook.sizeBytes ?? 0;
        const initialPage = loadedBook.progress
          ? Math.max(1, Number.parseInt(loadedBook.progress.locatorValue, 10) || 1)
          : 1;
        setPdfPage(initialPage);

        if (sizeBytes > PDF_WEBVIEW_HARD_LIMIT_BYTES) {
          if (!isNativePdfRendererAvailable()) {
            throw new Error(
              `This PDF is ${formatFileSize(sizeBytes)}, exceeding the 40 MB WebView limit. Install the latest اقرأ Android APK to open large PDFs (up to 1000 MB) with native page streaming.`
            );
          }
          const session = await openNativePdf(loadedBook.localUri);
          if (!session || session.pageCount <= 0) {
            throw new Error('Could not open this large PDF with the native Android PDF renderer.');
          }
          nativePdfSessionRef.current = session.sessionId;
          setNativePdfSessionId(session.sessionId);
          setNativePdfPageImage(null);
          setPdfMode('native');
          setPdfNumPages(session.pageCount);
          setPdfPage(Math.min(initialPage, session.pageCount));
          setPdfHasTextLayer(false);
          setWarningNote(
            `Large PDF (${formatFileSize(sizeBytes)}) — opened with native page streaming. Use OCR Page to extract or explain text.`
          );
          const evt = perf.markNavigationInteractive('reader_open');
          logDebug('Perf', 'Large PDF opened natively', {
            durationMs: evt.durationMs,
            pageCount: session.pageCount,
            sizeBytes,
          });
        } else {
          setPdfMode('webview');
          setNativePdfSessionId(null);
          setNativePdfPageImage(null);
          if (sizeBytes > PDF_LARGE_FILE_WARN_BYTES) {
            setWarningNote(
              `Large PDF (${formatFileSize(sizeBytes)}) — loading offline may take a few seconds.`
            );
          }
          const [engineJs, b64] = await Promise.all([
            loadOfflinePdfJsScript(),
            readLocalBookBase64(loadedBook.localUri),
          ]);
          setPdfEngineScript(engineJs);
          setPdfBase64(b64);
          const evt = perf.markNavigationInteractive('reader_open');
          logDebug('Perf', 'PDF assets ready (dev-mode)', {
            durationMs: evt.durationMs,
            isDevelopmentBuild: evt.isDevelopmentBuild,
          });
        }
      } else if (loadedBook.format === 'epub') {
        if (!loadedBook.localUri) {
          throw new Error('Local EPUB file reference is missing.');
        }
        const b64 = await readLocalBookBase64(loadedBook.localUri);
        const parsed = await parseEpubFromBase64(b64);
        setEpub(parsed);

        const notesList: string[] = [...parsed.warnings];
        if (parsed.skippedExternalImagesCount > 0) {
          notesList.push(
            `${parsed.skippedExternalImagesCount} external image(s) replaced with offline placeholders.`
          );
        }
        if (notesList.length > 0) {
          setWarningNote(notesList[0] ?? null);
        }

        const cfi = loadedBook.progress ? parseEpubCfi(loadedBook.progress.locatorValue) : null;
        if (cfi && cfi.spineIndex < parsed.chapters.length) {
          setEpubChapterIndex(cfi.spineIndex);
          setEpubRestoreSteps(cfi.steps);
          setEpubRestoreOffset(cfi.charOffset);
          setEpubCfi(loadedBook.progress?.locatorValue ?? buildEpubCfi(cfi.spineIndex));
          setEpubProgressPct(loadedBook.progress?.progressPercent ?? 0);
        } else {
          setEpubCfi(buildEpubCfi(0));
        }
        const evt = perf.markNavigationInteractive('reader_open');
        logDebug('Perf', 'EPUB parsed and ready (dev-mode)', { durationMs: evt.durationMs, isDevelopmentBuild: evt.isDevelopmentBuild });
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to open book offline.');
    } finally {
      setLoading(false);
    }
  }, [bookId]);

  useEffect(() => {
    let active = true;
    const timeout = setTimeout(() => {
      if (active) {
        void loadBook();
      }
    }, 0);
    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [loadBook]);

  // Explicit PDF.js and native PdfRenderer memory cleanup on unmount
  useEffect(() => {
    const ref = pdfWebViewRef;
    return () => {
      ref.current?.injectJavaScript(
        'if (window.__IQRA_PDF__ && window.__IQRA_PDF__.destroy) { window.__IQRA_PDF__.destroy(); } true;'
      );
      if (nativePdfSessionRef.current) {
        void closeNativePdf(nativePdfSessionRef.current);
        nativePdfSessionRef.current = null;
      }
    };
  }, []);

  // Render the active page when using native disk-backed PdfRenderer (> 40 MB PDFs)
  useEffect(() => {
    if (pdfMode !== 'native' || !nativePdfSessionId) {
      return;
    }
    const seq = ++nativePdfRenderSeqRef.current;
    const baseWidth = Math.max(
      280,
      windowWidth - (isTabletSplit ? (wideInspector ? 440 : 340) : 0)
    );
    const renderWidthPx = Math.min(
      2000,
      Math.max(960, Math.round(baseWidth * (pdfZoom > 1.25 ? 2 : 1.5)))
    );

    let active = true;
    const timer = setTimeout(() => {
      if (!active || seq !== nativePdfRenderSeqRef.current) return;
      setNativePdfRendering(true);
      void renderNativePdfPage(nativePdfSessionId, Math.max(0, pdfPage - 1), renderWidthPx)
        .then((res) => {
          if (!active || seq !== nativePdfRenderSeqRef.current || !res) return;
          setNativePdfPageImage({
            uri: res.imageUri,
            width: res.width,
            height: res.height,
          });
        })
        .catch((err: unknown) => {
          if (!active || seq !== nativePdfRenderSeqRef.current) return;
          setError(err instanceof Error ? err.message : 'Unable to render PDF page.');
        })
        .finally(() => {
          if (active && seq === nativePdfRenderSeqRef.current) {
            setNativePdfRendering(false);
          }
        });
    }, 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [pdfMode, nativePdfSessionId, pdfPage, pdfZoom, windowWidth, isTabletSplit, wideInspector]);

  // Group saved PDF highlights by page string so WebView re-renders them on open/page/zoom/theme
  const pdfHighlightsByPage = useMemo(() => {
    const map: Record<string, { id: string; text: string; color: string; rects?: HighlightRect[] | null }[]> = {};
    for (const h of highlights) {
      if (h.locatorType !== 'pdf_page') continue;
      const key = h.locatorValue;
      const list = map[key] ?? [];
      list.push({ id: h.id, text: h.selectedText, color: h.color, rects: h.rects ?? null });
      map[key] = list;
    }
    return map;
  }, [highlights]);

  // Update PDF WebView paper theme & highlight washes live without reloading HTML or losing pdfDoc
  useEffect(() => {
    if (!pdfShellReady || !pdfWebViewRef.current) {
      return;
    }
    pdfWebViewRef.current.injectJavaScript(
      `if (window.__IQRA_PDF__ && window.__IQRA_PDF__.setTheme) { window.__IQRA_PDF__.setTheme(${JSON.stringify(
        paperColors.background
      )}, ${JSON.stringify(paperColors.text)}, ${JSON.stringify(
        paperColors.muted
      )}, ${JSON.stringify(paperColors.border)}, ${JSON.stringify(
        paperColors.highlightBrass
      )}, ${JSON.stringify(paperColors.highlightEmerald)}, ${JSON.stringify(
        paperColors.highlightNeutral
      )}); } true;`
    );
  }, [pdfShellReady, paperColors]);

  // Keep PDF WebView highlights synchronized immediately on load, add, and delete
  useEffect(() => {
    if (!pdfShellReady || !pdfWebViewRef.current) {
      return;
    }
    const payload = JSON.stringify(pdfHighlightsByPage).replace(/</g, '\\u003c');
    pdfWebViewRef.current.injectJavaScript(
      `if (window.__IQRA_PDF__ && window.__IQRA_PDF__.setHighlights) { window.__IQRA_PDF__.setHighlights(${payload}); } true;`
    );
  }, [pdfShellReady, pdfHighlightsByPage]);

  // Inject bundled static TTF for EPUB offline Urdu/Arabic/English typography
  useEffect(() => {
    if (!epub) {
      return;
    }
    let active = true;
    loadEpubFontFaceCss(epub.language, urduScript)
      .then((css) => {
        if (active) {
          setEpubFontCss(css);
        }
      })
      .catch(() => {
        if (active) {
          setEpubFontCss('');
        }
      });
    return () => {
      active = false;
    };
  }, [epub, urduScript]);

  // Stream PDF.js worker + library + base64 chunks into offline WebView once shell is ready
  useEffect(() => {
    if (!pdfShellReady || !pdfEngineScript || !pdfBase64 || !pdfWebViewRef.current) {
      return;
    }
    const wv = pdfWebViewRef.current;
    wv.injectJavaScript(pdfEngineScript);
    wv.injectJavaScript('window.__IQRA_PDF__.resetChunks(); true;');
    for (let i = 0; i < pdfBase64.length; i += BASE64_CHUNK_SIZE) {
      const slice = pdfBase64.slice(i, i + BASE64_CHUNK_SIZE);
      wv.injectJavaScript(`window.__IQRA_PDF__.appendChunk(${JSON.stringify(slice)}); true;`);
    }
    const hlPayload = JSON.stringify(pdfHighlightsByPage).replace(/</g, '\\u003c');
    wv.injectJavaScript(
      `if (window.__IQRA_PDF__ && window.__IQRA_PDF__.setHighlights) { window.__IQRA_PDF__.setHighlights(${hlPayload}); } true;`
    );
    wv.injectJavaScript(`window.__IQRA_PDF__.open(${pdfPage}); true;`);
    // Run only once per opened document
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfShellReady, pdfEngineScript, pdfBase64]);

  const showNotice = useCallback((msg: string) => {
    setFeedbackBanner(msg);
    setTimeout(() => {
      setFeedbackBanner((prev) => (prev === msg ? null : prev));
    }, 2400);
  }, []);

  const currentLocator = useMemo(() => {
    if (!book) {
      return { type: 'physical_page' as const, value: '1', label: 'Page 1', percent: 0 };
    }
    if (book.format === 'pdf') {
      const pct = pdfNumPages > 0 ? Math.round((pdfPage / pdfNumPages) * 100) : 0;
      return {
        type: 'pdf_page' as const,
        value: String(pdfPage),
        label: pdfNumPages > 0 ? `p. ${pdfPage} / ${pdfNumPages}` : `p. ${pdfPage}`,
        percent: pct,
      };
    }
    if (book.format === 'epub' && epub) {
      const ch = epub.chapters[epubChapterIndex];
      return {
        type: 'epub_cfi' as const,
        value: epubCfi,
        label: ch ? ch.title : `Ch. ${epubChapterIndex + 1}`,
        percent: Math.min(100, Math.round(epubProgressPct)),
      };
    }
    const parsedPage = Math.max(1, Number.parseInt(physicalPageInput, 10) || 1);
    const total = book.totalPages ?? 0;
    const pct = total > 0 ? Math.min(100, Math.round((parsedPage / total) * 100)) : 0;
    const ch = physicalChapterInput.trim();
    const pagePart = total > 0 ? `p. ${parsedPage} / ${total}` : `p. ${parsedPage}`;
    return {
      type: 'physical_page' as const,
      value: String(parsedPage),
      label: ch ? `${ch} · ${pagePart}` : pagePart,
      percent: pct,
    };
  }, [
    book,
    pdfPage,
    pdfNumPages,
    epub,
    epubChapterIndex,
    epubCfi,
    epubProgressPct,
    physicalPageInput,
    physicalChapterInput,
  ]);

  const handleSaveProgress = useCallback(
    async (locatorValue: string, percent: number, chapterLabel?: string | null) => {
      if (!book) return;
      await upsertReadingProgress({
        bookId: book.id,
        locatorType:
          book.format === 'pdf'
            ? 'pdf_page'
            : book.format === 'epub'
              ? 'epub_cfi'
              : 'physical_page',
        locatorValue,
        chapterLabel: chapterLabel ?? null,
        progressPercent: percent,
      });
    },
    [book]
  );

  const handleAddBookmark = async (): Promise<void> => {
    if (!book) return;
    const created = await addBookmark({
      bookId: book.id,
      locatorType: currentLocator.type,
      locatorValue: currentLocator.value,
      label: currentLocator.label,
    });
    setBookmarks((prev) => [created, ...prev]);
    showNotice('Bookmark saved locally.');
  };

  const clearActiveSelection = useCallback(() => {
    setSelectedText('');
    setSelectionCfi('');
    setSelectedRects(null);
    setSelectionBeforeText('');
    setSelectionAfterText('');
    pdfWebViewRef.current?.injectJavaScript(
      'if (window.__IQRA_PDF__ && window.__IQRA_PDF__.clearSelection) { window.__IQRA_PDF__.clearSelection(); } true;'
    );
    epubWebViewRef.current?.injectJavaScript(
      'if (window.__IQRA_EPUB__ && window.__IQRA_EPUB__.clearSelection) { window.__IQRA_EPUB__.clearSelection(); } true;'
    );
  }, []);

  const handleSaveHighlight = async (): Promise<void> => {
    if (!book || !selectedText.trim()) return;
    const locatorVal =
      book.format === 'epub' && selectionCfi ? selectionCfi : currentLocator.value;
    const created = await addHighlight({
      bookId: book.id,
      selectedText: selectedText.trim(),
      locatorType: currentLocator.type,
      locatorValue: locatorVal,
      chapterLabel: currentLocator.label,
      color: 'brass',
      rects: book.format === 'pdf' ? selectedRects : null,
    });
    setHighlights((prev) => [created, ...prev]);
    clearActiveSelection();
    showNotice('Highlight saved locally.');
  };

  const handleCopySelection = (): void => {
    if (!selectedText.trim()) return;
    if (book?.format === 'pdf') {
      pdfWebViewRef.current?.injectJavaScript(
        'if (window.__IQRA_PDF__ && window.__IQRA_PDF__.copySelection) { window.__IQRA_PDF__.copySelection(); } true;'
      );
    } else if (book?.format === 'epub') {
      epubWebViewRef.current?.injectJavaScript(
        'if (window.__IQRA_EPUB__ && window.__IQRA_EPUB__.copySelection) { window.__IQRA_EPUB__.copySelection(); } true;'
      );
    }
  };

  const handleExplainSelectionInChat = (): void => {
    if (!book || !selectedText.trim()) return;
    const locatorVal =
      book.format === 'epub' && selectionCfi ? selectionCfi : currentLocator.value;
    const selectionPayload: ActiveSelectionContext = {
      selectedText: selectedText.trim(),
      beforeText: selectionBeforeText || undefined,
      afterText: selectionAfterText || undefined,
      chapterLabel: currentLocator.label,
      locatorType: currentLocator.type,
      locatorValue: locatorVal,
    };
    setIncomingSelection(selectionPayload);
    setExplainContext(null);
    setExplainIsVoice(false);
    if (isTabletSplit) {
      setSideTab('chat');
    } else {
      openPhoneReadingChat();
    }
  };

  const handleAddNoteFromSelection = (): void => {
    if (!book || !selectedText.trim()) return;
    const locatorVal =
      book.format === 'epub' && selectionCfi ? selectionCfi : currentLocator.value;
    const sourceParts = [
      book.title,
      book.edition ?? undefined,
      currentLocator.label,
    ].filter((s): s is string => Boolean(s));
    const formatted = [
      '### Selected Passage',
      `**Source:** ${sourceParts.join(' · ')}`,
      '',
      `> ${selectedText.trim()}`,
    ].join('\n');
    setSelectionNoteTarget({
      title: `${book.title} · ${currentLocator.label}`,
      formattedAddition: formatted,
      locatorValue: locatorVal,
    });
  };

  const handlePdfMessage = (event: WebViewMessageEvent): void => {
    try {
      const msg = JSON.parse(event.nativeEvent.data) as {
        type: string;
        numPages?: number;
        page?: number;
        hasTextLayer?: boolean;
        zoom?: number;
        text?: string;
        rects?: HighlightRect[];
        beforeText?: string;
        afterText?: string;
        ok?: boolean;
        base64?: string;
        message?: string;
      };
      if (msg.type === 'shellReady') {
        setPdfShellReady(true);
      } else if (msg.type === 'loaded' && typeof msg.numPages === 'number') {
        setPdfNumPages(msg.numPages);
      } else if (msg.type === 'zoomChanged' && typeof msg.zoom === 'number') {
        setPdfZoom(Math.max(0.75, Math.min(3.0, Math.round(msg.zoom * 20) / 20)));
      } else if (msg.type === 'pageRendered') {
        setPdfHasTextLayer(msg.hasTextLayer !== false);
        if (typeof msg.page === 'number' && typeof msg.numPages === 'number') {
          setPdfPage(msg.page);
          setPdfNumPages(msg.numPages);
          void handleSaveProgress(
            String(msg.page),
            Math.round((msg.page / Math.max(1, msg.numPages)) * 100),
            `Page ${msg.page}`
          );
        }
      } else if (msg.type === 'pageCaptured' && msg.base64) {
        // Ignore stale/late capture events if the OCR modal was already closed or cancelled
        if (pendingPageCaptureRef.current) {
          const pending = pendingPageCaptureRef.current;
          clearTimeout(pending.timer);
          pendingPageCaptureRef.current = null;
          pending.resolve({
            base64: msg.base64,
            mimeType: 'image/jpeg',
            sourceLabel: `${book?.title ?? 'PDF'} · Page ${msg.page ?? pdfPage}`,
          });
        }
      } else if (msg.type === 'selection') {
        // Ignore stale selection events arriving from a previous page
        if (typeof msg.page === 'number' && msg.page !== pdfPage) {
          return;
        }
        const nextText = msg.text ?? '';
        setSelectedText(nextText);
        if (nextText) {
          setSelectedRects(
            Array.isArray(msg.rects) && msg.rects.length > 0 ? msg.rects : null
          );
          setSelectionBeforeText(typeof msg.beforeText === 'string' ? msg.beforeText : '');
          setSelectionAfterText(typeof msg.afterText === 'string' ? msg.afterText : '');
        } else {
          setSelectedRects(null);
          setSelectionBeforeText('');
          setSelectionAfterText('');
        }
      } else if (msg.type === 'copied') {
        showNotice(msg.ok ? 'Copied selected text.' : 'Could not copy selection.');
      } else if (msg.type === 'error' && msg.message) {
        if (pendingPageCaptureRef.current) {
          const pending = pendingPageCaptureRef.current;
          clearTimeout(pending.timer);
          pendingPageCaptureRef.current = null;
          pending.resolve(null);
        } else {
          setError(msg.message);
        }
      }
    } catch {
      // Ignore malformed WebView messages
    }
  };

  const handleEpubMessage = (event: WebViewMessageEvent): void => {
    try {
      const msg = JSON.parse(event.nativeEvent.data) as {
        type: string;
        cfi?: string;
        ratio?: number;
        text?: string;
        beforeText?: string;
        afterText?: string;
        ok?: boolean;
      };
      if (msg.type === 'cfi' && msg.cfi && epub) {
        const parsed = parseEpubCfi(msg.cfi);
        if (parsed) {
          setEpubCfi(msg.cfi);
          setEpubRestoreSteps(parsed.steps);
          setEpubRestoreOffset(parsed.charOffset);
        }
        const ratio = typeof msg.ratio === 'number' ? msg.ratio : 0;
        const total = Math.max(1, epub.chapters.length);
        const pct = Math.min(100, Math.round(((epubChapterIndex + ratio) / total) * 100));
        setEpubProgressPct(pct);
        void handleSaveProgress(msg.cfi, pct, epub.chapters[epubChapterIndex]?.title ?? null);
      } else if (msg.type === 'ready' && msg.cfi && epubRestoreSteps.length === 0) {
        setEpubCfi(msg.cfi);
      } else if (msg.type === 'selection') {
        const nextText = msg.text ?? '';
        setSelectedText(nextText);
        setSelectionCfi(msg.cfi ?? '');
        setSelectedRects(null);
        setSelectionBeforeText(typeof msg.beforeText === 'string' ? msg.beforeText : '');
        setSelectionAfterText(typeof msg.afterText === 'string' ? msg.afterText : '');
      } else if (msg.type === 'copied') {
        showNotice(msg.ok ? 'Copied selected text.' : 'Could not copy selection.');
      }
    } catch {
      // Ignore malformed WebView messages
    }
  };

  const changePdfPage = (nextPage: number): void => {
    const clamped = Math.max(1, Math.min(Math.max(1, pdfNumPages), nextPage));
    clearActiveSelection();
    setPdfPage(clamped);
    if (pdfMode === 'native') {
      const pct = pdfNumPages > 0 ? Math.min(100, Math.round((clamped / pdfNumPages) * 100)) : 0;
      void handleSaveProgress(String(clamped), pct, `Page ${clamped}`);
    } else {
      pdfWebViewRef.current?.injectJavaScript(`window.__IQRA_PDF__.goToPage(${clamped}); true;`);
    }
  };

  const changePdfZoom = (nextZoom: number): void => {
    const clamped = Math.max(0.75, Math.min(3.0, Math.round(nextZoom * 4) / 4));
    setPdfZoom(clamped);
    if (pdfMode === 'webview') {
      pdfWebViewRef.current?.injectJavaScript(`window.__IQRA_PDF__.setZoom(${clamped}); true;`);
    }
  };

  const captureCurrentPdfPageAfterConsent = async (): Promise<{
    base64: string;
    mimeType: string;
    sourceLabel: string;
  } | null> => {
    if (pdfMode === 'native') {
      if (!nativePdfSessionId || nativePdfOcrBusy) return null;
      setNativePdfOcrBusy(true);
      try {
        const b64 = await renderNativePdfPageBase64(
          nativePdfSessionId,
          Math.max(0, pdfPage - 1),
          1400
        );
        if (!b64) return null;
        return {
          base64: b64,
          mimeType: 'image/jpeg',
          sourceLabel: `${book?.title ?? 'PDF'} · Page ${pdfPage}`,
        };
      } finally {
        setNativePdfOcrBusy(false);
      }
    }

    return new Promise((resolve) => {
      if (pendingPageCaptureRef.current) {
        clearTimeout(pendingPageCaptureRef.current.timer);
        pendingPageCaptureRef.current.resolve(null);
      }
      const timer = setTimeout(() => {
        pendingPageCaptureRef.current = null;
        resolve(null);
      }, 10_000);
      pendingPageCaptureRef.current = { resolve, timer };
      pdfWebViewRef.current?.injectJavaScript(
        'if (window.__IQRA_PDF__ && window.__IQRA_PDF__.captureCurrentPage) { window.__IQRA_PDF__.captureCurrentPage(); } true;'
      );
    });
  };

  // Opens shared OCR modal with ZERO image capture until user explicitly checks consent
  const handleOpenPdfOcr = (): void => {
    setPdfOcrBase64(null);
    setPdfOcrLabel(`${book?.title ?? 'PDF'} · Page ${pdfPage}`);
    setOcrModalOpen(true);
  };

  const changeEpubChapter = (nextIndex: number): void => {
    if (!epub) return;
    const clamped = Math.max(0, Math.min(epub.chapters.length - 1, nextIndex));
    const nextCfi = buildEpubCfi(clamped);
    setEpubChapterIndex(clamped);
    setEpubRestoreSteps([]);
    setEpubRestoreOffset(null);
    setEpubCfi(nextCfi);
    clearActiveSelection();
    const pct = Math.round((clamped / Math.max(1, epub.chapters.length)) * 100);
    setEpubProgressPct(pct);
    void handleSaveProgress(nextCfi, pct, epub.chapters[clamped]?.title ?? null);
  };

  const handleJumpToBookmark = (bm: BookmarkRecord): void => {
    if (!book) return;
    if (book.format === 'pdf') {
      const p = Math.max(1, Number.parseInt(bm.locatorValue, 10) || 1);
      changePdfPage(p);
    } else if (book.format === 'epub') {
      const parsed = parseEpubCfi(bm.locatorValue);
      if (parsed) {
        setEpubChapterIndex(parsed.spineIndex);
        setEpubRestoreSteps(parsed.steps);
        setEpubRestoreOffset(parsed.charOffset);
        setEpubCfi(bm.locatorValue);
      }
    } else {
      const page = Math.max(1, Number.parseInt(bm.locatorValue, 10) || 1);
      setPhysicalPageInput(String(page));
      const pct = book.totalPages
        ? Math.min(100, Math.round((page / book.totalPages) * 100))
        : 0;
      void handleSaveProgress(String(page), pct, `Page ${page}`);
    }
    setInspectorOpen(false);
  };

  // Filter saved highlights belonging to the active EPUB chapter so they re-render visually
  const chapterHighlights = useMemo(() => {
    return highlights
      .filter((h) => {
        if (h.locatorType !== 'epub_cfi') return false;
        const parsed = parseEpubCfi(h.locatorValue);
        return parsed ? parsed.spineIndex === epubChapterIndex : false;
      })
      .map((h) => ({ id: h.id, text: h.selectedText, color: h.color }));
  }, [highlights, epubChapterIndex]);

  const chapterHighlightKey = useMemo(
    () => chapterHighlights.map((h) => `${h.id}:${h.color}`).sort().join('|'),
    [chapterHighlights]
  );

  const epubHtml = useMemo(() => {
    if (!epub) return '';
    const chapter = epub.chapters[epubChapterIndex];
    if (!chapter) return '';
    return buildEpubChapterHtml({
      spineIndex: epubChapterIndex,
      chapterHtml: chapter.html,
      direction: epub.direction,
      language: epub.language,
      paperTheme,
      urduScript,
      fontSize,
      lineHeightMultiplier,
      initialSteps: epubRestoreSteps,
      initialCharOffset: epubRestoreOffset,
      highlights: chapterHighlights,
      customFontFaceCss: epubFontCss,
    });
    // Intentionally omit scroll-driven restoreSteps so scrolling does not reload WebView
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epub, epubChapterIndex, paperTheme, urduScript, fontSize, lineHeightMultiplier, epubFontCss, chapterHighlightKey]);

  const inspectorElement = (
    <StudyInspectorPanel
      bookTitle={book?.title ?? ''}
      bookEdition={book?.edition ?? null}
      bookmarks={bookmarks}
      highlights={highlights}
      notes={notes}
      currentLocatorLabel={currentLocator.label}
      onAddNote={async (title, body) => {
        if (!book) return;
        const created = await addNote({
          bookId: book.id,
          title,
          body,
          locatorType: currentLocator.type,
          locatorValue: currentLocator.value,
          chapterLabel: currentLocator.label,
        });
        setNotes((prev) => [created, ...prev]);
        showNotice('Private note saved.');
      }}
      onUpdateNote={async (id, title, body) => {
        const updated = await updateNote({ noteId: id, title, body });
        setNotes((prev) => prev.map((n) => (n.id === id ? updated : n)));
        showNotice('Note updated locally.');
      }}
      onDeleteNote={async (id) => {
        await removeNote(id);
        setNotes((prev) => prev.filter((n) => n.id !== id));
      }}
      onDeleteBookmark={async (id) => {
        await removeBookmark(id);
        setBookmarks((prev) => prev.filter((b) => b.id !== id));
      }}
      onJumpToBookmark={handleJumpToBookmark}
      onDeleteHighlight={async (id) => {
        await removeHighlight(id);
        setHighlights((prev) => prev.filter((h) => h.id !== id));
      }}
      onClose={isTabletSplit ? undefined : () => setInspectorOpen(false)}
    />
  );

  const openPhoneReadingChat = (): void => {
    setPhoneChatExpanded(false);
    setSideTab('chat');
    setPhoneChatOpen(true);
  };

  const renderSharedSideTabs = (targetPresentation: 'tablet_pane' | 'phone_sheet'): React.JSX.Element => (
    <View style={{ flex: 1 }}>
      {book ? (
        <View
          style={{
            flexDirection: 'row',
            borderBottomWidth: 1,
            borderBottomColor: theme.colors.border,
            backgroundColor: theme.colors.surface,
          }}
        >
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: sideTab === 'notes' }}
            onPress={() => setSideTab('notes')}
            style={{
              flex: 1,
              minHeight: 42,
              alignItems: 'center',
              justifyContent: 'center',
              borderBottomWidth: 2,
              borderBottomColor: sideTab === 'notes' ? theme.colors.accent : 'transparent',
            }}
          >
            <AppText
              variant="caption"
              tone={sideTab === 'notes' ? 'accent' : 'secondary'}
            >
              Study Notes
            </AppText>
          </Pressable>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: sideTab === 'chat' }}
            onPress={() => setSideTab('chat')}
            style={{
              flex: 1,
              minHeight: 42,
              alignItems: 'center',
              justifyContent: 'center',
              borderBottomWidth: 2,
              borderBottomColor: sideTab === 'chat' ? theme.colors.accent : 'transparent',
            }}
          >
            <AppText
              variant="caption"
              tone={sideTab === 'chat' ? 'accent' : 'secondary'}
            >
              Reading Chat
            </AppText>
          </Pressable>
        </View>
      ) : null}
      {book && sideTab === 'chat' ? (
        <ReadingConversationPanel
          bookId={book.id}
          bookTitle={book.title}
          bookAuthor={book.author}
          bookEdition={book.edition}
          chapterLabel={currentLocator.label}
          locatorType={currentLocator.type}
          currentPageLabel={currentLocator.label}
          currentLocatorValue={currentLocator.value}
          incomingOcrPage={incomingOcrPage}
          onIncomingOcrConsumed={() => setIncomingOcrPage(null)}
          incomingSelection={incomingSelection}
          onIncomingSelectionConsumed={() => setIncomingSelection(null)}
          tempSessionRef={tempChatSessionRef}
          presentation={targetPresentation}
          onClose={
            targetPresentation === 'phone_sheet' ? () => setInspectorOpen(false) : undefined
          }
          onNotesChanged={() => {
            void listNotes(book.id).then((list) => setNotes(list));
          }}
        />
      ) : (
        inspectorElement
      )}
    </View>
  );

  return (
    <View style={[styles.root, { backgroundColor: paperColors.background, paddingTop: insets.top }]}>
      <View
        style={[
          styles.header,
          {
            backgroundColor: theme.colors.surface,
            borderBottomColor: theme.colors.border,
          },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to library"
          onPress={() => router.back()}
          style={styles.iconBtn}
        >
          <ArrowLeft size={20} color={theme.colors.textPrimary} strokeWidth={1.75} />
        </Pressable>

        <View style={{ flex: 1 }}>
          <AppText variant="label" numberOfLines={1}>
            {book?.title ?? 'Reader'}
          </AppText>
          <AppText variant="caption" tone="muted" numberOfLines={1}>
            {currentLocator.label} · Offline
          </AppText>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Scan page text with OCR"
          onPress={() => {
            setPdfOcrBase64(null);
            setPdfOcrLabel(null);
            setOcrModalOpen(true);
          }}
          style={styles.iconBtn}
        >
          <Camera size={19} color={theme.colors.accent} strokeWidth={1.75} />
        </Pressable>

        {book?.format === 'pdf' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Extract text from current PDF page using OCR"
            onPress={handleOpenPdfOcr}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              minHeight: 36,
              paddingHorizontal: 10,
              borderRadius: theme.radii.sm,
              borderWidth: 1,
              borderColor: theme.colors.borderStrong,
              backgroundColor: theme.colors.surfaceSubtle,
            }}
          >
            <Camera size={15} color={theme.colors.accent} strokeWidth={1.75} />
            <AppText variant="caption" tone="accent">
              OCR
            </AppText>
          </Pressable>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open Voice Notes and transcription"
          onPress={() => setVoiceModalOpen(true)}
          style={styles.iconBtn}
        >
          <Mic size={19} color={theme.colors.accent} strokeWidth={1.75} />
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Bookmark current position"
          onPress={() => void handleAddBookmark()}
          style={styles.iconBtn}
        >
          <Bookmark size={19} color={theme.colors.highlight} strokeWidth={1.75} />
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Reader typography settings"
          onPress={() => setSettingsOpen(true)}
          style={styles.iconBtn}
        >
          <Type size={19} color={theme.colors.textPrimary} strokeWidth={1.75} />
        </Pressable>

        {!isTabletSplit ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open notes and bookmarks"
            onPress={() => {
              setSideTab('notes');
              setInspectorOpen(true);
            }}
            style={styles.iconBtn}
          >
            <NotebookPen size={19} color={theme.colors.accent} strokeWidth={1.75} />
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={wideInspector ? 'Narrow side panel' : 'Widen side panel'}
            onPress={() => setWideInspector((v) => !v)}
            style={styles.iconBtn}
          >
            <PanelRight
              size={19}
              color={wideInspector ? theme.colors.highlight : theme.colors.accent}
              strokeWidth={1.75}
            />
          </Pressable>
        )}
      </View>

      {feedbackBanner ? (
        <View
          style={{
            backgroundColor: theme.colors.accentSubtle,
            paddingVertical: 6,
            paddingHorizontal: theme.spacing.lg,
            borderBottomWidth: 1,
            borderBottomColor: theme.colors.border,
          }}
        >
          <AppText variant="caption" tone="accent" align="center">
            {feedbackBanner}
          </AppText>
        </View>
      ) : null}

      {warningNote && !error ? (
        <View
          style={{
            backgroundColor: theme.colors.surfaceSubtle,
            paddingVertical: 6,
            paddingHorizontal: theme.spacing.lg,
            borderBottomWidth: 1,
            borderBottomColor: theme.colors.border,
          }}
        >
          <AppText variant="caption" tone="warning" align="center">
            {warningNote}
          </AppText>
        </View>
      ) : null}

      <View style={styles.bodyRow}>
        <View style={styles.readerPane}>
          {loading ? (
            <View style={{ padding: theme.spacing['2xl'], gap: theme.spacing.md }}>
              <SkeletonBlock height={28} width="65%" />
              <SkeletonBlock height={16} />
              <SkeletonBlock height={16} />
              <SkeletonBlock height={16} width="82%" />
              <SkeletonBlock height={16} />
            </View>
          ) : error ? (
            <View style={{ padding: theme.spacing['2xl'], gap: theme.spacing.md }}>
              <View
                style={{
                  borderStartWidth: 3,
                  borderStartColor: theme.colors.danger,
                  paddingStart: theme.spacing.md,
                  gap: 4,
                }}
              >
                <AppText variant="heading" tone="danger">
                  Unable to open book
                </AppText>
                <AppText variant="bodySmall" tone="secondary">
                  {error}
                </AppText>
              </View>
              <AppButton label="Retry" onPress={() => void loadBook()} />
            </View>
          ) : book?.format === 'physical' ? (
            <ScrollView
              contentContainerStyle={{
                padding: theme.spacing['2xl'],
                gap: theme.spacing.lg,
                maxWidth: 660,
                width: '100%',
                alignSelf: 'center',
              }}
              keyboardShouldPersistTaps="handled"
            >
              <Surface variant="bordered" padding="xl">
                <View style={{ gap: theme.spacing.xs }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <BookOpen size={15} color={theme.colors.highlight} strokeWidth={1.75} />
                    <AppText variant="caption" tone="highlight">
                      PHYSICAL BOOK COMPANION
                    </AppText>
                  </View>
                  <AppText variant="title" fontRole="editorial">
                    {book.title}
                  </AppText>
                  {book.author ? (
                    <AppText variant="body" tone="secondary">
                      {book.author}
                    </AppText>
                  ) : null}
                  <AppText variant="bodySmall" tone="muted">
                    {[
                      book.edition ? `Edition: ${book.edition}` : null,
                      book.totalPages ? `${book.totalPages} pages` : 'Metadata only',
                      book.language.toUpperCase(),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </AppText>
                </View>
              </Surface>

              <Surface variant="subtle" padding="xl">
                <View style={{ gap: theme.spacing.md }}>
                  <AppText variant="heading">Chapter & Page Position</AppText>
                  <TextInput
                    value={physicalChapterInput}
                    onChangeText={setPhysicalChapterInput}
                    placeholder="Chapter title (optional)"
                    placeholderTextColor={theme.colors.textMuted}
                    style={{
                      minHeight: 46,
                      borderWidth: 1,
                      borderColor: theme.colors.borderStrong,
                      borderRadius: theme.radii.md,
                      paddingHorizontal: theme.spacing.md,
                      backgroundColor: theme.colors.surfaceElevated,
                      color: theme.colors.textPrimary,
                      fontSize: 15,
                    }}
                  />
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Previous page"
                      onPress={() => {
                        const next = Math.max(1, (Number.parseInt(physicalPageInput, 10) || 1) - 1);
                        setPhysicalPageInput(String(next));
                        const pct = book.totalPages
                          ? Math.min(100, Math.round((next / book.totalPages) * 100))
                          : 0;
                        const ch = physicalChapterInput.trim() || `Page ${next}`;
                        void handleSaveProgress(String(next), pct, ch);
                      }}
                      style={[
                        styles.iconBtn,
                        {
                          borderWidth: 1,
                          borderColor: theme.colors.borderStrong,
                          borderRadius: theme.radii.md,
                          backgroundColor: theme.colors.surfaceElevated,
                        },
                      ]}
                    >
                      <ChevronLeft size={18} color={theme.colors.textPrimary} strokeWidth={1.75} />
                    </Pressable>
                    <TextInput
                      value={physicalPageInput}
                      onChangeText={setPhysicalPageInput}
                      keyboardType="number-pad"
                      style={{
                        flex: 1,
                        minHeight: 46,
                        borderWidth: 1,
                        borderColor: theme.colors.borderStrong,
                        borderRadius: theme.radii.md,
                        paddingHorizontal: theme.spacing.md,
                        backgroundColor: theme.colors.surfaceElevated,
                        color: theme.colors.textPrimary,
                        fontSize: 16,
                        textAlign: 'center',
                      }}
                    />
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Next page"
                      onPress={() => {
                        const cur = Number.parseInt(physicalPageInput, 10) || 1;
                        const next = book.totalPages ? Math.min(book.totalPages, cur + 1) : cur + 1;
                        setPhysicalPageInput(String(next));
                        const pct = book.totalPages
                          ? Math.min(100, Math.round((next / book.totalPages) * 100))
                          : 0;
                        const ch = physicalChapterInput.trim() || `Page ${next}`;
                        void handleSaveProgress(String(next), pct, ch);
                      }}
                      style={[
                        styles.iconBtn,
                        {
                          borderWidth: 1,
                          borderColor: theme.colors.borderStrong,
                          borderRadius: theme.radii.md,
                          backgroundColor: theme.colors.surfaceElevated,
                        },
                      ]}
                    >
                      <ChevronRight size={18} color={theme.colors.textPrimary} strokeWidth={1.75} />
                    </Pressable>
                    <AppButton
                      label="Save"
                      onPress={async () => {
                        const page = Math.max(1, Number.parseInt(physicalPageInput, 10) || 1);
                        setPhysicalPageInput(String(page));
                        const pct = book.totalPages
                          ? Math.min(100, Math.round((page / book.totalPages) * 100))
                          : 0;
                        const ch = physicalChapterInput.trim() || `Page ${page}`;
                        await handleSaveProgress(String(page), pct, ch);
                        const sess = await recordReadingSession({
                          bookId: book.id,
                          startLocator: ch === `Page ${page}` ? `p. ${page}` : `${ch} · p. ${page}`,
                        });
                        setReadingHistory((prev) => [sess, ...prev].slice(0, 12));
                        showNotice(`Saved page ${page} & session locally.`);
                      }}
                    />
                  </View>
                  {book.totalPages ? (
                    <View
                      style={{
                        height: 4,
                        backgroundColor: theme.colors.border,
                        borderRadius: 2,
                        overflow: 'hidden',
                      }}
                    >
                      <View
                        style={{
                          height: 4,
                          width: `${currentLocator.percent}%`,
                          backgroundColor: theme.colors.accent,
                        }}
                      />
                    </View>
                  ) : null}
                </View>
              </Surface>

              {/* Quick actions matching digital reader capabilities */}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setPdfOcrBase64(null);
                    setPdfOcrLabel(null);
                    setOcrModalOpen(true);
                  }}
                  style={[
                    styles.selAction,
                    {
                      backgroundColor: theme.colors.accent,
                      borderRadius: theme.radii.md,
                      minHeight: 46,
                      paddingHorizontal: 16,
                    },
                  ]}
                >
                  <Camera size={16} color={theme.colors.onAccent} strokeWidth={1.75} />
                  <AppText variant="label" tone="onAccent">
                    Scan Page (OCR)
                  </AppText>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  onPress={() => setVoiceModalOpen(true)}
                  style={[
                    styles.selAction,
                    {
                      backgroundColor: theme.colors.surfaceSubtle,
                      borderWidth: 1,
                      borderColor: theme.colors.borderStrong,
                      borderRadius: theme.radii.md,
                      minHeight: 46,
                      paddingHorizontal: 16,
                    },
                  ]}
                >
                  <Mic size={16} color={theme.colors.accent} strokeWidth={1.75} />
                  <AppText variant="label" tone="accent">
                    Ask by Voice
                  </AppText>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Open Reading Chat"
                  onPress={() => {
                    if (isTabletSplit) {
                      setExplainContext(null);
                      setSideTab('chat');
                    } else {
                      openPhoneReadingChat();
                    }
                  }}
                  style={[
                    styles.selAction,
                    {
                      backgroundColor: theme.colors.accentSubtle,
                      borderWidth: 1,
                      borderColor: theme.colors.accent,
                      borderRadius: theme.radii.md,
                      minHeight: 46,
                      paddingHorizontal: 16,
                    },
                  ]}
                >
                  <MessageSquareText size={16} color={theme.colors.accent} strokeWidth={1.75} />
                  <AppText variant="label" tone="accent">
                    Reading Chat
                  </AppText>
                </Pressable>
              </View>

              {/* Reading History */}
              <Surface variant="bordered" padding="lg">
                <View style={{ gap: theme.spacing.sm }}>
                  <AppText variant="heading">Reading History</AppText>
                  {readingHistory.length === 0 ? (
                    <AppText variant="caption" tone="muted">
                      Tap Save after updating your chapter or page to record reading history
                      locally.
                    </AppText>
                  ) : (
                    readingHistory.slice(0, 6).map((s) => (
                      <View
                        key={s.id}
                        style={{
                          flexDirection: 'row',
                          justifyContent: 'space-between',
                          borderBottomWidth: 1,
                          borderBottomColor: theme.colors.border,
                          paddingVertical: 6,
                        }}
                      >
                        <AppText variant="bodySmall">{s.startLocator || 'Reading session'}</AppText>
                        <AppText variant="caption" tone="muted">
                          {new Date(s.startedAt).toLocaleDateString()}
                        </AppText>
                      </View>
                    ))
                  )}
                </View>
              </Surface>
            </ScrollView>
          ) : book?.format === 'pdf' ? (
            <View style={{ flex: 1 }}>
              {!pdfHasTextLayer ? (
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    backgroundColor: theme.colors.surfaceSubtle,
                    paddingVertical: 6,
                    paddingHorizontal: theme.spacing.lg,
                    borderBottomWidth: 1,
                    borderBottomColor: theme.colors.border,
                  }}
                >
                  <AppText variant="caption" tone="warning" style={{ flex: 1 }}>
                    {pdfMode === 'native'
                      ? 'Native streaming mode — use OCR Page to extract or explain text.'
                      : 'Scanned page — no embedded text layer detected.'}
                  </AppText>
                  <Pressable
                    accessibilityRole="button"
                    disabled={nativePdfOcrBusy}
                    onPress={handleOpenPdfOcr}
                    style={[
                      styles.selAction,
                      {
                        backgroundColor: theme.colors.accent,
                        borderRadius: theme.radii.sm,
                        opacity: nativePdfOcrBusy ? 0.6 : 1,
                      },
                    ]}
                  >
                    <Camera size={14} color={theme.colors.onAccent} strokeWidth={1.75} />
                    <AppText variant="caption" tone="onAccent">
                      Extract Text (OCR)
                    </AppText>
                  </Pressable>
                </View>
              ) : null}
              {pdfMode === 'native' ? (
                <ScrollView
                  style={{ flex: 1, backgroundColor: paperColors.background }}
                  contentContainerStyle={{
                    flexGrow: 1,
                    alignItems: 'center',
                    justifyContent: nativePdfPageImage ? 'flex-start' : 'center',
                    paddingVertical: 12,
                  }}
                >
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={pdfZoom > 1}
                    contentContainerStyle={{ alignItems: 'center', justifyContent: 'center' }}
                  >
                    {nativePdfPageImage ? (
                      (() => {
                        const baseW = Math.max(
                          280,
                          windowWidth - (isTabletSplit ? (wideInspector ? 440 : 340) : 0) - 16
                        );
                        const displayW = Math.round(baseW * pdfZoom);
                        const displayH = Math.round(
                          (displayW / Math.max(1, nativePdfPageImage.width)) *
                            nativePdfPageImage.height
                        );
                        return (
                          <Image
                            source={{ uri: nativePdfPageImage.uri }}
                            resizeMode="contain"
                            accessibilityLabel={`PDF page ${pdfPage} of ${pdfNumPages}`}
                            style={{
                              width: displayW,
                              height: displayH,
                              backgroundColor: '#FFFFFF',
                              opacity: nativePdfRendering ? 0.72 : 1,
                            }}
                          />
                        );
                      })()
                    ) : (
                      <AppText variant="bodySmall" tone="muted">
                        {nativePdfRendering ? 'Rendering page…' : 'Loading PDF page…'}
                      </AppText>
                    )}
                  </ScrollView>
                </ScrollView>
              ) : (
                <WebView
                  ref={pdfWebViewRef as React.RefObject<never>}
                  originWhitelist={['*']}
                  source={{ html: pdfShellHtml }}
                  javaScriptEnabled
                  textZoom={100}
                  setBuiltInZoomControls={false}
                  overScrollMode="never"
                  allowsLinkPreview={false}
                  nestedScrollEnabled
                  onMessage={handlePdfMessage}
                  style={{ flex: 1, backgroundColor: paperColors.background }}
                />
              )}
            </View>
          ) : epub ? (
            <WebView
              ref={epubWebViewRef as React.RefObject<never>}
              key={`${epubChapterIndex}-${paperTheme}-${urduScript}-${fontSize}-${lineHeightMultiplier}-${epubFontCss.length}-${chapterHighlightKey}`}
              originWhitelist={['*']}
              source={{ html: epubHtml }}
              javaScriptEnabled
              allowsLinkPreview={false}
              overScrollMode="never"
              onMessage={handleEpubMessage}
              style={{ flex: 1, backgroundColor: paperColors.background }}
            />
          ) : null}

          {selectedText.length > 0 ? (
            <View
              style={[
                styles.selectionBar,
                {
                  backgroundColor: theme.colors.surfaceElevated,
                  borderColor: theme.colors.borderStrong,
                  borderRadius: theme.radii.md,
                },
              ]}
            >
              <View style={styles.selectionHeaderRow}>
                <AppText variant="caption" tone="secondary" numberOfLines={2} style={{ flex: 1 }}>
                  “{selectedText}”
                </AppText>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Clear selection"
                  onPress={clearActiveSelection}
                  style={styles.clearSelBtn}
                >
                  <X size={16} color={theme.colors.textMuted} strokeWidth={1.75} />
                </Pressable>
              </View>
              <View style={styles.selectionActionsRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Highlight selected text"
                  onPress={() => void handleSaveHighlight()}
                  style={[styles.selAction, { backgroundColor: theme.colors.accentSubtle, borderRadius: theme.radii.sm }]}
                >
                  <Highlighter size={15} color={theme.colors.accent} strokeWidth={1.75} />
                  <AppText variant="caption" tone="accent">
                    Highlight
                  </AppText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Add selected text to note"
                  onPress={handleAddNoteFromSelection}
                  style={[styles.selAction, { backgroundColor: theme.colors.surfaceSubtle, borderRadius: theme.radii.sm }]}
                >
                  <FilePlus2 size={15} color={theme.colors.textPrimary} strokeWidth={1.75} />
                  <AppText variant="caption">Add Note</AppText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Explain selected text in Reading Chat"
                  onPress={handleExplainSelectionInChat}
                  style={[styles.selAction, { backgroundColor: theme.colors.surfaceSubtle, borderRadius: theme.radii.sm }]}
                >
                  <Sparkles size={15} color={theme.colors.highlight} strokeWidth={1.75} />
                  <AppText variant="caption" tone="highlight">
                    Explain
                  </AppText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Copy selected text"
                  onPress={handleCopySelection}
                  style={[styles.selAction, { backgroundColor: theme.colors.surfaceSubtle, borderRadius: theme.radii.sm }]}
                >
                  <Copy size={14} color={theme.colors.textSecondary} strokeWidth={1.75} />
                  <AppText variant="caption" tone="secondary">
                    Copy
                  </AppText>
                </Pressable>
              </View>
            </View>
          ) : null}

          {book && book.format !== 'physical' && !loading && !error ? (
            <View
              style={[
                styles.footer,
                {
                  backgroundColor: theme.colors.surface,
                  borderTopColor: theme.colors.border,
                  paddingBottom: Math.max(insets.bottom, 6),
                },
              ]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Previous page or chapter"
                disabled={book.format === 'pdf' ? pdfPage <= 1 : epubChapterIndex <= 0}
                onPress={() =>
                  book.format === 'pdf'
                    ? changePdfPage(pdfPage - 1)
                    : changeEpubChapter(epubChapterIndex - 1)
                }
                style={[
                  styles.iconBtn,
                  { opacity: (book.format === 'pdf' ? pdfPage <= 1 : epubChapterIndex <= 0) ? 0.35 : 1 },
                ]}
              >
                <ChevronLeft size={20} color={theme.colors.textPrimary} strokeWidth={1.75} />
              </Pressable>

              <AppText variant="caption" tone="secondary" style={{ flex: 1 }} align="center">
                {book.format === 'pdf'
                  ? `Page ${pdfPage}${pdfNumPages ? ` of ${pdfNumPages}` : ''} · ${Math.round(pdfZoom * 100)}%`
                  : epub
                    ? `Ch. ${epubChapterIndex + 1} / ${epub.chapters.length} · ${currentLocator.percent}%`
                    : ''}
              </AppText>

              {book.format === 'pdf' ? (
                <View style={{ flexDirection: 'row' }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Zoom out"
                    onPress={() => changePdfZoom(pdfZoom - 0.25)}
                    style={styles.iconBtn}
                  >
                    <Minus size={18} color={theme.colors.textPrimary} strokeWidth={1.75} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Zoom in"
                    onPress={() => changePdfZoom(pdfZoom + 0.25)}
                    style={styles.iconBtn}
                  >
                    <Plus size={18} color={theme.colors.textPrimary} strokeWidth={1.75} />
                  </Pressable>
                </View>
              ) : null}

              {!isTabletSplit ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Open Reading Chat"
                  onPress={openPhoneReadingChat}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                    minHeight: 36,
                    paddingHorizontal: 10,
                    marginHorizontal: 2,
                    borderRadius: theme.radii.sm,
                    borderWidth: 1,
                    borderColor: theme.colors.accent,
                    backgroundColor: theme.colors.accentSubtle,
                  }}
                >
                  <MessageSquareText size={14} color={theme.colors.accent} strokeWidth={1.75} />
                  <AppText variant="caption" tone="accent">
                    Chat
                  </AppText>
                </Pressable>
              ) : null}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Next page or chapter"
                disabled={
                  book.format === 'pdf'
                    ? pdfNumPages > 0 && pdfPage >= pdfNumPages
                    : epub
                      ? epubChapterIndex >= epub.chapters.length - 1
                      : false
                }
                onPress={() =>
                  book.format === 'pdf'
                    ? changePdfPage(pdfPage + 1)
                    : changeEpubChapter(epubChapterIndex + 1)
                }
                style={[
                  styles.iconBtn,
                  {
                    opacity: (
                      book.format === 'pdf'
                        ? pdfNumPages > 0 && pdfPage >= pdfNumPages
                        : epub
                          ? epubChapterIndex >= epub.chapters.length - 1
                          : false
                    )
                      ? 0.35
                      : 1,
                  },
                ]}
              >
                <ChevronRight size={20} color={theme.colors.textPrimary} strokeWidth={1.75} />
              </Pressable>
            </View>
          ) : null}
        </View>

        {isTabletSplit ? (
          <View style={[styles.splitInspector, { width: wideInspector ? 460 : 350 }]}>
            {explainContext ? (
              <ExplainSheet
                context={explainContext}
                isVoiceQuestion={explainIsVoice}
                onClose={() => {
                  setExplainContext(null);
                  setExplainIsVoice(false);
                }}
                onSaved={() => showNotice('Explanation saved privately.')}
                onNotesChanged={() => {
                  if (book) {
                    void listNotes(book.id).then((list) => setNotes(list));
                  }
                }}
              />
            ) : (
              renderSharedSideTabs('tablet_pane')
            )}
          </View>
        ) : null}
      </View>

      <ReaderSettingsModal visible={settingsOpen} onClose={() => setSettingsOpen(false)} />

      {!isTabletSplit ? (
        <Modal
          visible={inspectorOpen}
          transparent
          animationType="slide"
          onRequestClose={() => setInspectorOpen(false)}
        >
          <View style={styles.modalInspectorBackdrop}>
            <View
              style={[
                styles.modalInspectorSheet,
                {
                  backgroundColor: theme.colors.surface,
                  borderTopColor: theme.colors.border,
                  paddingBottom: Math.max(insets.bottom, 6),
                },
              ]}
            >
              {renderSharedSideTabs('phone_sheet')}
            </View>
          </View>
        </Modal>
      ) : null}

      {!isTabletSplit && explainContext ? (
        <Modal
          visible
          transparent
          animationType="slide"
          onRequestClose={() => setExplainContext(null)}
        >
          <View style={styles.modalInspectorBackdrop}>
            <View style={[styles.modalExplainSheet, { borderTopColor: theme.colors.border }]}>
              <ExplainSheet
                context={explainContext}
                isVoiceQuestion={explainIsVoice}
                onClose={() => {
                  setExplainContext(null);
                  setExplainIsVoice(false);
                }}
                onSaved={() => showNotice('Explanation saved privately.')}
                onNotesChanged={() => {
                  if (book) {
                    void listNotes(book.id).then((list) => setNotes(list));
                  }
                }}
              />
            </View>
          </View>
        </Modal>
      ) : null}

      <Modal
        visible={voiceModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setVoiceModalOpen(false)}
      >
        <View style={styles.modalInspectorBackdrop}>
          <View
            style={{
              backgroundColor: theme.colors.surface,
              borderTopWidth: 1,
              borderTopColor: theme.colors.border,
              maxHeight: '85%',
              paddingBottom: Math.max(insets.bottom, theme.spacing.lg),
            }}
          >
            <ScrollView
              contentContainerStyle={{ padding: theme.spacing.lg }}
              keyboardShouldPersistTaps="handled"
            >
              <VoiceComposer
                bookId={book?.id ?? null}
                bookTitle={book?.title ?? null}
                bookEdition={book?.edition ?? null}
                chapterLabel={currentLocator.label}
                locatorType={currentLocator.type}
                locatorValue={currentLocator.value}
                onClose={() => setVoiceModalOpen(false)}
                onNotesChanged={() => {
                  if (book) {
                    void listNotes(book.id).then((list) => setNotes(list));
                  }
                }}
                onAskAi={(spokenQuestion) => {
                  if (!book) return;
                  setVoiceModalOpen(false);
                  setExplainIsVoice(true);
                  setExplainContext({
                    bookId: book.id,
                    bookTitle: book.title,
                    bookAuthor: book.author,
                    bookEdition: book.edition,
                    chapterLabel: currentLocator.label,
                    locatorType: currentLocator.type,
                    locatorValue: currentLocator.value,
                    selectedText: spokenQuestion,
                  });
                }}
              />
            </ScrollView>
          </View>
        </View>
      </Modal>

      {book ? (
        <OcrCaptureModal
          visible={ocrModalOpen}
          bookId={book.id}
          bookTitle={book.title}
          bookEdition={book.edition}
          chapterLabel={currentLocator.label}
          locatorType={currentLocator.type}
          locatorValue={currentLocator.value}
          initialBase64={pdfOcrBase64}
          initialSourceLabel={pdfOcrLabel}
          onCaptureCurrentPage={
            book.format === 'pdf' ? captureCurrentPdfPageAfterConsent : undefined
          }
          onClose={() => {
            if (pendingPageCaptureRef.current) {
              clearTimeout(pendingPageCaptureRef.current.timer);
              pendingPageCaptureRef.current.resolve(null);
              pendingPageCaptureRef.current = null;
            }
            setOcrModalOpen(false);
            setPdfOcrBase64(null);
            setPdfOcrLabel(null);
          }}
          onExplainText={(text) => {
            setIncomingOcrPage({
              pageLabel: currentLocator.label,
              locatorValue: currentLocator.value,
              extractedText: text,
            });
            if (isTabletSplit) {
              setExplainContext(null);
              setSideTab('chat');
            } else {
              openPhoneReadingChat();
            }
          }}
          onSaveToNotes={async (title, body) => {
            const created = await addNote({
              bookId: book.id,
              title,
              body,
              locatorType: currentLocator.type,
              locatorValue: currentLocator.value,
              chapterLabel: currentLocator.label,
            });
            setNotes((prev) => [created, ...prev]);
          }}
          onNotice={showNotice}
        />
      ) : null}
      {!isTabletSplit && book && phoneChatOpen ? (
        <Modal
          visible
          transparent
          animationType="slide"
          onRequestClose={() => setPhoneChatOpen(false)}
        >
          <View style={styles.modalInspectorBackdrop}>
            <View
              style={[
                {
                  backgroundColor: theme.colors.surface,
                  borderTopColor: theme.colors.border,
                  borderTopWidth: 1,
                  height: phoneChatExpanded ? '96%' : '58%',
                  paddingBottom: Math.max(insets.bottom, 6),
                },
              ]}
            >
              <ReadingConversationPanel
                bookId={book.id}
                bookTitle={book.title}
                bookAuthor={book.author}
                bookEdition={book.edition}
                chapterLabel={currentLocator.label}
                locatorType={currentLocator.type}
                currentPageLabel={currentLocator.label}
                currentLocatorValue={currentLocator.value}
                incomingOcrPage={incomingOcrPage}
                onIncomingOcrConsumed={() => setIncomingOcrPage(null)}
                incomingSelection={incomingSelection}
                onIncomingSelectionConsumed={() => setIncomingSelection(null)}
                tempSessionRef={tempChatSessionRef}
                presentation="phone_sheet"
                expanded={phoneChatExpanded}
                onToggleExpand={() => setPhoneChatExpanded((v) => !v)}
                onClose={() => setPhoneChatOpen(false)}
                onNotesChanged={() => {
                  void listNotes(book.id).then((list) => setNotes(list));
                }}
              />
            </View>
          </View>
        </Modal>
      ) : null}
      {selectionNoteTarget && book ? (
        <SaveToNoteModal
          visible
          currentBookId={book.id}
          currentBookTitle={book.title}
          locatorType={currentLocator.type}
          locatorValue={selectionNoteTarget.locatorValue}
          chapterLabel={currentLocator.label}
          defaultNewTitle={selectionNoteTarget.title}
          formattedAddition={selectionNoteTarget.formattedAddition}
          onClose={() => setSelectionNoteTarget(null)}
          onSaved={(msg, updatedCurrentBook) => {
            showNotice(msg);
            if (updatedCurrentBook) {
              void listNotes(book.id).then((list) => setNotes(list));
            }
            clearActiveSelection();
          }}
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
    paddingHorizontal: 6,
    minHeight: 54,
    gap: 4,
  },
  iconBtn: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bodyRow: {
    flex: 1,
    flexDirection: 'row',
  },
  readerPane: {
    flex: 1,
  },
  splitInspector: {
    width: 340,
    flexShrink: 0,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: 1,
    paddingHorizontal: 8,
    minHeight: 50,
  },
  selectionBar: {
    marginHorizontal: 12,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    gap: 8,
  },
  selectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  selectionActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  clearSelBtn: {
    minWidth: 32,
    minHeight: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    minHeight: 36,
  },
  modalInspectorBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(18, 22, 20, 0.5)',
    justifyContent: 'flex-end',
  },
  modalInspectorSheet: {
    height: '72%',
    borderTopWidth: 1,
  },
  modalExplainSheet: {
    height: '84%',
    borderTopWidth: 1,
  },
});
