import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BookMarked, BookOpen, Home, Settings, Users } from 'lucide-react-native';

import { AppText } from './AppText';
import { IqraWordmark } from './brand';
import { PRIMARY_NAV_ITEMS, type AppRouteKey, type PrimaryNavItem } from '@/navigation/routes';
import { trailingBorderStyle } from '@/theme/rtl';
import { useTheme } from '@/theme/ThemeProvider';

export interface AdaptiveNavigationProps {
  activeKey: AppRouteKey;
  onNavigate: (item: PrimaryNavItem) => void;
}

function NavIcon({
  routeKey,
  color,
  size = 20,
}: {
  routeKey: AppRouteKey;
  color: string;
  size?: number;
}): React.JSX.Element {
  const strokeWidth = 1.75;
  switch (routeKey) {
    case 'home':
      return <Home size={size} color={color} strokeWidth={strokeWidth} />;
    case 'library':
      return <BookOpen size={size} color={color} strokeWidth={strokeWidth} />;
    case 'rooms':
      return <Users size={size} color={color} strokeWidth={strokeWidth} />;
    case 'knowledge':
      return <BookMarked size={size} color={color} strokeWidth={strokeWidth} />;
    case 'settings':
      return <Settings size={size} color={color} strokeWidth={strokeWidth} />;
  }
}

/**
 * Adaptive Maktabah navigation per DESIGN.md:
 * - Phone (< 600dp): flat bottom tab bar (64dp + safe area, top hairline).
 * - Tablet (600–839dp): 80dp leading side rail.
 * - Expanded (>= 1024dp): 220dp labeled leading side rail.
 */
export function AdaptiveNavigation({
  activeKey,
  onNavigate,
}: AdaptiveNavigationProps): React.JSX.Element {
  const { theme, layout, isRtl } = useTheme();
  const insets = useSafeAreaInsets();

  if (layout.navigationMode === 'rail') {
    const railWidth = layout.showRailLabelsExpanded
      ? theme.layout.navRailExpandedWidth
      : theme.layout.navRailWidth;

    return (
      <View
        accessibilityRole="tablist"
        style={[
          styles.rail,
          trailingBorderStyle(isRtl, 1, theme.colors.border),
          {
            width: railWidth,
            backgroundColor: theme.colors.surface,
            paddingTop: Math.max(insets.top, theme.spacing.lg) + theme.spacing.md,
            paddingBottom: Math.max(insets.bottom, theme.spacing.lg),
            paddingHorizontal: theme.spacing.sm,
            gap: theme.spacing.xs,
          },
        ]}
      >
        <View
          style={[
            styles.brandBlock,
            {
              paddingHorizontal: theme.spacing.sm,
              paddingBottom: theme.spacing.xl,
              flexDirection: layout.showRailLabelsExpanded ? 'row' : 'column',
              alignItems: 'center',
              justifyContent: layout.showRailLabelsExpanded ? 'flex-start' : 'center',
              gap: theme.spacing.sm,
            },
          ]}
        >
          <IqraWordmark
            variant="compact"
            size={layout.showRailLabelsExpanded ? 30 : 34}
          />
          {layout.showRailLabelsExpanded ? (
            <AppText
              variant="title"
              fontRole="editorial"
              tone="accent"
              style={{ letterSpacing: 0.6 }}
            >
              IQRA
            </AppText>
          ) : null}
        </View>

        {PRIMARY_NAV_ITEMS.map((item) => {
          const isSelected = item.key === activeKey;
          const iconColor = isSelected ? theme.colors.accent : theme.colors.textMuted;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="tab"
              accessibilityLabel={item.accessibilityLabel}
              accessibilityState={{ selected: isSelected }}
              onPress={() => onNavigate(item)}
              style={({ pressed }) => [
                styles.railItem,
                {
                  minHeight: theme.layout.minTouchTarget,
                  borderRadius: theme.radii.md,
                  backgroundColor: isSelected
                    ? theme.colors.accentSubtle
                    : 'transparent',
                  paddingHorizontal: theme.spacing.md,
                  flexDirection: layout.showRailLabelsExpanded ? 'row' : 'column',
                  justifyContent: layout.showRailLabelsExpanded ? 'flex-start' : 'center',
                  gap: layout.showRailLabelsExpanded ? theme.spacing.md : theme.spacing.xs,
                  opacity: pressed ? 0.78 : 1,
                },
              ]}
            >
              <NavIcon routeKey={item.key} color={iconColor} size={20} />
              <AppText
                variant="caption"
                tone={isSelected ? 'accent' : 'secondary'}
                align={layout.showRailLabelsExpanded ? 'start' : 'center'}
                numberOfLines={1}
              >
                {layout.showRailLabelsExpanded ? item.label : item.shortLabel}
              </AppText>
            </Pressable>
          );
        })}
      </View>
    );
  }

  return (
    <View
      accessibilityRole="tablist"
      style={[
        styles.bottomBar,
        {
          backgroundColor: theme.colors.surface,
          borderTopColor: theme.colors.border,
          paddingBottom: Math.max(insets.bottom, theme.spacing.xs),
          minHeight: theme.layout.bottomTabHeight + insets.bottom,
        },
      ]}
    >
      {PRIMARY_NAV_ITEMS.map((item) => {
        const isSelected = item.key === activeKey;
        const iconColor = isSelected ? theme.colors.accent : theme.colors.textMuted;
        return (
          <Pressable
            key={item.key}
            accessibilityRole="tab"
            accessibilityLabel={item.accessibilityLabel}
            accessibilityState={{ selected: isSelected }}
            onPress={() => onNavigate(item)}
            style={({ pressed }) => [
              styles.bottomItem,
              {
                minHeight: theme.layout.minTouchTarget,
                opacity: pressed ? 0.78 : 1,
              },
            ]}
          >
            <View
              style={[
                styles.bottomIndicator,
                {
                  borderRadius: theme.radii.pill,
                  backgroundColor: isSelected
                    ? theme.colors.accentSubtle
                    : 'transparent',
                },
              ]}
            >
              <NavIcon routeKey={item.key} color={iconColor} size={19} />
            </View>
            <AppText
              variant="caption"
              tone={isSelected ? 'accent' : 'muted'}
              align="center"
              numberOfLines={1}
            >
              {item.shortLabel}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  rail: {
    flexShrink: 0,
  },
  brandBlock: {
    width: '100%',
  },
  railItem: {
    alignItems: 'center',
  },
  bottomBar: {
    flexDirection: 'row',
    borderTopWidth: 1,
    paddingTop: 6,
  },
  bottomItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  bottomIndicator: {
    width: 48,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
