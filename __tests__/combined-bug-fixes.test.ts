import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';

import {
  DEFAULT_NVIDIA_REASONING_EFFORT,
  generateWithNvidia,
  testNvidiaConnection,
} from '@/features/ai/adapters/nvidiaAdapter';
import { executeXhrRequest, mapHttpStatusToError } from '@/features/ai/adapters/sseTransport';
import { getModelsForProvider } from '@/features/ai/modelRegistry';
import { createAiRouter } from '@/features/ai/router';
import { AiProviderError } from '@/features/ai/types';
import { buildOfflinePdfShellHtml } from '@/features/reader/readerHtml';
import {
  prepareSharedRoomBookForReader,
  removeAllRoomSharedStorageObjects,
  ROOM_BOOK_SIGNED_URL_TTL_SECONDS,
  shareBookFileWithRoom,
  unshareBookFromRoom,
} from '@/features/rooms/sharedBookService';
import type { BookWithProgress } from '@/domain/models';

const VALID_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
const VALID_SHA = crypto.createHash('sha256').update(VALID_BYTES).digest('hex');
const WRONG_SHA = 'f'.repeat(64);

const mockUpsertSharedReaderBook = jest.fn(async () => 'room-shared:room-1');
const mockGetCurrentAuthUser = jest.fn(async () => ({ id: 'owner-a', email: 'a@test.local' }));
const mockStorageUpload = jest.fn();
const mockStorageCreateSignedUploadUrl = jest.fn();
const mockStorageRemove = jest.fn(async () => ({ data: [], error: null }));
const mockStorageList = jest.fn();
const mockStorageCreateSignedUrl = jest.fn();
const mockDbSelectMaybeSingle = jest.fn();
const mockDbUpsertSingle = jest.fn();
const mockDbDeleteEq = jest.fn(async () => ({ error: null }));
const mockDbEventInsert = jest.fn(async () => ({ error: null }));
const mockFileWrite = jest.fn();
const mockFileDelete = jest.fn();
const mockFileBytes = jest.fn(async () => VALID_BYTES);
const mockDownloadAsync = jest.fn();
const mockDirDelete = jest.fn();
const mockSha256LocalFile = jest.fn<Promise<string | null>, [string]>(async () => VALID_SHA);
const mockLegacyUploadAsync = jest.fn();

jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digest: async (_alg: string, data: Uint8Array) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const nodeCrypto = require('node:crypto') as typeof import('node:crypto');
    const h = nodeCrypto.createHash('sha256').update(data).digest();
    return h.buffer.slice(h.byteOffset, h.byteOffset + h.byteLength);
  },
}));

jest.mock('../modules/iqra-installer/src', () => ({
  sha256LocalFile: (uri: string) => mockSha256LocalFile(uri),
}));

jest.mock('@/data/sqlite/repositories', () => ({
  upsertSharedRoomReaderBook: (...args: unknown[]) => mockUpsertSharedReaderBook(...(args as [])),
}));

jest.mock('@/features/rooms/roomsService', () => ({
  RoomAccessDeniedError: class RoomAccessDeniedError extends Error {
    constructor(msg = 'Access denied') {
      super(msg);
      this.name = 'RoomAccessDeniedError';
    }
  },
  getCurrentAuthUser: () => mockGetCurrentAuthUser(),
}));

jest.mock('expo-file-system/legacy', () => ({
  FileSystemUploadType: { BINARY_CONTENT: 0 },
  uploadAsync: (...args: unknown[]) => mockLegacyUploadAsync(...args),
}));

jest.mock('expo-file-system', () => {
  class MockDir {
    uri = 'file:///cache/iqra-room-books/room-1';
    exists = true;
    create() {}
    delete() {
      mockDirDelete(this.uri);
    }
  }
  class MockFile {
    uri: string;
    exists: boolean;
    size: number;
    constructor(...parts: unknown[]) {
      const joined = parts
        .map((p) => (p && typeof p === 'object' && 'uri' in p ? String((p as { uri: string }).uri) : String(p)))
        .join('/');
      this.uri = joined;
      this.exists = joined.includes('iqra-books/');
      this.size = this.exists ? 4 : 0;
    }
    async bytes() {
      return mockFileBytes();
    }
    write(data: Uint8Array) {
      mockFileWrite(data.byteLength);
      this.exists = true;
      this.size = data.byteLength;
    }
    delete() {
      mockFileDelete(this.uri);
      this.exists = false;
      this.size = 0;
    }
    static createDownloadTask(_url: string, _dest: MockFile) {
      return {
        downloadAsync: () => mockDownloadAsync(),
      };
    }
  }
  return {
    Directory: MockDir,
    File: MockFile,
    Paths: { cache: { uri: 'file:///cache' } },
  };
});

