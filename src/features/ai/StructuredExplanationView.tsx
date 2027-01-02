import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { useTheme } from '@/theme/ThemeProvider';
import type { UrduScriptPreference } from '@/domain/models';
import type {
  AiProviderId,
  AiTargetLanguage,
  AnswerBasis,
  AnswerReadingQuestionV1,
  ExplainSelectionV1,
} from './types';

export interface StructuredExplanationViewProps {
  /** Selected-text explanation payload (`ExplainSelectionV1`) */
  data?: ExplainSelectionV1;
  /** General / follow-up reading question payload (`AnswerReadingQuestionV1`) */
  questionData?: AnswerReadingQuestionV1;
  language: AiTargetLanguage;
  urduScript?: UrduScriptPreference;
  provider?: AiProviderId | null;
  model?: string | null;
  fromCache?: boolean;
  latencyMs?: number;
  usedFallback?: boolean;
  fallbackReason?: string | null;
  sourceMeta?: string | null;
  onSelectFollowUp?: (question: string) => void;
  followUpDisabled?: boolean;
}

const ANSWER_BASIS_LABELS: Record<AnswerBasis, string> = {
  provided_passage: 'PROVIDED PASSAGE',
  book_context: 'BOOK CONTEXT',
  general_context: 'GENERAL CONTEXT',
  mixed: 'MIXED SOURCES',
};

/**
 * Shared structured educational renderer for BOTH Spec §7.5 contracts:
 * - `ExplainSelectionV1` (`data`): Meaning in context, Simple explanation, Example,
 *   Key terms, Source notes, Uncertainty, Scholar referral, Follow-up questions.
 * - `AnswerReadingQuestionV1` (`questionData`): Answer with Answer Basis badge,
 *   optional Simple explanation, Example, Key terms, Source notes, Uncertainty,
 *   Scholar referral, Suggested follow-ups.
 */
