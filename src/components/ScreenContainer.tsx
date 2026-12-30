import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';

export interface ScreenContainerProps {
  children: React.ReactNode;
  scroll?: boolean;
}

/**
 * Responsive safe-area container that caps content width on tablets so prose
 * and shell sections maintain comfortable reading measure rather than stretching.
 */
export function ScreenContainer({
  children,
  scroll = true,
}: ScreenContainerProps): React.JSX.Element {
  const { theme, layout } = useTheme();
  const insets = useSafeAreaInsets();

  const horizontalPadding = layout.isTablet ? theme.spacing['3xl'] : theme.spacing.lg;
  const bottomPadding =
    layout.navigationMode === 'bottom-tabs'
      ? theme.spacing['2xl']
      : Math.max(insets.bottom, theme.spacing['2xl']);

  const innerContent = (
    <View
      style={[
        styles.inner,
        {
          maxWidth: layout.contentMaxWidth,
          paddingTop: theme.spacing['2xl'],
          paddingBottom: bottomPadding,
          paddingStart: horizontalPadding,
          paddingEnd: horizontalPadding,
          gap: theme.spacing.lg,
        },
      ]}
    >
      {children}
    </View>
  );

  if (!scroll) {
    return (
      <View
        style={[
          styles.flex,
          {
            backgroundColor: theme.colors.background,
            paddingTop: insets.top,
          },
        ]}
      >
        {innerContent}
      </View>
    );
  }

  return (
    <ScrollView
      style={[styles.flex, { backgroundColor: theme.colors.background }]}
      contentContainerStyle={[
        styles.scrollContent,
        { paddingTop: insets.top },
      ]}
    >
      {innerContent}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    alignItems: 'center',
  },
  inner: {
    width: '100%',
    alignSelf: 'center',
  },
});