jest.mock('@/data/supabase/client', () => ({
  getSupabaseClient: () => ({
    storage: {
      from: () => ({
        upload: mockStorageUpload,
        createSignedUploadUrl: mockStorageCreateSignedUploadUrl,
        remove: mockStorageRemove,
        list: mockStorageList,
        createSignedUrl: mockStorageCreateSignedUrl,
      }),
    },
    from: (table: string) => {
      if (table === 'room_events') {
        return { insert: mockDbEventInsert };
      }
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: mockDbSelectMaybeSingle,
          }),
        }),
        upsert: () => ({
          select: () => ({
            single: mockDbUpsertSingle,
          }),
        }),
        delete: () => ({
          eq: mockDbDeleteEq,
        }),
      };
    },
  }),
}));

const SAMPLE_BOOK: BookWithProgress = {
  id: 'book-1',
  ownerId: 'local-guest',
  title: 'Riyad as-Salihin',
  author: 'Imam al-Nawawi',
  description: null,
  language: 'ar',
  format: 'pdf',
  shelf: 'hadith',
  edition: 'Darussalam',
  totalPages: 400,
  sourceType: 'user_import',
  localUri: 'file:///docs/iqra-books/riyad.pdf',
  fileName: 'riyad.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 4,
  checksum: VALID_SHA,
  fileStatus: 'ready',
  createdAt: '2027-01-01T00:00:00Z',
  updatedAt: '2027-01-01T00:00:00Z',
  progress: null,
};

