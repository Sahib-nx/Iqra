import React from 'react';
import { View } from 'react-native';

import { AppText } from '@/components/AppText';
import { PlaceholderSection } from '@/components/PlaceholderSection';
import { ScreenContainer } from '@/components/ScreenContainer';
import { useTheme } from '@/theme/ThemeProvider';

export default function KnowledgeScreen(): React.JSX.Element {
  const { theme } = useTheme();

  return (
    <ScreenContainer>
      <View style={{ gap: theme.spacing.xs }}>
        <AppText variant="title" accessibilityRole="header">
          Knowledge
        </AppText>
        <AppText variant="body" tone="secondary">
          Saved explanations, notes, reflections, and revision tools.
        </AppText>
      </View>

      <PlaceholderSection
        title="Knowledge Vault placeholder"
        phaseLabel="Planned — Phase 5"
        description="Searchable notes, provenance-labelled takeaways, flashcards, and spaced repetition are deferred until Phase 5."
      />
    </ScreenContainer>
  );
}
