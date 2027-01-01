import React from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';

import { brandColors } from '@/theme/tokens';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Exact 1:1 traced vector silhouette of the official calligraphic اقرأ wordmark
 * from the Brand Identity System board (viewBox 0 0 269.4 284.0).
 * Rendered with fillRule="evenodd" to preserve the inner ق loop counter.
 */
export const IQRA_WORDMARK_VIEWBOX = '0 0 269.4 284.0';
export const IQRA_WORDMARK_ASPECT = 269.4 / 284.0;
export const IQRA_WORDMARK_PATH =
  'M39.8,17.2Q43.7,14.2 49.5,13.1L49.5,13.1L46.8,16.6Q44.1,20.0 40.5,23.0Q36.8,26.0 31.5,30.3L31.5,30.3L32.4,33.0L36.5,34.3Q40.6,35.6 44.9,36.1Q49.2,36.6 54.0,36.1Q58.8,35.6 70.0,33.0L70.0,33.0L63.4,38.2Q56.8,43.4 47.5,50.1Q38.1,56.9 16.8,72.9L16.8,72.9L19.2,69.2Q21.7,65.4 30.7,54.0L30.7,54.0L28.4,52.0Q26.0,50.1 24.9,47.7Q23.7,45.3 23.9,42.0Q24.1,38.7 26.0,34.5Q27.9,30.3 31.8,25.2Q35.8,20.2 39.8,17.2Z M250.2,42.2L250.2,42.2L251.4,42.7L252.2,52.2Q253.0,61.6 254.2,80.3Q255.4,99.1 256.0,117.1Q256.6,135.2 256.0,147.9Q255.4,160.7 253.4,170.8Q251.3,180.8 247.4,191.0Q243.4,201.2 238.4,210.6Q233.4,220.1 224.0,234.4L224.0,234.4L228.1,221.9Q232.1,209.3 234.3,194.6Q236.5,179.9 236.6,158.8Q236.6,137.7 235.9,114.3Q235.2,91.0 237.3,77.0Q239.5,62.9 250.2,42.2Z M189.2,53.0L189.2,53.0L210.7,69.1L194.3,89.0L174.5,74.6L158.9,93.1L139.0,77.7L155.1,57.0L160.3,61.0Q165.5,65.1 174.5,71.2L174.5,71.2Z M60.1,54.6L60.1,54.6L61.0,71.1Q61.8,87.6 62.9,108.5Q64.1,129.3 64.2,144.2Q64.2,159.2 62.9,167.9Q61.5,176.6 58.5,184.1Q55.5,191.7 50.2,200.1Q44.9,208.6 37.3,217.6Q29.7,226.5 13.6,241.9L13.6,241.9L21.8,230.9Q30.0,220.0 34.5,212.7Q38.9,205.3 40.8,199.3Q42.8,193.3 43.7,185.1Q44.6,176.9 44.0,163.3Q43.3,149.7 41.3,132.1Q39.4,114.6 38.8,104.4Q38.2,94.3 39.3,89.1Q40.4,83.9 43.8,78.1Q47.3,72.3 60.1,54.6Z M174.6,102.5Q178.2,101.5 182.9,102.3Q187.6,103.2 192.7,106.3Q197.8,109.5 202.3,115.0Q206.8,120.5 209.9,127.8Q213.0,135.2 214.3,143.8Q215.6,152.5 214.8,160.9Q214.1,169.3 211.8,176.3Q209.4,183.3 206.1,188.2Q202.8,193.2 198.9,196.4Q195.1,199.7 190.1,202.3Q185.2,204.9 179.3,206.9Q173.5,208.9 167.3,210.1Q161.2,211.2 155.1,211.6Q149.0,211.9 142.8,211.2Q136.7,210.4 123.3,206.5L123.3,206.5L120.3,216.2Q117.3,226.0 112.8,234.6Q108.2,243.1 101.8,250.1Q95.4,257.2 88.0,261.9Q80.5,266.6 72.8,268.5Q65.0,270.3 54.6,269.2Q44.2,268.2 12.3,260.7L12.3,260.7L12.5,259.6L25.2,256.8Q38.0,254.0 50.8,249.2Q63.5,244.5 74.8,237.9Q86.2,231.4 94.1,224.8Q102.0,218.2 111.5,206.9L111.5,206.9L106.5,199.2Q101.6,191.4 100.7,186.1Q99.7,180.7 102.3,173.9Q105.0,167.1 113.7,150.2L113.7,150.2L115.6,155.7Q117.5,161.2 120.2,165.6Q123.0,170.1 126.8,173.3Q130.7,176.6 135.9,178.6Q141.1,180.6 147.9,181.3Q154.7,182.0 163.1,181.2Q171.4,180.4 179.9,178.2Q188.4,176.0 194.2,173.5Q200.1,171.0 204.5,167.5L204.5,167.5L203.8,164.9Q203.0,162.4 200.3,155.9L200.3,155.9L192.7,160.0Q185.0,164.1 178.9,166.1Q172.9,168.0 169.1,167.9Q165.3,167.9 162.5,166.3Q159.7,164.7 157.3,161.2Q154.9,157.7 153.8,153.1Q152.6,148.4 153.1,142.7Q153.6,136.9 155.8,129.7Q157.9,122.5 161.2,116.2Q164.6,110.0 167.8,106.8Q171.0,103.5 174.6,102.5Z M174.6,128.3Q171.7,128.5 168.5,130.1Q165.3,131.6 158.7,137.4L158.7,137.4L161.9,138.9Q165.2,140.4 169.6,141.2Q174.1,142.0 179.0,141.6Q183.9,141.2 193.6,138.5L193.6,138.5L191.7,136.2Q189.8,133.9 186.9,131.9Q184.1,130.0 180.8,129.1Q177.6,128.1 174.6,128.3Z';