describe('Review Finding 1 — NVIDIA streaming, reasoning-only SSE & 404 fallback', () => {
  const origFetch = global.fetch;
  const origXhr = global.XMLHttpRequest;

  afterEach(() => {
    global.fetch = origFetch;
    global.XMLHttpRequest = origXhr;
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('registers ONLY z-ai/glm-5.3-flash, sends reasoning_effort=low, and omits clear_thinking', async () => {
    expect(getModelsForProvider('nvidia').map((m) => m.id)).toEqual(['z-ai/glm-5.3-flash']);
    expect(DEFAULT_NVIDIA_REASONING_EFFORT).toBe('low');

    let capturedBody: Record<string, unknown> | null = null;
    global.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return {
        status: 200,
        headers: { get: () => 'application/json' },
        text: async () =>
          JSON.stringify({
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: '{"extracted_text":"بِسْمِ اللَّهِ","detected_script":"ar","warnings":[]}',
                },
              },
            ],
          }),
      };
    }) as unknown as typeof fetch;

    const out = await generateWithNvidia({
      apiKey: 'nvapi-test-key',
      model: 'z-ai/glm-5.3-flash',
      prompt: { promptVersion: 'ocr', systemPrompt: 'sys', userPrompt: 'extract' },
      maxOutputTokens: 1200,
      timeoutMs: 10_000,
      inlineMedia: { mimeType: 'image/jpeg', data: 'SUQz' },
    });

    expect(out.model).toBe('z-ai/glm-5.3-flash');
    expect(capturedBody!.reasoning_effort).toBe('low');
    expect(capturedBody!.chat_template_kwargs).toBeUndefined();
    expect(capturedBody!.clear_thinking).toBeUndefined();
  });

  it('does NOT clear firstTokenTimer on reasoning_content or keep-alive comments, and times out cleanly', async () => {
    jest.useFakeTimers();

    class ReasoningOnlyHangXhr {
      status = 200;
      responseText = '';
      onprogress: (() => void) | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;
      open() {}
      setRequestHeader() {}
      getResponseHeader(name: string) {
        return name.toLowerCase() === 'content-type' ? 'text/event-stream' : null;
      }
      abort() {
        this.onabort?.();
      }
      send() {
        // Keep-alive + reasoning only — NO actual delta.content ever arrives
        this.responseText =
          ': keep-alive\n\ndata: {"choices":[{"delta":{"reasoning_content":"thinking forever"}}]}\n\n';
        this.onprogress?.();
      }
    }
    global.XMLHttpRequest = ReasoningOnlyHangXhr as unknown as typeof XMLHttpRequest;

    const promise = executeXhrRequest('nvidia', {
      url: 'https://integrate.api.nvidia.com/v1/chat/completions',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      firstTokenTimeoutMs: 5_000,
      timeoutMs: 45_000,
      onSseDataLine: (data) => {
        const parsed = JSON.parse(data) as { choices?: { delta?: { content?: string } }[] };
        return Boolean(parsed.choices?.[0]?.delta?.content);
      },
    });

    jest.advanceTimersByTime(5_100);
    await expect(promise).rejects.toMatchObject({
      kind: 'timeout',
      message: expect.stringMatching(/did not start responding within 5s/i),
    });
  });

  it('reports reasoning-only completed SSE stream cleanly without parsing raw SSE as JSON', async () => {
    class ReasoningOnlyDoneXhr {
      status = 200;
      responseText = '';
      onprogress: (() => void) | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;
      open() {}
      setRequestHeader() {}
      getResponseHeader(name: string) {
        return name.toLowerCase() === 'content-type' ? 'text/event-stream' : null;
      }
      abort() {
        this.onabort?.();
      }
      send() {
        this.responseText =
          'data: {"choices":[{"delta":{"reasoning_content":"internal thought"},"finish_reason":"length"}]}\n\ndata: [DONE]\n\n';
        this.onprogress?.();
        this.onload?.();
      }
    }
    global.XMLHttpRequest = ReasoningOnlyDoneXhr as unknown as typeof XMLHttpRequest;

    await expect(
      generateWithNvidia({
        apiKey: 'nvapi-test-key',
        model: 'z-ai/glm-5.3-flash',
        prompt: { promptVersion: 't', systemPrompt: 'sys', userPrompt: 'hi' },
        maxOutputTokens: 200,
        timeoutMs: 5_000,
        enableStreaming: true,
      })
    ).rejects.toThrow(/spent its token budget reasoning/i);
  });

  it('classifies HTTP 404 as provider_unavailable so shared router falls back cleanly', async () => {
    const mapped = mapHttpStatusToError({
      provider: 'nvidia',
      status: 404,
      retryAfterMs: null,
      bodyText: JSON.stringify({ message: 'Model not found' }),
    });
    expect(mapped.kind).toBe('provider_unavailable');

    global.fetch = jest.fn(async () => ({
      status: 200,
      headers: { get: () => 'application/json' },
      text: async () => JSON.stringify({ data: [{ id: 'other/model' }] }),
    })) as unknown as typeof fetch;

    const check = await testNvidiaConnection({
      apiKey: 'nvapi-valid-key',
      model: 'z-ai/glm-5.3-flash',
    });
    expect(check.ok).toBe(false);
    if (!check.ok) {
      expect(check.error.kind).toBe('provider_unavailable');
      expect(check.error.statusCode).toBe(404);
    }

    const callNvidia = jest.fn(async () => {
      throw new AiProviderError({
        kind: 'provider_unavailable',
        provider: 'nvidia',
        statusCode: 404,
        message: 'Model unavailable',
      });
    });
    const callGemini = jest.fn(async () => ({
      rawText: 'Fallback succeeded',
      model: 'gemini-3.5-flash-lite',
      timeToFirstTokenMs: 100,
      streamed: false,
    }));

    const router = createAiRouter({
      getKey: async () => 'key',
      callGemini,
      callNvidia,
    });
    const routed = await router.executeTask({
      requestId: 'fb-404',
      taskName: 'explain',
      modality: 'text',
      preferredProvider: 'nvidia',
      systemPrompt: 'sys',
      userPrompt: 'usr',
      maxOutputTokens: 400,
      settings: {
        geminiEnabled: true,
        nvidiaEnabled: true,
        allowFallbackOnInvalidKey: false,
        geminiModel: 'gemini-3.5-flash-lite',
        nvidiaModel: 'z-ai/glm-5.3-flash',
        defaultLanguage: 'en',
      },
    });
    expect(routed.provider).toBe('gemini');
    expect(routed.usedFallback).toBe(true);
    expect(routed.rawText).toBe('Fallback succeeded');
  });
});

