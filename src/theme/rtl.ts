import type { TextStyle, ViewStyle } from 'react-native';

export type SupportedLanguage = 'en' | 'ur' | 'ar';

const RTL_LANGUAGES: ReadonlySet<SupportedLanguage> = new Set(['ur', 'ar']);

/**
 * Returns true for right-to-left languages supported by Iqra (Urdu, Arabic).
 */
export function isRtlLanguage(language: SupportedLanguage): boolean {
  return RTL_LANGUAGES.has(language);
}

/**
 * Returns explicit text writing direction for mixed-language content.
 */
export function writingDirectionForLanguage(
  language: SupportedLanguage
): 'ltr' | 'rtl' {
  return isRtlLanguage(language) ? 'rtl' : 'ltr';
}

/**
 * Returns logical start alignment that adapts cleanly to RTL direction.
 */
export function textAlignForDirection(
  isRtl: boolean,
  align: 'start' | 'end' | 'center' = 'start'
): TextStyle['textAlign'] {
  if (align === 'center') {
    return 'center';
  }
  if (align === 'start') {
    return isRtl ? 'right' : 'left';
  }
  return isRtl ? 'left' : 'right';
}

/**
 * Returns logical horizontal padding mapped to start/end properties so
 * React Native mirrors automatically in native RTL mode.
 */
export function logicalPadding(params: {
  start?: number;
  end?: number;
  top?: number;
  bottom?: number;
}): ViewStyle {
  return {
    paddingStart: params.start,
    paddingEnd: params.end,
    paddingTop: params.top,
    paddingBottom: params.bottom,
  };
}

/**
 * Returns horizontal row direction respecting explicit RTL state (useful for
 * previewing or rendering RTL-specific sections independently of OS locale).
 */
export function rowDirection(isRtl: boolean): ViewStyle['flexDirection'] {
  return isRtl ? 'row-reverse' : 'row';
}

/**
 * Extra vertical line-height factor for Urdu/Arabic scripts to prevent
 * clipping of diacritics and Nastaliq ascenders/descenders.
 */
export function scriptLineHeightMultiplier(language: SupportedLanguage): number {
  if (language === 'ur') {
    return 1.35;
  }
  if (language === 'ar') {
    return 1.25;
  }
  return 1.0;
}

/**
 * Returns border width on the trailing logical edge (between navigation rail
 * and main content pane).
 */
export function trailingBorderStyle(
  isRtl: boolean,
  width: number,
  color: string
): ViewStyle {
  if (isRtl) {
    return { borderLeftWidth: width, borderLeftColor: color };
  }
  return { borderRightWidth: width, borderRightColor: color };
}
