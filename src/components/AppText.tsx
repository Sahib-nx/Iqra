import React from 'react';
import { Text, type TextProps, type TextStyle } from 'react-native';

import {
  isRtlLanguage,
  scriptLineHeightMultiplier,
  textAlignForDirection,
  writingDirectionForLanguage,
  type SupportedLanguage,
} from '@/theme/rtl';
import { resolveFontFamily, type FontRole } from '@/theme/fonts';
import { useTheme } from '@/theme/ThemeProvider';
import type { TypographyVariant } from '@/theme/tokens';
import type { UrduScriptPreference } from '@/domain/models';

export type TextTone =
  | 'primary'
  | 'secondary'
  | 'muted'
  | 'accent'
  | 'highlight'
  | 'warning'
  | 'danger'
  | 'offline'
  | 'onAccent';

export interface AppTextProps extends TextProps {
  variant?: TypographyVariant;
  tone?: TextTone;
  language?: SupportedLanguage;
  fontRole?: FontRole;
  urduScript?: UrduScriptPreference;
  align?: 'start' | 'end' | 'center';
}

export function AppText({
  variant = 'body',
  tone = 'primary',
  language,
  fontRole,
  urduScript = 'nastaliq',
  align = 'start',
  style,
  children,
  ...rest
}: AppTextProps): React.JSX.Element {
  const { theme, isRtl, fontsLoaded } = useTheme();
  const baseStyle = theme.typography[variant];
  const colorMap: Record<TextTone, string> = {
    primary: theme.colors.textPrimary,
    secondary: theme.colors.textSecondary,
    muted: theme.colors.textMuted,
    accent: theme.colors.accent,
    highlight: theme.colors.highlight,
    warning: theme.colors.warning,
    danger: theme.colors.danger,
    offline: theme.colors.offline,
    onAccent: theme.colors.onAccent,
  };

  const inferredRole: FontRole =
    fontRole ??
    (variant === 'display' || variant === 'title' || variant === 'readerBody'
      ? 'editorial'
      : 'ui');

  const isBold = baseStyle.fontWeight === '600';
  const effectiveRtl = language ? isRtlLanguage(language) : isRtl;
  const lineHeightFactor =
    language === 'ur' && inferredRole !== 'ui' && urduScript === 'nastaliq'
      ? 1.85
      : language
        ? scriptLineHeightMultiplier(language)
        : 1.0;

  const computedStyle: TextStyle = {
    fontSize: baseStyle.fontSize,
    lineHeight: Math.round(baseStyle.lineHeight * lineHeightFactor),
    fontFamily: fontsLoaded
      ? resolveFontFamily({
          role: inferredRole,
          language,
          bold: isBold,
          urduScript,
        })
      : undefined,
    fontWeight: fontsLoaded ? undefined : baseStyle.fontWeight,
    letterSpacing: language && isRtlLanguage(language) ? 0 : baseStyle.letterSpacing,
    color: colorMap[tone],
    textAlign: textAlignForDirection(effectiveRtl, align),
    writingDirection: language ? writingDirectionForLanguage(language) : undefined,
  };

  return (
    <Text style={[computedStyle, style]} {...rest}>
      {children}
    </Text>
  );
}