describe('Review Finding 2 — Shared Room Books streaming, SHA-256 & paginated cleanup', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetCurrentAuthUser.mockResolvedValue({ id: 'owner-a', email: 'a@test.local' });
    mockSha256LocalFile.mockResolvedValue(VALID_SHA);
  });

  it('streams uploads via signed upload URL without buffering bytes into JS memory', async () => {
    mockDbSelectMaybeSingle.mockResolvedValueOnce({ data: null, error: null });
    mockStorageCreateSignedUploadUrl.mockResolvedValueOnce({
      data: { signedUrl: 'https://proj.supabase.co/storage/v1/upload/sign/room-books/test.pdf?t=1' },
      error: null,
    });
    mockLegacyUploadAsync.mockResolvedValueOnce({ status: 200 });
    mockDbUpsertSingle.mockResolvedValueOnce({
      data: {
        room_id: 'room-1',
        uploaded_by: 'owner-a',
        storage_path: `room-1/${VALID_SHA.slice(0, 16)}.pdf`,
        file_name: 'riyad.pdf',
        book_format: 'pdf',
        size_bytes: 4,
        checksum: VALID_SHA,
        book_title: 'Riyad as-Salihin',
      },
      error: null,
    });

    const res = await shareBookFileWithRoom({
      roomId: 'room-1',
      book: SAMPLE_BOOK,
      rightsConfirmed: true,
    });
    expect(res.deduplicated).toBe(false);
    expect(mockLegacyUploadAsync).toHaveBeenCalledTimes(1);
    expect(mockFileBytes).not.toHaveBeenCalled();
    expect(mockStorageUpload).not.toHaveBeenCalled();
  });

  it('paginates Storage cleanup beyond 100 objects when deleting a room', async () => {
    const batch1 = Array.from({ length: 100 }, (_, i) => ({ name: `f-${i}.pdf` }));
    const batch2 = Array.from({ length: 25 }, (_, i) => ({ name: `f-${100 + i}.pdf` }));
    mockStorageList
      .mockResolvedValueOnce({ data: batch1, error: null })
      .mockResolvedValueOnce({ data: batch2, error: null });

    const count = await removeAllRoomSharedStorageObjects('room-1');
    expect(count).toBe(125);
    expect(mockStorageList).toHaveBeenCalledTimes(2);
    expect(mockStorageRemove).toHaveBeenCalledTimes(2);
    expect(mockDirDelete).toHaveBeenCalled();
  });

  it('streams downloads and rejects/deletes files on SHA-256 mismatch', async () => {
    mockDbSelectMaybeSingle.mockResolvedValueOnce({
      data: {
        room_id: 'room-1',
        uploaded_by: 'owner-a',
        storage_path: 'room-1/abc.pdf',
        file_name: 'riyad.pdf',
        book_format: 'pdf',
        size_bytes: 4,
        checksum: VALID_SHA,
        book_title: 'Riyad as-Salihin',
      },
      error: null,
    });
    mockStorageCreateSignedUrl.mockResolvedValueOnce({
      data: { signedUrl: 'https://proj.supabase.co/storage/v1/object/sign/room-books/abc.pdf?token=xyz' },
      error: null,
    });
    mockDownloadAsync.mockResolvedValueOnce({
      uri: 'file:///cache/iqra-room-books/room-1/shared.pdf',
      exists: true,
      size: 4,
      delete: () => mockFileDelete('file:///cache/iqra-room-books/room-1/shared.pdf'),
    });
    mockSha256LocalFile.mockResolvedValueOnce(WRONG_SHA);

    await expect(prepareSharedRoomBookForReader({ roomId: 'room-1' })).rejects.toThrow(
      /SHA-256 mismatch/i
    );
    expect(mockFileDelete).toHaveBeenCalledWith('file:///cache/iqra-room-books/room-1/shared.pdf');
    expect(mockUpsertSharedReaderBook).not.toHaveBeenCalled();

    // Valid download succeeds with short-lived signed URL
    mockDbSelectMaybeSingle.mockResolvedValueOnce({
      data: {
        room_id: 'room-1',
        uploaded_by: 'owner-a',
        storage_path: 'room-1/abc.pdf',
        file_name: 'riyad.pdf',
        book_format: 'pdf',
        size_bytes: 4,
        checksum: VALID_SHA,
        book_title: 'Riyad as-Salihin',
      },
      error: null,
    });
    mockStorageCreateSignedUrl.mockResolvedValueOnce({
      data: { signedUrl: 'https://proj.supabase.co/storage/v1/object/sign/room-books/abc.pdf?token=ok' },
      error: null,
    });
    mockDownloadAsync.mockResolvedValueOnce({
      uri: 'file:///cache/iqra-room-books/room-1/shared.pdf',
      exists: true,
      size: 4,
      delete: () => mockFileDelete('file:///cache/iqra-room-books/room-1/shared.pdf'),
    });
    mockSha256LocalFile.mockResolvedValueOnce(VALID_SHA);

    const ok = await prepareSharedRoomBookForReader({ roomId: 'room-1' });
    expect(mockStorageCreateSignedUrl).toHaveBeenLastCalledWith(
      'room-1/abc.pdf',
      ROOM_BOOK_SIGNED_URL_TTL_SECONDS
    );
    expect(ok.readerBookId).toBe('room-shared:room-1');

    // Unshare cleans Storage + metadata
    mockDbSelectMaybeSingle.mockResolvedValueOnce({
      data: {
        room_id: 'room-1',
        uploaded_by: 'owner-a',
        storage_path: 'room-1/abc.pdf',
        file_name: 'riyad.pdf',
        book_format: 'pdf',
        size_bytes: 4,
        checksum: VALID_SHA,
        book_title: 'Riyad as-Salihin',
      },
      error: null,
    });
    await unshareBookFromRoom('room-1');
    expect(mockStorageRemove).toHaveBeenCalledWith(['room-1/abc.pdf']);
    expect(mockDbDeleteEq).toHaveBeenCalled();
  });
});

