import React from 'react';
import { Text, View } from 'react-native';

import { usePreferencesStore } from '@/store/usePreferencesStore';
import { useTheme } from '@/theme/ThemeProvider';
import { resolveFontFamily } from '@/theme/fonts';

const RTL_CHAR_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;

function hasArabicOrUrdu(line: string): boolean {
  return RTL_CHAR_RE.test(line);
}

/**
 * Lightweight, dependency-free renderer for Markdown headings, subheadings,
 * bold text, bullet points, dividers, and paragraphs inside Iqra notes.
 */
export function SimpleMarkdownNote({ content }: { content: string }): React.JSX.Element {
  const { theme, fontsLoaded } = useTheme();
  const urduScript = usePreferencesStore((s) => s.urduScript);

  const lines = content.split(/\r?\n/);

  const renderInlineBold = (raw: string, baseColor: string, isBoldBase: boolean, isRtl: boolean) => {
    const parts = raw.split(/(\*\*[^*]+\*\*)/g).filter(Boolean);
    const baseFamily = fontsLoaded
      ? resolveFontFamily({
          role: 'ui',
          language: isRtl ? 'ur' : 'en',
          bold: isBoldBase,
          urduScript,
        })
      : undefined;
    const boldFamily = fontsLoaded
      ? resolveFontFamily({
          role: 'ui',
          language: isRtl ? 'ur' : 'en',
          bold: true,
          urduScript,
        })
      : undefined;

    return parts.map((part, idx) => {
      const isBoldSpan = part.startsWith('**') && part.endsWith('**') && part.length > 4;
      const text = isBoldSpan ? part.slice(2, -2) : part;
      return (
        <Text
          key={idx}
          style={{
            color: isBoldSpan ? theme.colors.textPrimary : baseColor,
            fontFamily: isBoldSpan ? boldFamily : baseFamily,
            fontWeight: fontsLoaded ? undefined : isBoldSpan || isBoldBase ? '600' : '400',
          }}
        >
          {text}
        </Text>
      );
    });
  };

  return (
    <View style={{ gap: 5 }}>
      {lines.map((line, index) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return <View key={index} style={{ height: 4 }} />;
        }

        if (/^---+$/.test(trimmed)) {
          return (
            <View
              key={index}
              style={{
                height: 1,
                backgroundColor: theme.colors.border,
                marginVertical: 6,
              }}
            />
          );
        }

        const isRtl = hasArabicOrUrdu(trimmed);
        const align = isRtl ? 'right' : 'left';
        const direction = isRtl ? 'rtl' : 'ltr';

        if (trimmed.startsWith('### ')) {
          return (
            <Text
              key={index}
              style={{
                fontSize: 14,
                lineHeight: isRtl ? 26 : 20,
                color: theme.colors.accent,
                textAlign: align,
                writingDirection: direction,
                marginTop: 4,
              }}
            >
              {renderInlineBold(trimmed.slice(4), theme.colors.accent, true, isRtl)}
            </Text>
          );
        }

        if (trimmed.startsWith('## ')) {
          return (
            <Text
              key={index}
              style={{
                fontSize: 15,
                lineHeight: isRtl ? 28 : 22,
                color: theme.colors.textPrimary,
                textAlign: align,
                writingDirection: direction,
                marginTop: 6,
              }}
            >
              {renderInlineBold(trimmed.slice(3), theme.colors.textPrimary, true, isRtl)}
            </Text>
          );
        }

        if (trimmed.startsWith('# ')) {
          return (
            <Text
              key={index}
              style={{
                fontSize: 16,
                lineHeight: isRtl ? 30 : 24,
                color: theme.colors.textPrimary,
                textAlign: align,
                writingDirection: direction,
                marginTop: 6,
              }}
            >
              {renderInlineBold(trimmed.slice(2), theme.colors.textPrimary, true, isRtl)}
            </Text>
          );
        }

        if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
          return (
            <View
              key={index}
              style={{
                flexDirection: isRtl ? 'row-reverse' : 'row',
                alignItems: 'flex-start',
                gap: 6,
                paddingHorizontal: 4,
              }}
            >
              <Text style={{ color: theme.colors.highlight, fontSize: 14, lineHeight: 20 }}>•</Text>
              <Text
                style={{
                  flex: 1,
                  fontSize: 13.5,
                  lineHeight: isRtl ? 26 : 20,
                  color: theme.colors.textSecondary,
                  textAlign: align,
                  writingDirection: direction,
                }}
              >
                {renderInlineBold(trimmed.slice(2), theme.colors.textSecondary, false, isRtl)}
              </Text>
            </View>
          );
        }

        return (
          <Text
            key={index}
            style={{
              fontSize: 13.5,
              lineHeight: isRtl ? 26 : 20,
              color: theme.colors.textSecondary,
              textAlign: align,
              writingDirection: direction,
            }}
          >
            {renderInlineBold(trimmed, theme.colors.textSecondary, false, isRtl)}
          </Text>
        );
      })}
    </View>
  );
}
