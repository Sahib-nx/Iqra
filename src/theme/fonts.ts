import { Amiri_400Regular } from '@expo-google-fonts/amiri/400Regular';
import { Amiri_700Bold } from '@expo-google-fonts/amiri/700Bold';
import { IBMPlexSansArabic_400Regular } from '@expo-google-fonts/ibm-plex-sans-arabic/400Regular';
import { IBMPlexSansArabic_600SemiBold } from '@expo-google-fonts/ibm-plex-sans-arabic/600SemiBold';
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Literata_400Regular } from '@expo-google-fonts/literata/400Regular';
import { Literata_600SemiBold } from '@expo-google-fonts/literata/600SemiBold';
import { NotoNaskhArabic_400Regular } from '@expo-google-fonts/noto-naskh-arabic/400Regular';
import { NotoNaskhArabic_700Bold } from '@expo-google-fonts/noto-naskh-arabic/700Bold';
import { NotoNastaliqUrdu_400Regular } from '@expo-google-fonts/noto-nastaliq-urdu/400Regular';
import { NotoNastaliqUrdu_700Bold } from '@expo-google-fonts/noto-nastaliq-urdu/700Bold';

import type { UrduScriptPreference } from '@/domain/models';
import type { SupportedLanguage } from './rtl';

/**
 * Official اقرأ (Iqra) Brand Identity System font map:
 * - Reading: Amiri (Arabic) / Literata (English/Latin)
 * - UI: IBM Plex Sans Arabic (Arabic/Urdu UI) / Inter (English/Latin UI)
 * - Reader Urdu script options (preserved): Noto Nastaliq Urdu (default) / Noto Naskh Arabic
 * Subpath imports ensure Metro bundles only the exact static weights listed here.
 */
export const IQRA_FONT_MAP = {
  Amiri_400Regular,
  Amiri_700Bold,
  Literata_400Regular,
  Literata_600SemiBold,
  IBMPlexSansArabic_400Regular,
  IBMPlexSansArabic_600SemiBold,
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  NotoNastaliqUrdu_400Regular,
  NotoNastaliqUrdu_700Bold,
  NotoNaskhArabic_400Regular,
  NotoNaskhArabic_700Bold,
};

export type FontRole = 'ui' | 'editorial' | 'scripture';

export function resolveFontFamily(params: {
  role: FontRole;
  language?: SupportedLanguage;
  bold?: boolean;
  urduScript?: UrduScriptPreference;
}): string {
  const { role, language = 'en', bold = false, urduScript = 'nastaliq' } = params;

  if (language === 'ur') {
    if (role === 'ui') {
      return bold ? 'IBMPlexSansArabic_600SemiBold' : 'IBMPlexSansArabic_400Regular';
    }
    return urduScript === 'naskh'
      ? bold
        ? 'NotoNaskhArabic_700Bold'
        : 'NotoNaskhArabic_400Regular'
      : bold
        ? 'NotoNastaliqUrdu_700Bold'
        : 'NotoNastaliqUrdu_400Regular';
  }

  if (language === 'ar') {
    if (role === 'ui') {
      return bold ? 'IBMPlexSansArabic_600SemiBold' : 'IBMPlexSansArabic_400Regular';
    }
    return bold ? 'Amiri_700Bold' : 'Amiri_400Regular';
  }

  if (role === 'editorial') {
    return bold ? 'Literata_600SemiBold' : 'Literata_400Regular';
  }

  return bold ? 'Inter_600SemiBold' : 'Inter_400Regular';
}
