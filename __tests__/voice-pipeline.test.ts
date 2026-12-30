import {
  formatElapsedTime,
  inferAudioMimeType,
  MAX_AUDIO_SIZE_BYTES,
  validateAudioRecording,
} from '@/features/voice/audioCapture';
import {
  computeWordErrorRate,
  scoreBenchmarkSample,
  STARTER_BENCHMARK_CORPUS,
} from '@/features/voice/asrBenchmark';
import { buildTranscriptionSystemPrompt } from '@/features/voice/voiceAiService';

describe('Phase 3 audio capture validation & privacy helpers', () => {
  it('validates supported recording durations, file sizes, and MIME types', () => {
    expect(inferAudioMimeType('file:///cache/rec.m4a')).toBe('audio/mp4');
    expect(inferAudioMimeType('file:///cache/rec.wav')).toBe('audio/wav');
    expect(inferAudioMimeType('file:///cache/rec.ogg')).toBe('audio/ogg');

    expect(
      validateAudioRecording({
        durationMs: 3_500,
        sizeBytes: 42_000,
        uri: 'file:///cache/voice.m4a',
      }).valid
    ).toBe(true);

    expect(
      validateAudioRecording({
        durationMs: 200,
        sizeBytes: 4_000,
        uri: 'file:///cache/voice.m4a',
      }).valid
    ).toBe(false);

    expect(
      validateAudioRecording({
        durationMs: 5_000,
        sizeBytes: MAX_AUDIO_SIZE_BYTES + 1,
        uri: 'file:///cache/voice.m4a',
      }).valid
    ).toBe(false);

    expect(
      validateAudioRecording({
        durationMs: 5_000,
        sizeBytes: 0,
        uri: 'file:///cache/voice.m4a',
      }).valid
    ).toBe(false);
  });

  it('formats elapsed push-to-talk timer cleanly', () => {
    expect(formatElapsedTime(0)).toBe('0:00');
    expect(formatElapsedTime(9_400)).toBe('0:09');
    expect(formatElapsedTime(75_000)).toBe('1:15');
  });
});

describe('Phase 3 Urdu output script & transcription integrity prompts', () => {
  it('treats Roman Urdu strictly as an output script preference for Urdu speech', () => {
    const urduScriptPrompt = buildTranscriptionSystemPrompt('ur', 'urdu_script');
    expect(urduScriptPrompt).toMatch(/Perso-Arabic Urdu script/i);
    expect(urduScriptPrompt).toMatch(/NOT Devanagari\/Hindi/i);
    expect(urduScriptPrompt).toMatch(/Do NOT translate/i);

    const romanOutputPrompt = buildTranscriptionSystemPrompt('ur', 'roman_urdu');
    expect(romanOutputPrompt).toMatch(/Roman Urdu/i);
    expect(romanOutputPrompt).toMatch(/output script preference/i);
    expect(romanOutputPrompt).toMatch(/Do NOT silently guess/i);
  });
});

describe('Phase 3 §13.4 ASR benchmark scoring', () => {
  it('computes normalized Word Error Rate and Islamic term recall accurately', () => {
    expect(computeWordErrorRate('Sabr aur shukr', 'sabr aur shukr.')).toBe(0);
    expect(computeWordErrorRate('Sabr aur shukr', 'Sabr aur sabr')).toBeCloseTo(0.333, 2);

    const sample = STARTER_BENCHMARK_CORPUS[2]!; // code_switching
    const score = scoreBenchmarkSample(
      sample,
      'Imam al-Nawawi is hadith mein niyyah ke baare mein kya samjha rahe hain',
      1850
    );
    expect(score.wer).toBe(0);
    expect(score.termRecall).toBe(1);
    expect(score.missingTerms).toEqual([]);
  });
});
