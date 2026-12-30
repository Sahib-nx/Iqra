import React from 'react';
import { StyleSheet, View } from 'react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { Surface } from '@/components/Surface';
import { recordCrashReport } from '@/core/telemetry';

interface AppErrorBoundaryProps {
  children: React.ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  errorLabel: string;
}

/**
 * Top-level privacy-safe React ErrorBoundary (Phase 7 reliability gate).
 * Records only redacted error metadata (never book content, notes, or keys)
 * and renders a calm recovery screen instead of an unrecoverable blank screen.
 */
export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  override state: AppErrorBoundaryState = { hasError: false, errorLabel: '' };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return {
      hasError: true,
      errorLabel: error?.name || 'UnexpectedError',
    };
  }

  override componentDidCatch(error: Error): void {
    recordCrashReport(error.name, error.message, 'root_error_boundary');
  }

  handleRecover = (): void => {
    this.setState({ hasError: false, errorLabel: '' });
  };

  override render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <View style={styles.root}>
        <Surface variant="bordered" padding="xl">
          <View style={styles.content}>
            <AppText variant="caption" tone="danger">
              UNEXPECTED ERROR
            </AppText>
            <AppText variant="title" accessibilityRole="header">
              Something went wrong
            </AppText>
            <AppText variant="bodySmall" tone="secondary">
              Your locally saved books, notes, and Knowledge Vault entries remain safe on your
              device. No API keys, book text, or audio were logged ({this.state.errorLabel}).
            </AppText>
            <AppButton
              label="Try Again"
              onPress={this.handleRecover}
              accessibilityLabel="Recover and reload the screen"
            />
          </View>
        </Surface>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'center',
    padding: 24,
  },
  content: {
    gap: 12,
  },
});
