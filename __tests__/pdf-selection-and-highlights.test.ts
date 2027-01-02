import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';

import { buildOfflinePdfShellHtml } from '@/features/reader/readerHtml';
import { LOCAL_SCHEMA_VERSION, LOCAL_MIGRATIONS } from '@/data/sqlite/schema';
import { addHighlight, listHighlights } from '@/data/sqlite/repositories';
import type { HighlightRect } from '@/domain/models';

interface PdfShellApi {
  appendChunk: (s: string) => void;
  open: (page: number) => void;
  setHighlights: (
    byPageMap: Record<
      string,
      { id: string; text: string; color: string; rects?: HighlightRect[] | null }[]
    >
  ) => void;
  setTheme: (
    bg: string,
    text: string,
    muted: string,
    border: string,
    hBrass?: string,
    hEmerald?: string,
    hNeutral?: string
  ) => void;
  getSelectionPayload: () => {
    type: string;
    text: string;
    page: number;
    rects: HighlightRect[];
    beforeText: string;
    afterText: string;
  };
  copySelection: () => boolean;
  clearSelection: () => void;
}

describe('PDF text layer, RTL alignment, coordinate highlights & selection bridge', () => {
  it('defines additive SQLite migration v11 for highlights.rects_json and roundtrips normalized rects', async () => {
    expect(LOCAL_SCHEMA_VERSION).toBeGreaterThanOrEqual(11);
    const v11 = LOCAL_MIGRATIONS.find((m) => m.version === 11);
    expect(v11?.sql).toContain('ALTER TABLE highlights ADD COLUMN rects_json TEXT');

    const stored: Record<string, unknown>[] = [];
    const fakeDb = {
      runAsync: async (_sql: string, params: unknown[]) => {
        stored.push({
          id: params[0],
          user_id: params[1],
          book_id: params[2],
          selected_text: params[3],
          locator_type: params[4],
          locator_value: params[5],
          chapter_label: params[6],
          color: params[7],
          rects_json: params[8],
          visibility: 'private',
          created_at: params[9],
          updated_at: params[10],
        });
        return { changes: 1, lastInsertRowId: 1 };
      },
      getAllAsync: async () => stored,
    };

    const rects: HighlightRect[] = [
      { x: 0.12, y: 0.25, w: 0.64, h: 0.03 },
      { x: 0.12, y: 0.29, w: 0.41, h: 0.03 },
    ];
    const created = await addHighlight(
      {
        bookId: 'b1',
        selectedText: 'First line and second line of paragraph',
        locatorType: 'pdf_page',
        locatorValue: '7',
        chapterLabel: 'p. 7 / 120',
        color: 'brass',
        rects,
      },
      fakeDb as never
    );
    expect(created.rects).toEqual(rects);

    // Also verify legacy row with NULL rects and corrupted row with invalid JSON
    stored.push({
      id: 'legacy-1',
      user_id: 'local-guest',
      book_id: 'b1',
      selected_text: 'Legacy text',
      locator_type: 'pdf_page',
      locator_value: '7',
      chapter_label: 'p. 7',
      color: 'emerald',
      rects_json: null,
      visibility: 'private',
      created_at: '2027-01-01T00:00:00Z',
      updated_at: '2027-01-01T00:00:00Z',
    });
    stored.push({
      id: 'corrupt-1',
      user_id: 'local-guest',
      book_id: 'b1',
      selected_text: 'Bad json',
      locator_type: 'pdf_page',
      locator_value: '7',
      chapter_label: 'p. 7',
      color: 'neutral',
      rects_json: '{not-json',
      visibility: 'private',
      created_at: '2027-01-01T00:00:00Z',
      updated_at: '2027-01-01T00:00:00Z',
    });

    const loaded = await listHighlights('b1', fakeDb as never);
    expect(loaded[0]?.rects).toEqual(rects);
    expect(loaded[1]?.rects).toBeNull();
    expect(loaded[2]?.rects).toBeNull();
  });

  it('renders RTL spans with exact right-anchored visual bounds, resolves stylesMap font family, and preserves EOL breaks', async () => {
    const html = buildOfflinePdfShellHtml('canvas');
    const posted: { type: string; hasTextLayer?: boolean }[] = [];

    const dom = new JSDOM(html, {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(win) {
        const fakeCtx = {
          setTransform: () => {},
          // Intentionally make measured width (80) differ from targetW (168) -> scaleX = 2.1, verifying RTL edge compensation!
          measureText: () => ({ width: 80 }),
          font: '',
        };
        (win.HTMLCanvasElement.prototype as unknown as { getContext: () => unknown }).getContext = () =>
          fakeCtx;
        (win as unknown as { ReactNativeWebView: { postMessage: (s: string) => void } }).ReactNativeWebView = {
          postMessage: (s: string) => posted.push(JSON.parse(s)),
        };
        (win as unknown as { pdfjsWorker: object }).pdfjsWorker = {};
        (win as unknown as { pdfjsLib: unknown }).pdfjsLib = {
          Util: {
            transform: (_a: number[], b: number[]) => b,
          },
          getDocument: () => ({
            promise: Promise.resolve({
              numPages: 3,
              getPage: () =>
                Promise.resolve({
                  getViewport: ({ scale }: { scale: number }) => ({
                    width: 600 * scale,
                    height: 800 * scale,
                    transform: [scale, 0, 0, scale, 0, 0],
                  }),
                  render: () => ({ promise: Promise.resolve(), cancel: () => {} }),
                  getTextContent: () =>
                    Promise.resolve({
                      styles: {
                        g_d0_f1: { fontFamily: 'serif' },
                        g_d0_f2: { fontFamily: 'Noto Naskh Arabic, serif' },
                      },
                      items: [
                        {
                          str: 'Seeking knowledge',
                          dir: 'ltr',
                          width: 100,
                          fontName: 'g_d0_f1',
                          hasEOL: true,
                          transform: [14, 0, 0, 14, 50, 100],
                        },
                        {
                          str: 'بِسْمِ اللَّهِ',
                          dir: 'rtl',
                          width: 100,
                          fontName: 'g_d0_f2',
                          hasEOL: true,
                          transform: [16, 0, 0, 16, 200, 140],
                        },
                      ],
                    }),
                }),
            }),
          }),
        };
      },
    });

    const api = (dom.window as unknown as { __IQRA_PDF__: PdfShellApi }).__IQRA_PDF__;
    api.appendChunk('AAAA');
    api.open(1);
    await new Promise((r) => setTimeout(r, 80));

    const textLayer = dom.window.document.getElementById('text-layer')!;
    const spans = textLayer.querySelectorAll('span');
    expect(spans.length).toBe(2);

    // Uses resolved style fontFamily instead of raw PDF internal ID g_d0_f1
    expect((spans[0] as HTMLElement).style.fontFamily).toBe('serif');
    expect((spans[0] as HTMLElement).style.transformOrigin).toBe('0% 0%');

    // RTL span anchored right (100% 0%) with compensated left so scaled box matches [tx[4], tx[4] + targetW]
    const rtlSpan = spans[1] as HTMLElement;
    expect(rtlSpan.dir).toBe('rtl');
    expect(rtlSpan.style.transformOrigin).toBe('100% 0%');
    expect(rtlSpan.style.fontFamily).toContain('Noto Naskh Arabic');
    // scroller.clientWidth is 0 in jsdom -> containerWidth = max(280, innerWidth - 16) = 1008; fitScale = 1008 / 600 = 1.68
    const fitScale = Math.max(280, dom.window.innerWidth - 16) / 600;
    const expectedTargetW = 100 * fitScale;
    const expectedLeft = 200 + expectedTargetW - 80;
    expect(rtlSpan.style.transform).toBe(`scaleX(${(expectedTargetW / 80).toFixed(4)})`);
    expect(parseFloat(rtlSpan.style.left)).toBeCloseTo(expectedLeft, 0);

    // Preserves newline separators between hasEOL items for multi-line paragraph selection
    expect(textLayer.textContent).toBe('Seeking knowledge\nبِسْمِ اللَّهِ\n');
    expect(posted.some((m) => m.type === 'pageRendered' && m.hasTextLayer === true)).toBe(true);
    dom.window.close();
  });

  it('renders coordinate-based highlights in dedicated #highlight-layer without mutating #text-layer, surviving theme & delete', () => {
    const html = buildOfflinePdfShellHtml('canvas');
    const dom = new JSDOM(html, { runScripts: 'dangerously' });
    const api = (dom.window as unknown as { __IQRA_PDF__: PdfShellApi }).__IQRA_PDF__;

    const textLayer = dom.window.document.getElementById('text-layer')!;
    const s1 = dom.window.document.createElement('span');
    s1.textContent = 'Word one repeated ';
    const s2 = dom.window.document.createElement('span');
    s2.textContent = 'Word one repeated';
    textLayer.appendChild(s1);
    textLayer.appendChild(s2);

    api.setHighlights({
      '1': [
        {
          id: 'coord-hl-1',
          text: 'Word one repeated',
          color: 'emerald',
          rects: [{ x: 0.45, y: 0.3, w: 0.25, h: 0.04 }],
        },
      ],
    });

    // Dedicated overlay renders exact percentage coords without touching textLayer nodes!
    const boxes = dom.window.document.querySelectorAll('#highlight-layer .iqra-rect-hl');
    expect(boxes.length).toBe(1);
    expect((boxes[0] as HTMLElement).style.left).toBe('45%');
    expect((boxes[0] as HTMLElement).style.top).toBe('30%');
    expect((boxes[0] as HTMLElement).style.width).toBe('25%');
    expect((boxes[0] as HTMLElement).style.height).toBe('4%');
    expect(textLayer.querySelectorAll('mark').length).toBe(0);

    // Live theme switch updates background wash without dropping coordinate highlight
    api.setTheme('#121614', '#ECE7DC', '#969E95', '#2F3B34', 'rgba(209,174,110,0.28)', 'rgba(106,184,155,0.25)');
    expect(dom.window.document.querySelectorAll('#highlight-layer .iqra-rect-hl').length).toBe(1);

    // Removing highlight clears overlay cleanly
    api.setHighlights({});
    expect(dom.window.document.querySelectorAll('#highlight-layer .iqra-rect-hl').length).toBe(0);
    dom.window.close();
  });

  it('extracts normalized [0,1] rects, surrounding before/after context, and handles copy/clear cleanly', () => {
    const html = buildOfflinePdfShellHtml('canvas');
    const posted: { type: string; ok?: boolean; text?: string }[] = [];
    const dom = new JSDOM(html, {
      runScripts: 'dangerously',
      beforeParse(win) {
        (win as unknown as { ReactNativeWebView: { postMessage: (s: string) => void } }).ReactNativeWebView = {
          postMessage: (s: string) => posted.push(JSON.parse(s)),
        };
        (win.document as unknown as { execCommand: (cmd: string) => boolean }).execCommand = (cmd) =>
          cmd === 'copy';
      },
    });
    const api = (dom.window as unknown as { __IQRA_PDF__: PdfShellApi }).__IQRA_PDF__;

    const surface = dom.window.document.getElementById('page-surface')!;
    surface.getBoundingClientRect = () =>
      ({ left: 10, top: 20, right: 510, bottom: 820, width: 500, height: 800, x: 10, y: 20, toJSON: () => {} }) as DOMRect;

    const textLayer = dom.window.document.getElementById('text-layer')!;
    const s = dom.window.document.createElement('span');
    s.textContent = 'Before context. Selected passage here. After context.';
    textLayer.appendChild(s);

    const rng = dom.window.document.createRange();
    rng.setStart(s.firstChild!, 16);
    rng.setEnd(s.firstChild!, 38);
    rng.getClientRects = () =>
      [
        { left: 60, top: 100, right: 180, bottom: 120, width: 120, height: 20 },
        { left: 182, top: 101, right: 260, bottom: 120, width: 78, height: 19 },
      ] as unknown as DOMRectList;

    const sel = dom.window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(rng);

    const payload = api.getSelectionPayload();
    expect(payload.text).toBe('Selected passage here.');
    expect(payload.page).toBe(1);
    expect(payload.beforeText).toBe('Before context.');
    expect(payload.afterText).toBe('After context.');
    // Adjacent same-line fragments merge into a single clean normalized rect!
    expect(payload.rects).toHaveLength(1);
    expect(payload.rects[0]!.x).toBeCloseTo(0.1, 3);
    expect(payload.rects[0]!.y).toBeCloseTo(0.1, 3);
    expect(payload.rects[0]!.w).toBeCloseTo(0.4, 3);
    expect(payload.rects[0]!.h).toBeCloseTo(0.025, 3);

    expect(api.copySelection()).toBe(true);
    expect(posted.some((m) => m.type === 'copied' && m.ok === true)).toBe(true);

    api.clearSelection();
    expect(api.getSelectionPayload().text).toBe('');
    dom.window.close();
  });

  it('wires Highlight, Add Note, Explain (into Reading Chat), Copy, WebView textZoom=100, and pinned passage follow-ups', () => {
    const readerSrc = fs.readFileSync(path.resolve('src/app/reader/[bookId].tsx'), 'utf8');
    const chatSrc = fs.readFileSync(
      path.resolve('src/features/ai/ReadingConversationPanel.tsx'),
      'utf8'
    );

    // Selection toolbar exposes all 4 required actions + Clear
    expect(readerSrc).toContain('accessibilityLabel="Highlight selected text"');
    expect(readerSrc).toContain('accessibilityLabel="Add selected text to note"');
    expect(readerSrc).toContain('accessibilityLabel="Explain selected text in Reading Chat"');
    expect(readerSrc).toContain('accessibilityLabel="Copy selected text"');
    expect(readerSrc).toContain('accessibilityLabel="Clear selection"');

    // PDF WebView stability props preventing Android font-scale drift & gesture conflicts
    expect(readerSrc).toContain('textZoom={100}');
    expect(readerSrc).toContain('setBuiltInZoomControls={false}');
    expect(readerSrc).toContain('overScrollMode="never"');
    expect(readerSrc).toContain('nestedScrollEnabled');

    // Explain routes exact passage + surrounding context straight into Reading Chat (no manual copy-paste)
    expect(readerSrc).toContain('setIncomingSelection(selectionPayload)');
    expect(readerSrc).toContain('beforeText: selectionBeforeText');
    expect(readerSrc).toContain('afterText: selectionAfterText');

    // Reading Chat pins activePassageCtx and routes explain vs general/follow-up separately
    expect(chatSrc).toContain('ACTIVE PASSAGE ·');
    expect(chatSrc).toContain('setActivePassageCtx(incomingSelection)');
    expect(chatSrc).toContain('accessibilityLabel="Clear active passage context"');
    expect(chatSrc).toContain("task: 'explain_selection'");
    expect(chatSrc).toContain('sharedAiRouter.answerReadingQuestion(');

    // Scanned-page OCR stays consent-based & distinct
    expect(readerSrc).toContain('captureCurrentPdfPageAfterConsent');
    expect(readerSrc).toContain('Extract Text (OCR)');
  });

  it('preserves active PDF DOM selection across same-page zoom/resize re-renders and avoids resting will-change: transform', async () => {
    const html = buildOfflinePdfShellHtml('canvas');
    // No resting will-change: transform on #page-surface CSS (avoids Android WebView selection handle glitches)
    const cssPart = html.slice(0, html.indexOf('<script>'));
    expect(cssPart).not.toContain('will-change: transform');

    const posted: { type: string; text?: string; page?: number }[] = [];
    const dom = new JSDOM(html, {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(win) {
        const fakeCtx = {
          setTransform: () => {},
          measureText: () => ({ width: 90 }),
          font: '',
        };
        (win.HTMLCanvasElement.prototype as unknown as { getContext: () => unknown }).getContext = () =>
          fakeCtx;
        (win as unknown as { ReactNativeWebView: { postMessage: (s: string) => void } }).ReactNativeWebView = {
          postMessage: (s: string) => posted.push(JSON.parse(s)),
        };
        (win as unknown as { pdfjsWorker: object }).pdfjsWorker = {};
        (win as unknown as { pdfjsLib: unknown }).pdfjsLib = {
          Util: { transform: (_a: number[], b: number[]) => b },
          getDocument: () => ({
            promise: Promise.resolve({
              numPages: 2,
              getPage: () =>
                Promise.resolve({
                  getViewport: ({ scale }: { scale: number }) => ({
                    width: 600 * scale,
                    height: 800 * scale,
                    transform: [scale, 0, 0, scale, 0, 0],
                  }),
                  render: () => ({ promise: Promise.resolve(), cancel: () => {} }),
                  getTextContent: () =>
                    Promise.resolve({
                      styles: { f1: { fontFamily: 'serif' } },
                      items: [
                        { str: 'First sentence here.', dir: 'ltr', width: 120, fontName: 'f1', hasEOL: true, transform: [14, 0, 0, 14, 40, 80] },
                        { str: 'Second sentence here.', dir: 'ltr', width: 130, fontName: 'f1', hasEOL: false, transform: [14, 0, 0, 14, 40, 110] },
                      ],
                    }),
                }),
            }),
          }),
        };
      },
    });

    const api = (dom.window as unknown as { __IQRA_PDF__: PdfShellApi & { setZoom: (z: number) => void } }).__IQRA_PDF__;
    api.appendChunk('AAAA');
    api.open(1);
    await new Promise((r) => setTimeout(r, 60));

    const spans = dom.window.document.querySelectorAll('#text-layer span');
    const rng = dom.window.document.createRange();
    rng.setStart(spans[0]!.firstChild!, 6);
    rng.setEnd(spans[1]!.firstChild!, 6);
    const sel = dom.window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(rng);
    expect(api.getSelectionPayload().text).toContain('sentence here.');

    // Trigger zoom re-render on SAME page (preserveScroll: true)
    posted.length = 0;
    api.setZoom(1.5);
    await new Promise((r) => setTimeout(r, 60));

    // Selection MUST survive the zoom re-render and be reposted to React Native!
    expect(api.getSelectionPayload().text).toBe('sentence here.\nSecond');
    expect(posted.some((m) => m.type === 'selection' && m.text === 'sentence here.\nSecond')).toBe(true);
    dom.window.close();
  });

  it('scopes Room Knowledge duplicate checks by author_id matching Postgres RLS unique index', () => {
    const repoSrc = fs.readFileSync(path.resolve('src/data/sqlite/roomRepositories.ts'), 'utf8');
    const svcSrc = fs.readFileSync(path.resolve('src/features/rooms/roomsService.ts'), 'utf8');
    expect(repoSrc).toContain('room_id = ? AND author_id = ? AND source_digest = ?');
    expect(repoSrc).toContain('export async function upsertCachedSharedItem');
    expect(svcSrc).toContain('hasCachedSharedItemWithDigest(\n    input.roomId,\n    sourceDigest,\n    user?.id ?? null');
    expect(svcSrc).toContain('upsertCachedSharedItem(');
  });
});