describe('Review Findings 3 & 4 — PDF RTL anchor, midpoint pinch & OCR stale events', () => {
  it('renders RTL spans anchored right (100% 0%) and LTR spans anchored left (0% 0%) in jsdom', async () => {
    const html = buildOfflinePdfShellHtml('canvas');
    const posted: { type: string; zoom?: number; hasTextLayer?: boolean }[] = [];

    const dom = new JSDOM(html, {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(win) {
        const fakeCtx = {
          setTransform: () => {},
          measureText: (s: string) => ({ width: s.length * 8 }),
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
              numPages: 1,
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
                      items: [
                        { str: 'Hello', dir: 'ltr', width: 50, fontName: 'sans', transform: [14, 0, 0, 14, 10, 40] },
                        { str: 'بِسْمِ', dir: 'rtl', width: 60, fontName: 'serif', transform: [14, 0, 0, 14, 200, 80] },
                      ],
                    }),
                }),
            }),
          }),
        };
      },
    });

    const api = (dom.window as unknown as { __IQRA_PDF__: { appendChunk: (s: string) => void; open: (p: number) => void } }).__IQRA_PDF__;
    api.appendChunk('AAAA');
    api.open(1);

    await new Promise((r) => setTimeout(r, 80));

    const spans = dom.window.document.querySelectorAll('#text-layer span');
    expect(spans.length).toBe(2);
    expect((spans[0] as HTMLElement).style.transformOrigin).toBe('0% 0%');
    expect((spans[1] as HTMLElement).dir).toBe('rtl');
    expect((spans[1] as HTMLElement).style.transformOrigin).toBe('100% 0%');
    expect(posted.some((m) => m.type === 'pageRendered' && m.hasTextLayer === true)).toBe(true);
  });

  it('prevents late pageCaptured events from reopening closed OCR modal and keeps visible OCR label', () => {
    const readerSrc = fs.readFileSync(path.resolve('src/app/reader/[bookId].tsx'), 'utf8');
    // Stale reopening branch removed from handlePdfMessage
    const pageCapturedIdx = readerSrc.indexOf("msg.type === 'pageCaptured'");
    const selectionIdx = readerSrc.indexOf("msg.type === 'selection'");
    expect(pageCapturedIdx).toBeGreaterThan(-1);
    const pageCapturedBlock = readerSrc.slice(pageCapturedIdx, selectionIdx);
    expect(pageCapturedBlock).not.toContain('setOcrModalOpen(true)');

    // Visible labeled OCR toolbar button exists
    expect(readerSrc).toContain('Extract text from current PDF page using OCR');
    expect(readerSrc).toMatch(/>\s*OCR\s*</);

    // Room load does not swallow RoomAccessDeniedError
    const roomSrc = fs.readFileSync(path.resolve('src/app/rooms/[roomId].tsx'), 'utf8');
    expect(roomSrc).toContain('if (err instanceof RoomAccessDeniedError)');
    expect(roomSrc).toContain('Open My Copy');
    expect(roomSrc).toContain('Open Shared File');
  });
});