export function StructuredExplanationView({
  data,
  questionData,
  language,
  urduScript,
  provider,
  model,
  fromCache = false,
  latencyMs = 0,
  usedFallback = false,
  fallbackReason = null,
  sourceMeta = null,
  onSelectFollowUp,
  followUpDisabled = false,
}: StructuredExplanationViewProps): React.JSX.Element {
  const { theme } = useTheme();
  const isUrdu = language === 'ur';
  const textLang = isUrdu ? 'ur' : 'en';
  const script = isUrdu ? urduScript : undefined;

  const active = questionData ?? data;
  if (!active) {
    return <View />;
  }

  const providerLabel =
    provider === 'nvidia' ? 'NVIDIA' : provider === 'gemini' ? 'Gemini' : null;
  const metaParts: string[] = [];
  if (providerLabel) metaParts.push(providerLabel);
  if (model) metaParts.push(model);
  if (fromCache) metaParts.push('Cached');
  else if (latencyMs > 0) metaParts.push(`${(latencyMs / 1000).toFixed(1)}s`);
  if (sourceMeta) metaParts.push(sourceMeta);

  const followUps = questionData
    ? questionData.suggested_followups
    : data?.follow_up_questions ?? [];

  return (
    <View style={{ gap: theme.spacing.md }}>
      {metaParts.length > 0 ? (
        <View style={styles.metaBar}>
          <AppText variant="caption" tone="muted" style={{ flex: 1 }}>
            {metaParts.join(' · ')}
          </AppText>
        </View>
      ) : null}

      {usedFallback && fallbackReason ? (
        <View style={[styles.ruleBlock, { borderStartColor: theme.colors.warning }]}>
          <AppText variant="caption" tone="warning">
            {fallbackReason}
          </AppText>
        </View>
      ) : null}

      {questionData ? (
        <>
          <View style={[styles.ruleBlock, { borderStartColor: theme.colors.accent }]}>
            <AppText variant="caption" tone="accent">
              AI ANSWER · {ANSWER_BASIS_LABELS[questionData.answer_basis]}
            </AppText>
            <AppText variant="body" language={textLang} urduScript={script}>
              {questionData.answer}
            </AppText>
          </View>

          {questionData.simple_explanation ? (
            <View style={[styles.ruleBlock, { borderStartColor: theme.colors.borderStrong }]}>
              <AppText variant="caption" tone="secondary">
                SIMPLE EXPLANATION
              </AppText>
              <AppText variant="body" language={textLang} urduScript={script}>
                {questionData.simple_explanation}
              </AppText>
            </View>
          ) : null}
        </>
      ) : data ? (
        <>
          <View style={[styles.ruleBlock, { borderStartColor: theme.colors.accent }]}>
            <AppText variant="caption" tone="accent">
              AI EXPLANATION · IN CONTEXT
            </AppText>
            <AppText variant="body" language={textLang} urduScript={script}>
              {data.meaning_in_context}
            </AppText>
          </View>

          <View style={[styles.ruleBlock, { borderStartColor: theme.colors.borderStrong }]}>
            <AppText variant="caption" tone="secondary">
              SIMPLE EXPLANATION
            </AppText>
            <AppText variant="body" language={textLang} urduScript={script}>
              {data.simple_explanation}
            </AppText>
          </View>
        </>
      ) : null}

      {active.example ? (
        <View style={[styles.ruleBlock, { borderStartColor: theme.colors.borderStrong }]}>
          <AppText variant="caption" tone="secondary">
            EXAMPLE
          </AppText>
          <AppText variant="bodySmall" tone="secondary" language={textLang} urduScript={script}>
            {active.example}
          </AppText>
        </View>
      ) : null}

      {active.important_terms.length > 0 ? (
        <View style={{ gap: theme.spacing.xs }}>
          <AppText variant="caption" tone="secondary">
            KEY TERMS
          </AppText>
          {active.important_terms.map((t, i) => (
            <View
              key={`${t.term}-${i}`}
              style={{
                backgroundColor: theme.colors.surfaceSubtle,
                borderRadius: theme.radii.sm,
                paddingHorizontal: theme.spacing.md,
                paddingVertical: theme.spacing.sm,
                gap: 2,
              }}
            >
              <AppText
                variant="label"
                language={t.language === 'ar' || t.language === 'ur' ? t.language : undefined}
                urduScript={t.language === 'ur' ? urduScript : undefined}
              >
                {t.term}
              </AppText>
              <AppText variant="caption" tone="secondary" language={textLang} urduScript={script}>
                {t.meaning}
              </AppText>
            </View>
          ))}
        </View>
      ) : null}

      {active.source_claims.length > 0 ? (
        <View style={{ gap: theme.spacing.xs }}>
          <AppText variant="caption" tone="secondary">
            SOURCE NOTES
          </AppText>
          {active.source_claims.map((claim, i) => {
            const badge =
              claim.basis === 'provided_passage'
                ? 'PROVIDED PASSAGE'
                : claim.verification === 'disputed'
                  ? 'DISPUTED · CHECK SCHOLAR'
                  : claim.verification === 'not_applicable'
                    ? 'GENERAL CONTEXT'
                    : 'UNVERIFIED REF';
            const tone =
              claim.basis === 'provided_passage'
                ? 'accent'
                : claim.verification === 'not_applicable'
                  ? 'muted'
                  : 'warning';
            return (
              <View
                key={`${claim.claim}-${i}`}
                style={[
                  styles.ruleBlock,
                  {
                    borderStartColor:
                      tone === 'accent'
                        ? theme.colors.accent
                        : tone === 'warning'
                          ? theme.colors.warning
                          : theme.colors.borderStrong,
                  },
                ]}
              >
                <AppText variant="caption" tone={tone}>
                  {badge}
                  {claim.reference ? ` · ${claim.reference}` : ''}
                </AppText>
                <AppText variant="caption" tone="secondary" language={textLang} urduScript={script}>
                  {claim.claim}
                </AppText>
              </View>
            );
          })}
        </View>
      ) : null}

      {active.uncertainty_note ? (
        <View style={[styles.ruleBlock, { borderStartColor: theme.colors.warning }]}>
          <AppText variant="caption" tone="warning">
            UNCERTAINTY / DIFFERENCE
          </AppText>
          <AppText variant="caption" tone="secondary" language={textLang} urduScript={script}>
            {active.uncertainty_note}
          </AppText>
        </View>
      ) : null}

      {active.scholar_referral_note ? (
        <View style={[styles.ruleBlock, { borderStartColor: theme.colors.highlight }]}>
          <AppText variant="caption" tone="highlight">
            CONSULT A QUALIFIED SCHOLAR
          </AppText>
          <AppText variant="caption" tone="secondary" language={textLang} urduScript={script}>
            {active.scholar_referral_note}
          </AppText>
        </View>
      ) : null}

      {followUps.length > 0 && onSelectFollowUp ? (
        <View style={{ gap: theme.spacing.xs }}>
          <AppText variant="caption" tone="secondary">
            SUGGESTED FOLLOW-UPS
          </AppText>
          <View style={styles.controlsRow}>
            {followUps.map((q, idx) => (
              <Pressable
                key={`${q}-${idx}`}
                accessibilityRole="button"
                accessibilityLabel={`Ask follow-up: ${q}`}
                disabled={followUpDisabled}
                onPress={() => onSelectFollowUp(q)}
                style={[
                  styles.chip,
                  {
                    borderColor: theme.colors.borderStrong,
                    backgroundColor: theme.colors.surfaceSubtle,
                    borderRadius: theme.radii.sm,
                    opacity: followUpDisabled ? 0.5 : 1,
                  },
                ]}
              >
                <AppText variant="caption" tone="accent" language={textLang} urduScript={script}>
                  {q}
                </AppText>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  metaBar: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  ruleBlock: {
    borderStartWidth: 3,
    paddingStart: 12,
    gap: 4,
  },
  controlsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    minHeight: 38,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    justifyContent: 'center',
  },
});
