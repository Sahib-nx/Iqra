import React from 'react';
import { View } from 'react-native';

import { AppText } from './AppText';
import { Surface } from './Surface';
import { useTheme } from '@/theme/ThemeProvider';

export interface PlaceholderSectionProps {
  title: string;
  phaseLabel: string;
  description: string;
}

export function PlaceholderSection({
  title,
  phaseLabel,
  description,
}: PlaceholderSectionProps): React.JSX.Element {
  const { theme } = useTheme();

  return (
    <Surface variant="bordered" padding="xl">
      <View style={{ gap: theme.spacing.sm }}>
        <View
          style={{
            alignSelf: 'flex-start',
            backgroundColor: theme.colors.accentSubtle,
            borderRadius: theme.radii.pill,
            paddingHorizontal: theme.spacing.md,
            paddingVertical: theme.spacing.xs,
          }}
        >
          <AppText variant="caption" tone="accent">
            {phaseLabel}
          </AppText>
        </View>
        <AppText variant="heading" accessibilityRole="header">
          {title}
        </AppText>
        <AppText variant="body" tone="secondary">
          {description}
        </AppText>
      </View>
    </Surface>
  );
}
