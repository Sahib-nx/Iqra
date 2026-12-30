import React from 'react';
import { View } from 'react-native';

import { AppText } from '@/components/AppText';
import { PlaceholderSection } from '@/components/PlaceholderSection';
import { ScreenContainer } from '@/components/ScreenContainer';
import { useTheme } from '@/theme/ThemeProvider';

export default function RoomsScreen(): React.JSX.Element {
  const { theme } = useTheme();

  return (
    <ScreenContainer>
      <View style={{ gap: theme.spacing.xs }}>
        <AppText variant="title" accessibilityRole="header">
          Rooms
        </AppText>
        <AppText variant="body" tone="secondary">
          Small-group collaborative study with separate private and shared permissions.
        </AppText>
      </View>

      <PlaceholderSection
        title="Reading rooms placeholder"
        phaseLabel="Planned — Phase 4"
        description="Room invites, membership RLS policies, shared reading locations, and session recaps are out of scope for Phase 0."
      />
    </ScreenContainer>
  );
}