export type IqraWordmarkVariant = 'primary' | 'compact' | 'monochrome' | 'badge';
export type IqraBrandMode = 'light' | 'dark' | 'auto';

export interface IqraWordmarkProps {
  variant?: IqraWordmarkVariant;
  mode?: IqraBrandMode;
  /** Height in dp. Width scales automatically from the exact calligraphic aspect ratio. */
  size?: number;
  /** Optional explicit fill override (e.g. inside custom colored surfaces). */
  color?: string;
  style?: ViewStyle;
  accessibilityLabel?: string;
}

/**
 * Reusable pure vector SVG wordmark for اقرأ (Iqra).
 * Always locks `transform: [{ scaleX: 1 }]` so `I18nManager.isRTL` can never
 * mirror or distort the calligraphic Arabic letterforms.
 */
export function IqraWordmark({
  variant = 'primary',
  mode = 'auto',
  size,
  color,
  style,
  accessibilityLabel = 'اقرأ — Iqra',
}: IqraWordmarkProps): React.JSX.Element {
  const { resolvedScheme } = useTheme();
  const effectiveMode = mode === 'auto' ? resolvedScheme : mode;
  const resolvedHeight =
    size ?? (variant === 'compact' ? 28 : variant === 'badge' ? 32 : 72);

  if (variant === 'badge') {
    const iconSize = resolvedHeight;
    const markH = iconSize * 0.68;
    const markW = markH * IQRA_WORDMARK_ASPECT;
    return (
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={accessibilityLabel}
        style={[styles.noMirror, style]}
      >
        <Svg
          width={iconSize}
          height={iconSize}
          viewBox={`0 0 ${iconSize} ${iconSize}`}
          style={styles.noMirror}
        >
          <Rect
            x={0}
            y={0}
            width={iconSize}
            height={iconSize}
            rx={iconSize * 0.24}
            fill={brandColors.deepEmerald}
          />
          <Svg
            x={(iconSize - markW) / 2}
            y={(iconSize - markH) / 2}
            width={markW}
            height={markH}
            viewBox={IQRA_WORDMARK_VIEWBOX}
          >
            <Path d={IQRA_WORDMARK_PATH} fill="#FFFFFF" fillRule="evenodd" />
          </Svg>
        </Svg>
      </View>
    );
  }

  const fill =
    color ??
    (variant === 'monochrome'
      ? effectiveMode === 'dark'
        ? '#FFFFFF'
        : brandColors.scholarInk
      : effectiveMode === 'dark'
        ? brandColors.burnishedGold
        : brandColors.deepEmerald);

  const width = Math.round(resolvedHeight * IQRA_WORDMARK_ASPECT * 10) / 10;

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
      style={[styles.noMirror, style]}
    >
      <Svg
        width={width}
        height={resolvedHeight}
        viewBox={IQRA_WORDMARK_VIEWBOX}
        style={styles.noMirror}
      >
        <Path d={IQRA_WORDMARK_PATH} fill={fill} fillRule="evenodd" />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  // Prevent React Native RTL layout mirroring from flipping calligraphic Arabic SVG strokes.
  noMirror: {
    transform: [{ scaleX: 1 }],
  },
});
