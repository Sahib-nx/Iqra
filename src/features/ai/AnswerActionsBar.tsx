import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import {
  BookmarkCheck,
  BookmarkPlus,
  BookOpenCheck,
  FilePlus2,
  RefreshCw,
  Share2,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { useTheme } from '@/theme/ThemeProvider';

export interface AnswerActionsBarProps {
  onSaveToNotes: () => void;
  onSaveToVault: () => void;
  onShareWithRoom: () => void;
  onShareWithRoomKnowledge: () => void;
  savingVault?: boolean;
  savedToVault?: boolean;
  onRetry?: () => void;
  onSwitchProvider?: () => void;
  switchProviderLabel?: string;
  compact?: boolean;
}

/**
 * Shared answer action bar rendered cleanly beneath suitable AI answers across
 * ExplainSheet (primary + follow-ups) and ReadingConversationPanel (phone + tablet).
 *
 * Exposes all four approved Iqra destinations:
 * - Save to Notes
 * - Save to Knowledge Vault (with duplicate-save prevention state)
 * - Share with Room
 * - Share with Room Knowledge (targets Room Knowledge collections/categories)
 */
export function AnswerActionsBar({
  onSaveToNotes,
  onSaveToVault,
  onShareWithRoom,
  onShareWithRoomKnowledge,
  savingVault = false,
  savedToVault = false,
  onRetry,
  onSwitchProvider,
  switchProviderLabel,
  compact = false,
}: AnswerActionsBarProps): React.JSX.Element {
  const { theme } = useTheme();
  const minHeight = compact ? 36 : 42;
  const iconSize = compact ? 14 : 15;

  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Save answer to notes"
        onPress={onSaveToNotes}
        style={[
          styles.btn,
          {
            minHeight,
            backgroundColor: theme.colors.accentSubtle,
            borderRadius: theme.radii.sm,
          },
        ]}
      >
        <FilePlus2 size={iconSize} color={theme.colors.accent} strokeWidth={1.75} />
        <AppText variant="caption" tone="accent">
          Save to Notes
        </AppText>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          savedToVault ? 'Already saved to Knowledge Vault' : 'Save answer to Knowledge Vault'
        }
        disabled={savingVault || savedToVault}
        onPress={onSaveToVault}
        style={[
          styles.btn,
          {
            minHeight,
            backgroundColor: savedToVault
              ? theme.colors.accentSubtle
              : theme.colors.surfaceSubtle,
            borderRadius: theme.radii.sm,
            opacity: savingVault ? 0.6 : 1,
          },
        ]}
      >
        {savedToVault ? (
          <BookmarkCheck size={iconSize} color={theme.colors.accent} strokeWidth={1.75} />
        ) : (
          <BookmarkPlus size={iconSize} color={theme.colors.textPrimary} strokeWidth={1.75} />
        )}
        <AppText variant="caption" tone={savedToVault ? 'accent' : 'primary'}>
          {savedToVault ? 'Saved in Vault' : savingVault ? 'Saving…' : 'Save to Vault'}
        </AppText>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Share answer with reading room"
        onPress={onShareWithRoom}
        style={[
          styles.btn,
          {
            minHeight,
            backgroundColor: theme.colors.surfaceSubtle,
            borderRadius: theme.radii.sm,
          },
        ]}
      >
        <Share2 size={iconSize} color={theme.colors.textPrimary} strokeWidth={1.75} />
        <AppText variant="caption">Share with Room</AppText>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Share answer with room knowledge"
        onPress={onShareWithRoomKnowledge}
        style={[
          styles.btn,
          {
            minHeight,
            backgroundColor: theme.colors.surfaceSubtle,
            borderWidth: 1,
            borderColor: theme.colors.borderStrong,
            borderRadius: theme.radii.sm,
          },
        ]}
      >
        <BookOpenCheck size={iconSize} color={theme.colors.highlight} strokeWidth={1.75} />
        <AppText variant="caption" tone="highlight">
          Room Knowledge
        </AppText>
      </Pressable>

      {onRetry ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Regenerate explanation"
          onPress={onRetry}
          style={[
            styles.btn,
            {
              minHeight,
              backgroundColor: theme.colors.surfaceSubtle,
              borderRadius: theme.radii.sm,
            },
          ]}
        >
          <RefreshCw size={iconSize} color={theme.colors.textPrimary} strokeWidth={1.75} />
          <AppText variant="caption">Retry</AppText>
        </Pressable>
      ) : null}

      {onSwitchProvider && switchProviderLabel ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={switchProviderLabel}
          onPress={onSwitchProvider}
          style={[
            styles.btn,
            {
              minHeight,
              backgroundColor: theme.colors.surfaceSubtle,
              borderRadius: theme.radii.sm,
            },
          ]}
        >
          <AppText variant="caption">{switchProviderLabel}</AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
  },
});
