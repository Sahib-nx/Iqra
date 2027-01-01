import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { IqraBookLineIcon } from './IqraEmblem';
import { brandColors } from '@/theme/tokens';
import { useTheme } from '@/theme/ThemeProvider';

export interface IqraSplashOverlayProps {
  visible: boolean;
}

/**
 * In-app splash view matching the Brand Identity System "Splash Screen Preview":
 * - Warm Parchment (#F7F4EE) in light mode / Deep Night Emerald (#0B221A) in dark mode
 * - Centered emerald-and-gold arch emblem with open book & اقرأ calligraphy
 * - Minimalist open-book line icon
 * - Lockup: اقرأ • IQRA + subtitle
 * - Subtle journey footer line
 */
export function IqraSplashOverlay({
  visible,
}: IqraSplashOverlayProps): React.JSX.Element | null {
  const { resolvedScheme, fontsLoaded } = useTheme();
  if (!visible) return null;

  const isDark = resolvedScheme === 'dark';
  const bg = isDark ? brandColors.deepNightEmerald : brandColors.parchment;
  const primaryText = isDark ? brandColors.burnishedGold : brandColors.deepEmerald;
  const secondaryText = isDark ? brandColors.softSage : '#3E4944';
  const mutedText = isDark ? '#98B2A8' : '#525F59';

  return (
    <View style={[styles.container, { backgroundColor: bg }]} accessibilityLabel="Loading Iqra">
      <View style={styles.center}>
        <Image
          source={require('../../../assets/images/splash-icon.png')}
          style={styles.emblem}
          resizeMode="contain"
          accessibilityLabel="اقرأ emblem"
        />

        <View style={styles.iconWrap}>
          <IqraBookLineIcon size={26} color={brandColors.burnishedGold} />
        </View>

        <View style={styles.lockupRow}>
          <Text
            style={[
              styles.lockupArabic,
              {
                color: primaryText,
                fontFamily: fontsLoaded ? 'Amiri_700Bold' : undefined,
              },
            ]}
          >
            اقرأ
          </Text>
          <Text style={[styles.lockupDot, { color: brandColors.burnishedGold }]}>•</Text>
          <Text
            style={[
              styles.lockupLatin,
              {
                color: primaryText,
                fontFamily: fontsLoaded ? 'Literata_600SemiBold' : undefined,
              },
            ]}
          >
            IQRA
          </Text>
        </View>

        <Text
          style={[
            styles.subtitle,
            {
              color: secondaryText,
              fontFamily: fontsLoaded ? 'Inter_400Regular' : undefined,
            },
          ]}
        >
          Reading, learning and knowledge companion
        </Text>
      </View>

      <View style={styles.footer}>
        <Text
          style={[
            styles.journey,
            {
              color: mutedText,
              fontFamily: fontsLoaded ? 'Inter_500Medium' : undefined,
            },
          ]}
        >
          Read • Understand • Discuss • Reflect • Remember • Apply
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 999,
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 28,
    paddingTop: 72,
    paddingBottom: 42,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emblem: {
    width: 196,
    height: 196,
  },
  iconWrap: {
    marginTop: 22,
    marginBottom: 10,
  },
  lockupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  lockupArabic: {
    fontSize: 28,
    lineHeight: 40,
    writingDirection: 'rtl',
  },
  lockupDot: {
    fontSize: 18,
    lineHeight: 24,
  },
  lockupLatin: {
    fontSize: 22,
    lineHeight: 30,
    letterSpacing: 1.4,
  },
  subtitle: {
    marginTop: 6,
    fontSize: 14,
    lineHeight: 21,
    textAlign: 'center',
  },
  footer: {
    alignItems: 'center',
    gap: 6,
  },
  journey: {
    fontSize: 11,
    lineHeight: 16,
    letterSpacing: 0.2,
    textAlign: 'center',
  },
});
