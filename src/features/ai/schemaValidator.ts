import {
  AiProviderError,
  type AiProviderId,
  type AnswerBasis,
  type AnswerReadingQuestionV1,
  type ClaimBasis,
  type ClaimVerification,
  type ExplainSelectionV1,
  type ImportantTerm,
  type SourceClaim,
} from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asOptionalString(value: unknown): string | null {
  return asNonEmptyString(value);
}

/**
 * Extracts a JSON object string from raw model output.
 * Handles strict JSON as well as markdown-fenced ```json ... ``` wrappers.
 * Never returns malformed partial text to the UI.
 */
export function extractJsonObjectText(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  // Strip ```json ... ``` fence if present
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch?.[1]?.trim() ?? trimmed;

  if (candidate.startsWith('{') && candidate.endsWith('}')) {
    return candidate;
  }

  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return candidate.slice(firstBrace, lastBrace + 1);
  }

  return null;
}

function normalizeImportantTerms(raw: unknown): ImportantTerm[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: ImportantTerm[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const term = asNonEmptyString(item.term);
    const meaning = asNonEmptyString(item.meaning);
    if (!term || !meaning) continue;
    const language = asNonEmptyString(item.language) ?? 'ar';
    out.push({ term, meaning, language });
    if (out.length >= 12) break;
  }
  return out;
}

/**
 * CRITICAL INTEGRITY RULE (Phase 2):
 * An AI model MUST NEVER self-certify a claim or reference as `verified`
 * without an external verified canonical reference lookup.
 * Always downgrade `verified` -> `unverified` and `verified_reference` -> `general_context`.
 */
function normalizeSourceClaims(raw: unknown): {
  claims: SourceClaim[];
  downgradedCount: number;
} {
  if (!Array.isArray(raw)) {
    return { claims: [], downgradedCount: 0 };
  }

  const claims: SourceClaim[] = [];
  let downgradedCount = 0;

  for (const item of raw) {
    if (!isRecord(item)) continue;
    const claim = asNonEmptyString(item.claim);
    if (!claim) continue;

    let basis: ClaimBasis =
      item.basis === 'provided_passage' ||
      item.basis === 'general_context' ||
      item.basis === 'verified_reference'
        ? item.basis
        : 'general_context';

    let verification: ClaimVerification =
      item.verification === 'verified' ||
      item.verification === 'unverified' ||
      item.verification === 'disputed' ||
      item.verification === 'not_applicable'
        ? item.verification
        : 'unverified';

    // Hard safety enforcement: no external verification engine exists in Phase 2
    if (basis === 'verified_reference') {
      basis = 'general_context';
      verification = 'unverified';
      downgradedCount += 1;
    } else if (verification === 'verified') {
      verification = 'unverified';
      downgradedCount += 1;
    }

    const reference = asOptionalString(item.reference);
    if (reference && basis === 'provided_passage' && verification === 'not_applicable') {
      verification = 'unverified';
    }

    claims.push({
      claim,
      basis,
      reference,
      verification,
    });
    if (claims.length >= 10) break;
  }

  return { claims, downgradedCount };
}

function normalizeFollowUps(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: string[] = [];
  for (const item of raw) {
    const q = asNonEmptyString(item);
    if (!q) continue;
    out.push(q);
    if (out.length >= 4) break;
  }
  return out;
}

export interface ValidatedExplanation {
  data: ExplainSelectionV1;
  downgradedClaimsCount: number;
}

