import type { AsrBenchmarkSample, AsrBenchmarkScore } from './types';

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[.,!?;:"'()[\]{}۔،؟؛]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

/**
 * Standard Levenshtein Word Error Rate (WER) for Phase 3 §13.4 voice evaluation.
 * Returns a ratio >= 0 (0.0 = exact match, 0.25 = 25% word edits required).
 */
export function computeWordErrorRate(reference: string, hypothesis: string): number {
  const ref = tokenize(reference);
  const hyp = tokenize(hypothesis);

  if (ref.length === 0) {
    return hyp.length === 0 ? 0 : 1;
  }

  const dp: number[][] = Array.from({ length: ref.length + 1 }, () =>
    Array<number>(hyp.length + 1).fill(0)
  );

  for (let i = 0; i <= ref.length; i += 1) {
    dp[i]![0] = i;
  }
  for (let j = 0; j <= hyp.length; j += 1) {
    dp[0]![j] = j;
  }

  for (let i = 1; i <= ref.length; i += 1) {
    for (let j = 1; j <= hyp.length; j += 1) {
      const cost = ref[i - 1] === hyp[j - 1] ? 0 : 1;
      dp[i]![j] = Math.min(
        dp[i - 1]![j]! + 1, // deletion
        dp[i]![j - 1]! + 1, // insertion
        dp[i - 1]![j - 1]! + cost // substitution
      );
    }
  }

  return Number((dp[ref.length]![hyp.length]! / ref.length).toFixed(3));
}

export function scoreBenchmarkSample(
  sample: AsrBenchmarkSample,
  hypothesis: string,
  latencyMs: number
): AsrBenchmarkScore {
  const wer = computeWordErrorRate(sample.referenceText, hypothesis);
  const normalizedHyp = hypothesis.toLowerCase();
  const missingTerms = sample.expectedTerms.filter(
    (term) => !normalizedHyp.includes(term.toLowerCase())
  );
  const termRecall =
    sample.expectedTerms.length === 0
      ? 1
      : Number(
          ((sample.expectedTerms.length - missingTerms.length) / sample.expectedTerms.length).toFixed(3)
        );

  return {
    sampleId: sample.id,
    wer,
    termRecall,
    missingTerms,
    latencyMs,
  };
}

/**
 * Starter evaluation corpus template (Spec §8.3 & §13.4).
 * Speakers record consented utterances on device — do NOT rely on synthetic/demo scores.
 */
export const STARTER_BENCHMARK_CORPUS: readonly AsrBenchmarkSample[] = [
  {
    id: 'ur-script-01',
    category: 'urdu_script',
    referenceText: 'صبر اور شکر کا مطلب آسان الفاظ میں سمجھائیں',
    expectedTerms: ['صبر', 'شکر'],
    spokenLanguage: 'ur',
    outputScript: 'urdu_script',
  },
  {
    id: 'ur-roman-01',
    category: 'roman_urdu_output',
    referenceText: 'Sabr aur shukr ka matlab asaan alfaaz mein samjhain',
    expectedTerms: ['sabr', 'shukr'],
    spokenLanguage: 'ur',
    outputScript: 'roman_urdu',
  },
  {
    id: 'code-switch-01',
    category: 'code_switching',
    referenceText: 'Imam al-Nawawi is hadith mein niyyah ke baare mein kya samjha rahe hain',
    expectedTerms: ['Imam', 'Nawawi', 'hadith', 'niyyah'],
    spokenLanguage: 'auto',
    outputScript: 'roman_urdu',
  },
  {
    id: 'en-islamic-01',
    category: 'noisy_environment',
    referenceText: 'Explain the context of Surah Al-Asr and why patience is paired with truth',
    expectedTerms: ['Surah', 'Al-Asr', 'patience'],
    spokenLanguage: 'en',
    outputScript: 'urdu_script',
  },
];
