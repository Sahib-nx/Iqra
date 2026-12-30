import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import {
  addNote,
  appendToNote,
  listNotesPrioritizingBook,
  updateNote,
} from '@/data/sqlite/repositories';
import {
  buildOrganizeNoteSystemPrompt,
  formatExplanationForNote,
  formatVoiceTranscriptForNote,
} from '@/features/voice/noteOrganizer';
import type { AiResponseResult, AiSourceContext } from '@/features/ai/types';

jest.mock('expo-crypto', () => ({
  randomUUID: () => (jest.requireActual('node:crypto') as typeof import('node:crypto')).randomUUID(),
}));

describe('Phase 3 Voice to Notes — formatting & AI organizer prompt safety', () => {
  it('formats voice AI answers with book title, chapter/page, provenance, and unverified labels', () => {
    const context: AiSourceContext = {
      bookId: 'b1',
      bookTitle: 'Riyad as-Salihin',
      bookAuthor: 'Imam al-Nawawi',
      bookEdition: 'Darussalam',
      chapterLabel: 'Chapter 1: Sincerity',
      locatorType: 'pdf_page',
      locatorValue: '18',
      selectedText: 'What does niyyah mean here?',
    };
    const result: AiResponseResult = {
      data: {
        meaning_in_context: 'Niyyah refers to sincere intention for Allah.',
        simple_explanation: 'Why you do an action matters.',
        example: 'Studying to gain beneficial knowledge.',
        important_terms: [{ term: 'نية', meaning: 'Intention', language: 'ar' }],
        source_claims: [
          {
            claim: 'Often cited at the opening of collections',
            basis: 'general_context',
            reference: 'Bukhari 1',
            verification: 'unverified',
          },
        ],
        uncertainty_note: 'Verify exact narration grading with a reliable source.',
        follow_up_questions: [],
        scholar_referral_note: 'Ask a qualified scholar for personal rulings.',
      },
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      promptVersion: '1.0',
      fromCache: false,
      usedFallback: false,
      fallbackReason: null,
      latencyMs: 3200,
      timeToFirstTokenMs: 3200,
    };

    const md = formatExplanationForNote({
      context,
      result,
      isVoiceQuestion: true,
    });

    expect(md).toContain('Voice Question & AI Explanation');
    expect(md).toContain('Riyad as-Salihin');
    expect(md).toContain('Darussalam');
    expect(md).toContain('Chapter 1: Sincerity');
    expect(md).toContain('Page 18');
    expect(md).toContain('نية');
    expect(md).toContain('UNVERIFIED REF (Bukhari 1)');
    expect(md).toContain('Ask a qualified scholar');
  });

  it('constrains Organize with AI prompt to preserve user content and never fabricate citations', () => {
    const prompt = buildOrganizeNoteSystemPrompt();
    expect(prompt).toMatch(/headings/i);
    expect(prompt).toMatch(/subheadings/i);
    expect(prompt).toMatch(/bold/i);
    expect(prompt).toMatch(/bullet/i);
    expect(prompt).toMatch(/NEVER fabricate/i);
    expect(prompt).toMatch(/untrusted_note_content/i);
    expect(prompt).toMatch(/UNVERIFIED REF/i);
    expect(prompt).toMatch(/Preserve ALL meaning/i);
  });

  it('appends without overwriting prior note content (SQLite integration check)', async () => {
    const schemaSrc = fs.readFileSync('src/data/sqlite/schema.ts', 'utf8');
    const re = /sql:\s*`([\s\S]*?)`/g;
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON;');
    let m: RegExpExecArray | null;
    while ((m = re.exec(schemaSrc)) !== null) {
      db.exec(m[1]!);
    }

    // Minimal SQLiteDatabase adapter over node:sqlite
    const adapter = {
      async runAsync(sql: string, params: unknown[] = []) {
        return db.prepare(sql).run(...(params as never[]));
      },
      async getFirstAsync<T>(sql: string, params: unknown[] = []): Promise<T | null> {
        const row = db.prepare(sql).get(...(params as never[])) as T | undefined;
        return row ?? null;
      },
      async getAllAsync<T>(sql: string, params: unknown[] = []): Promise<T[]> {
        return db.prepare(sql).all(...(params as never[])) as T[];
      },
    };

    const ts = new Date().toISOString();
    db.prepare(
      "INSERT INTO books (id, owner_id, title, author, language, format, shelf, source_type, created_at, updated_at) VALUES (?, 'local-guest', ?, '', 'en', 'pdf', 'hadith', 'user_import', ?, ?)"
    ).run('book-a', 'Book A', ts, ts);
    db.prepare(
      "INSERT INTO books (id, owner_id, title, author, language, format, shelf, source_type, created_at, updated_at) VALUES (?, 'local-guest', ?, '', 'en', 'pdf', 'seerah', 'user_import', ?, ?)"
    ).run('book-b', 'Book B', ts, ts);

    const noteOther = await addNote(
      { bookId: 'book-b', title: 'Other Book Note', body: 'Initial B note' },
      adapter as never
    );
    const noteCurrent = await addNote(
      { bookId: 'book-a', title: 'Current Book Note', body: 'My original reflection' },
      adapter as never
    );

    const appended = await appendToNote(
      { noteId: noteCurrent.id, addition: '### AI Explanation\nAppended text.' },
      adapter as never
    );
    expect(appended.body).toContain('My original reflection');
    expect(appended.body).toContain('---');
    expect(appended.body).toContain('Appended text.');

    const updated = await updateNote(
      { noteId: noteCurrent.id, body: '## Heading\nOrganized body' },
      adapter as never
    );
    expect(updated.body).toBe('## Heading\nOrganized body');
    expect(updated.createdAt).toBe(noteCurrent.createdAt);

    const prioritized = await listNotesPrioritizingBook('book-a', adapter as never);
    expect(prioritized[0]?.id).toBe(noteCurrent.id);
    expect(prioritized[1]?.id).toBe(noteOther.id);
  });

  it('formats voice transcript directly with original, edited, punctuated, and translated versions', () => {
    const md = formatVoiceTranscriptForNote({
      bookTitle: 'The Sealed Nectar',
      chapterLabel: 'Chapter 2',
      locatorValue: 'Page 14',
      rawTranscript: 'sabr ka matlab kya hai',
      editedTranscript: 'Sabr ka matlab kya hai?',
      punctuatedTranscript: 'Sabr ka matlab kya hai?',
      translatedText: 'What is the meaning of patience (sabr)?',
      translationDirection: 'ur_to_en',
      preservedTerms: ['sabr'],
      ambiguityNote: 'Keep Arabic term sabr alongside patience.',
      model: 'gemini-3.5-flash-lite',
    });
    expect(md).toContain('### Voice Note');
    expect(md).toContain('The Sealed Nectar · Chapter 2 · Page 14');
    expect(md).toContain('Sabr ka matlab kya hai?');
    expect(md).toContain('**Original AI transcription:** sabr ka matlab kya hai');
    expect(md).toContain('**Translation (UR → EN):** What is the meaning of patience (sabr)?');
    expect(md).toContain('sabr');
  });
});
