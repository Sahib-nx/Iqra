import React from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import Svg, { G, Path } from 'react-native-svg';

import {
  IQRA_WORDMARK_ASPECT,
  IQRA_WORDMARK_PATH,
  IQRA_WORDMARK_VIEWBOX,
} from './IqraWordmark';
import { brandColors } from '@/theme/tokens';

export interface IqraEmblemProps {
  /** Height of the arch + open-book emblem in dp. */
  size?: number;
  style?: ViewStyle;
  accessibilityLabel?: string;
}

/**
 * Pure vector SVG recreation of the official lobed Islamic arch emblem
 * with crescent, gold اقرأ calligraphy, and open book on a rehal stand.
 * Never mirrors in RTL mode.
 */
export function IqraEmblem({
  size = 160,
  style,
  accessibilityLabel = 'اقرأ emblem',
}: IqraEmblemProps): React.JSX.Element {
  const width = Math.round(size * 0.78);
  const markH = 92;
  const markW = markH * IQRA_WORDMARK_ASPECT;

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
      style={[styles.noMirror, style]}
    >
      <Svg width={width} height={size} viewBox="0 0 200 256" style={styles.noMirror}>
        {/* Outer Burnished Gold lobed pointed Islamic arch frame */}
        <Path
          d="M100 10 C112 28 134 38 144 58 C164 62 178 78 178 100 L178 214 L22 214 L22 100 C22 78 36 62 56 58 C66 38 88 28 100 10 Z"
          fill={brandColors.parchment}
          stroke={brandColors.burnishedGold}
          strokeWidth={5}
        />
        {/* Inner Deep Emerald arch fill */}
        <Path
          d="M100 20 C110 35 129 44 138 62 C156 66 168 80 168 99 L168 204 L32 204 L32 99 C32 80 44 66 62 62 C71 44 90 35 100 20 Z"
          fill={brandColors.deepEmerald}
        />
        {/* Gold crescent */}
        <Path
          d="M102 44 C92 46 86 56 89 66 C92 75 103 80 112 75 C103 75 96 68 96 59 C96 53 98 48 102 44 Z"
          fill={brandColors.burnishedGold}
        />
        {/* Exact gold calligraphic اقرأ wordmark */}
        <G transform={`translate(${(200 - markW) / 2}, 84)`}>
          <Svg width={markW} height={markH} viewBox={IQRA_WORDMARK_VIEWBOX}>
            <Path d={IQRA_WORDMARK_PATH} fill={brandColors.burnishedGold} fillRule="evenodd" />
          </Svg>
        </G>
        {/* Wooden rehal stand crossing beneath the open book */}
        <Path
          d="M52 246 L100 218 L148 246 L132 246 L100 227 L68 246 Z"
          fill="#6C492B"
        />
        <Path
          d="M42 199 L100 222 L158 199 L158 206 L100 230 L42 206 Z"
          fill="#8A613B"
        />
        {/* Open book pages */}
        <Path
          d="M100 201 C84 190 66 187 48 191 L44 200 C63 197 82 201 100 216 C118 201 137 197 156 200 L152 191 C134 187 116 190 100 201 Z"
          fill={brandColors.parchment}
        />
        {/* Subtle spine crease */}
        <Path
          d="M100 201 L100 216"
          stroke={brandColors.burnishedGold}
          strokeWidth={1.6}
        />
      </Svg>
    </View>
  );
}

/**
 * Minimalist open-book outline icon matching the Splash Screen Preview.
 */
export function IqraBookLineIcon({
  size = 24,
  color = brandColors.burnishedGold,
}: {
  size?: number;
  color?: string;
}): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" style={styles.noMirror}>
      <Path
        d="M12 6.5C10.2 5.2 7.5 4.8 4.5 5.3C3.9 5.4 3.5 5.9 3.5 6.5V17.4C3.5 18.1 4.1 18.6 4.8 18.5C7.6 18.1 10.1 18.6 12 20M12 6.5C13.8 5.2 16.5 4.8 19.5 5.3C20.1 5.4 20.5 5.9 20.5 6.5V17.4C20.5 18.1 19.9 18.6 19.2 18.5C16.4 18.1 13.9 18.6 12 20M12 6.5V20"
        stroke={color}
        strokeWidth={1.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

const styles = StyleSheet.create({
  noMirror: {
    transform: [{ scaleX: 1 }],
  },
});