export function validateExplainObject(
  parsed: unknown,
  provider: AiProviderId
): ValidatedExplanation {
  if (!isRecord(parsed)) {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider,
      message: 'The AI response did not match the expected structured format.',
    });
  }

  const meaningInContext = asNonEmptyString(parsed.meaning_in_context);
  const simpleExplanation = asNonEmptyString(parsed.simple_explanation);

  if (!meaningInContext || !simpleExplanation) {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider,
      message: 'The AI response was incomplete and was not saved or cached.',
    });
  }

  const { claims, downgradedCount } = normalizeSourceClaims(parsed.source_claims);
  let uncertaintyNote = asOptionalString(parsed.uncertainty_note);

  if (downgradedCount > 0 && !uncertaintyNote) {
    uncertaintyNote =
      'One or more cited references could not be independently verified by اقرأ.';
  }

  return {
    data: {
      meaning_in_context: meaningInContext,
      simple_explanation: simpleExplanation,
      example: asOptionalString(parsed.example),
      important_terms: normalizeImportantTerms(parsed.important_terms),
      source_claims: claims,
      uncertainty_note: uncertaintyNote,
      follow_up_questions: normalizeFollowUps(parsed.follow_up_questions),
      scholar_referral_note: asOptionalString(parsed.scholar_referral_note),
    },
    downgradedClaimsCount: downgradedCount,
  };
}

export function parseAndValidateExplanation(
  rawText: string,
  provider: AiProviderId
): ValidatedExplanation {
  const jsonText = extractJsonObjectText(rawText);
  if (!jsonText) {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider,
      message: 'The AI response could not be parsed cleanly. Please retry.',
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider,
      message: 'The AI returned incomplete or invalid formatting. Please retry.',
    });
  }

  return validateExplainObject(parsed, provider);
}

/**
 * Pure structural check used before writing to the local cache.
 * Guarantees only complete, valid responses with zero AI-self-certified
 * `verified` claims are ever stored in cache.
 */
export function isCompleteCacheableExplanation(data: ExplainSelectionV1 | null | undefined): boolean {
  if (!data) {
    return false;
  }
  if (!data.meaning_in_context?.trim() || !data.simple_explanation?.trim()) {
    return false;
  }
  for (const claim of data.source_claims) {
    if (claim.verification === 'verified' || claim.basis === 'verified_reference') {
      return false;
    }
  }
  return true;
}

export interface ValidatedReadingQuestion {
  data: AnswerReadingQuestionV1;
  downgradedClaimsCount: number;
}

function normalizeAnswerBasis(raw: unknown): AnswerBasis {
  if (
    raw === 'provided_passage' ||
    raw === 'book_context' ||
    raw === 'general_context' ||
    raw === 'mixed'
  ) {
    return raw;
  }
  return 'general_context';
}

export function validateReadingQuestionObject(
  parsed: unknown,
  provider: AiProviderId
): ValidatedReadingQuestion {
  if (!isRecord(parsed)) {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider,
      message: 'The AI response did not match the expected reading-question format.',
    });
  }

  const answer = asNonEmptyString(parsed.answer);
  if (!answer) {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider,
      message: 'The AI response was missing a direct answer and was not saved.',
    });
  }

  const { claims, downgradedCount } = normalizeSourceClaims(parsed.source_claims);
  let uncertaintyNote = asOptionalString(parsed.uncertainty_note);
  if (downgradedCount > 0 && !uncertaintyNote) {
    uncertaintyNote =
      'One or more cited references could not be independently verified by اقرأ.';
  }

  return {
    data: {
      answer,
      answer_basis: normalizeAnswerBasis(parsed.answer_basis),
      simple_explanation: asOptionalString(parsed.simple_explanation),
      example: asOptionalString(parsed.example),
      important_terms: normalizeImportantTerms(parsed.important_terms),
      source_claims: claims,
      uncertainty_note: uncertaintyNote,
      suggested_followups: normalizeFollowUps(parsed.suggested_followups),
      scholar_referral_note: asOptionalString(parsed.scholar_referral_note),
    },
    downgradedClaimsCount: downgradedCount,
  };
}

export function parseAndValidateReadingQuestion(
  rawText: string,
  provider: AiProviderId
): ValidatedReadingQuestion {
  const jsonText = extractJsonObjectText(rawText);
  if (!jsonText) {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider,
      message: 'The AI response could not be parsed cleanly. Please retry.',
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider,
      message: 'The AI returned incomplete or invalid formatting. Please retry.',
    });
  }

  return validateReadingQuestionObject(parsed, provider);
}
