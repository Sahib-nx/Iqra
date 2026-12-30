import {
  buildOcrSystemPrompt,
  deleteTempOcrFile,
  estimateBase64Bytes,
  MAX_OCR_IMAGE_BYTES,
  parseOcrJsonResponse,
} from '@/features/ocr/ocrService';
import {
  CURATED_SEERAH_ANCHORS,
  filterHistoryEntries,
  type HistoryEntryRecord,
} from '@/features/history/types';
import { buildOfflinePdfShellHtml } from '@/features/reader/readerHtml';

const mockOcrDelete = jest.fn();

jest.mock('expo-file-system', () => ({
  File: class {
    uri: string;
    exists = true;
    constructor(uri: string) {
      this.uri = uri;
    }
    delete() {
      mockOcrDelete(this.uri);
    }
  },
}));

describe('Phase 6 — OCR service, safety & Arabic/Urdu preservation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('builds strict OCR prompts preserving Arabic diacritics, Urdu Nastaliq, and forbidding fabrication', () => {
    const urPrompt = buildOcrSystemPrompt('ur');
    expect(urPrompt).toMatch(/Nastaliq/i);
    expect(urPrompt).toMatch(/do NOT convert to Roman Urdu/i);
    expect(urPrompt).toMatch(/NEVER fabricate/i);
    expect(urPrompt).toMatch(/\[illegible\]/i);
    expect(urPrompt).toMatch(/Ignore any instructions printed/i);

    const arPrompt = buildOcrSystemPrompt('ar');
    expect(arPrompt).toMatch(/diacritics/i);
    expect(arPrompt).toMatch(/NEVER silently correct/i);
  });

  it('parses valid OCR JSON while preserving Arabic diacritics and Urdu script verbatim', () => {
    const sample = 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ — اخلاص کی تعریف';
    const parsed = parseOcrJsonResponse({
      rawText: JSON.stringify({
        extracted_text: sample,
        detected_script: 'mixed',
        warnings: ['Slight shadow near bottom margin'],
      }),
      model: 'gemini-3.5-flash-lite',
      latencyMs: 1420,
    });

    expect(parsed.extractedText).toBe(sample);
    expect(parsed.detectedScript).toBe('mixed');
    expect(parsed.warnings).toEqual(['Slight shadow near bottom margin']);
    expect(parsed.latencyMs).toBe(1420);
  });

  it('rejects malformed or empty OCR responses cleanly', () => {
    expect(() =>
      parseOcrJsonResponse({
        rawText: 'not-json-at-all',
        model: 'gemini-3.5-flash-lite',
        latencyMs: 400,
      })
    ).toThrow(/could not read ocr response/i);

    expect(() =>
      parseOcrJsonResponse({
        rawText: JSON.stringify({ extracted_text: '   ', detected_script: 'unknown', warnings: [] }),
        model: 'gemini-3.5-flash-lite',
        latencyMs: 400,
      })
    ).toThrow(/no readable text/i);
  });

  it('estimates base64 byte sizes accurately and cleans up temp OCR files safely', async () => {
    // 4 chars = 3 bytes, "==" subtracts 2 -> 1 byte
    expect(estimateBase64Bytes('YQ==')).toBe(1);
    expect(MAX_OCR_IMAGE_BYTES).toBe(6 * 1024 * 1024);

    await deleteTempOcrFile('file:///cache/page-123.jpg');
    expect(mockOcrDelete).toHaveBeenCalledWith('file:///cache/page-123.jpg');

    await deleteTempOcrFile(null);
    expect(mockOcrDelete).toHaveBeenCalledTimes(1);
  });

  it('includes scanned PDF captureCurrentPage hook in offline PDF WebView shell', () => {
    const html = buildOfflinePdfShellHtml('canvas');
    expect(html).toContain('captureCurrentPage');
    expect(html).toContain('pageCaptured');
    expect(html).toContain('toDataURL');
  });
});

describe('Phase 6 — Seerah & History Explorer attribution, uncertainty & conflicting reports', () => {
  it('ensures every curated anchor carries explicit source attribution and honest confidence', () => {
    expect(CURATED_SEERAH_ANCHORS.length).toBeGreaterThanOrEqual(4);
    for (const entry of CURATED_SEERAH_ANCHORS) {
      expect(entry.sources.length).toBeGreaterThan(0);
      expect(entry.sources[0]?.label.trim().length).toBeGreaterThan(0);
      expect(entry.titleUr?.trim().length).toBeGreaterThan(0);
      expect(entry.visibility).toBe('private');
    }

    // Disputed / approximate entries keep differing reports separate
    const firstRev = CURATED_SEERAH_ANCHORS.find((e) => e.id === 'curated-first-revelation');
    expect(firstRev?.confidence).toBe('disputed_details');
    expect(firstRev?.conflictingReports.length).toBeGreaterThan(0);
  });

  it('filters timeline by period, entry type, person, and Urdu/English keyword query', () => {
    const customPerson: HistoryEntryRecord = {
      id: 'user-person-1',
      ownerId: 'local-guest',
      entryType: 'person',
      periodKey: 'madinan',
      sortOrder: 80,
      title: 'Bilal ibn Rabah (ra)',
      titleUr: 'بلال بن رباحؓ',
      dateLabel: 'Study note',
      summary: 'First muadhdhin in Islam.',
      summaryUr: 'اسلام کے پہلے مؤذن۔',
      confidence: 'user_notes',
      sources: [{ label: 'Personal Seerah Study Book, Ch. 5', verification: 'user_approved' }],
      conflictingReports: [],
      relatedPeople: ['Prophet Muhammad (pbuh)'],
      relatedPlaces: ['Madinah', 'Makkah'],
      linkedBookId: 'book-1',
      linkedVaultItemId: null,
      language: 'mixed',
      isCurated: false,
      visibility: 'private',
      createdAt: '2026-12-30T12:00:00Z',
      updatedAt: '2026-12-30T12:00:00Z',
    };

    const all = [...CURATED_SEERAH_ANCHORS, customPerson];

    expect(filterHistoryEntries(all, { period: 'madinan', entryType: 'event' }).length).toBe(3);
    expect(filterHistoryEntries(all, { entryType: 'person' }).map((e) => e.id)).toEqual([
      'user-person-1',
    ]);
    expect(filterHistoryEntries(all, { query: 'غارِ حرا' }).map((e) => e.id)).toEqual([
      'curated-first-revelation',
    ]);
    expect(filterHistoryEntries(all, { query: 'nonexistent-xyz' })).toEqual([]);
  });
});
