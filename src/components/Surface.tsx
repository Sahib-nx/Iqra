import React from 'react';
import { View, type ViewProps, type ViewStyle } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';

export type SurfaceVariant = 'flat' | 'subtle' | 'bordered';

export interface SurfaceProps extends ViewProps {
  variant?: SurfaceVariant;
  padding?: keyof ReturnType<typeof useTheme>['theme']['spacing'];
}

export function Surface({
  variant = 'bordered',
  padding = 'lg',
  style,
  children,
  ...rest
}: SurfaceProps): React.JSX.Element {
  const { theme } = useTheme();

  const variantStyle: ViewStyle =
    variant === 'flat'
      ? { backgroundColor: theme.colors.surface }
      : variant === 'subtle'
        ? { backgroundColor: theme.colors.surfaceSubtle }
        : {
            backgroundColor: theme.colors.surface,
            borderWidth: 1,
            borderColor: theme.colors.border,
          };

  return (
    <View
      style={[
        {
          borderRadius: theme.radii.md,
          padding: theme.spacing[padding],
        },
        variantStyle,
        style,
      ]}
      {...rest}
    >
      {children}
    </View>
  );
}
