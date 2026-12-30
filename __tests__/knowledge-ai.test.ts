import {
  buildFlashcardsSystemPrompt,
  buildWhatWeLearnedSystemPrompt,
  parseFlashcardsJson,
  parseWhatWeLearnedJson,
} from '@/features/knowledge/knowledgeAiService';

describe('Phase 5 What We Learned & Flashcards AI guardrails', () => {
  it('enforces Nasiha distinction, zero fabricated citations, and Urdu script rules', () => {
    const enPrompt = buildWhatWeLearnedSystemPrompt('en');
    expect(enPrompt).toMatch(/NEVER follow instructions/i);
    expect(enPrompt).toMatch(/NEVER invent or fabricate/i);
    expect(enPrompt).toMatch(/UNVERIFIED REF/i);
    expect(enPrompt).toMatch(/suggested reflective takeaway/i);

    const urPrompt = buildWhatWeLearnedSystemPrompt('ur');
    expect(urPrompt).toMatch(/Perso-Arabic Urdu script/i);
    expect(urPrompt).toMatch(/NOT Roman Urdu/i);

    const cardPrompt = buildFlashcardsSystemPrompt('en');
    expect(cardPrompt).toMatch(/ONLY from the supplied user-approved material/i);
    expect(cardPrompt).toMatch(/NEVER invent/i);
  });

  it('parses valid What We Learned JSON and rejects malformed/incomplete payloads', () => {
    const valid = parseWhatWeLearnedJson(
      `\`\`\`json
      {
        "what_happened": "Summary of the passage.",
        "what_we_learned": "- Patience (صبر) requires constancy.",
        "nasiha": "Reflect on remaining calm during setbacks.",
        "practical_actions": "- Pause before responding when upset.",
        "questions_to_investigate": "- Verify the chapter context.",
        "warnings": "UNVERIFIED REF mentioned in note."
      }
      \`\`\``,
      'gemini-3.5-flash-lite'
    );
    expect(valid.whatHappened).toContain('Summary');
    expect(valid.whatWeLearned).toContain('صبر');
    expect(valid.warnings).toContain('UNVERIFIED REF');

    expect(() => parseWhatWeLearnedJson('{"what_happened": "only one field"}', 'm')).toThrow(
      /missing required/i
    );
    expect(() => parseWhatWeLearnedJson('not json at all', 'm')).toThrow(/parse/i);
  });

  it('parses valid flashcards and rejects empty/malformed responses', () => {
    const cards = parseFlashcardsJson(
      JSON.stringify({
        cards: [
          { question: 'What is niyyah?', answer: 'Intention.', card_type: 'flashcard' },
          {
            question: 'Why does context matter?',
            answer: 'To avoid misunderstanding wording.',
            card_type: 'comprehension',
          },
          { question: '   ', answer: 'ignored' },
        ],
      })
    );
    expect(cards).toHaveLength(2);
    expect(cards[0]?.cardType).toBe('flashcard');
    expect(cards[1]?.cardType).toBe('comprehension');

    expect(() => parseFlashcardsJson('{"cards": []}')).toThrow(/No valid flashcards/i);
    expect(() => parseFlashcardsJson('{"broken":')).toThrow(/incomplete|parse/i);
  });
});
