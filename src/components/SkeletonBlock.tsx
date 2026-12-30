import React from 'react';
import { View, type ViewStyle } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';

export interface SkeletonBlockProps {
  height?: number;
  width?: ViewStyle['width'];
  radius?: number;
}

/**
 * Calm tonal skeleton block matching DESIGN.md (no pulsing neon shimmer).
 */
export function SkeletonBlock({
  height = 16,
  width = '100%',
  radius,
}: SkeletonBlockProps): React.JSX.Element {
  const { theme } = useTheme();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={{
        height,
        width,
        borderRadius: radius ?? theme.radii.sm,
        backgroundColor: theme.colors.surfaceSubtle,
      }}
    />
  );
}
