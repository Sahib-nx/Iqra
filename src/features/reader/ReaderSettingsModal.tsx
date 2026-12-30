import React from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { Minus, Plus, X } from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import type { ReaderPaperTheme, UrduScriptPreference } from '@/domain/models';
import { usePreferencesStore } from '@/store/usePreferencesStore';
import { useTheme } from '@/theme/ThemeProvider';

export interface ReaderSettingsModalProps {
  visible: boolean;
  onClose: () => void;
}

const PAPER_OPTIONS: readonly { key: ReaderPaperTheme; label: string; swatch: string }[] = [
  { key: 'canvas', label: 'Canvas', swatch: '#F6F2E9' },
  { key: 'sepia', label: 'Sepia', swatch: '#EFE6D2' },
  { key: 'dark', label: 'Dark', swatch: '#121614' },
];

const URDU_SCRIPT_OPTIONS: readonly { key: UrduScriptPreference; label: string; sample: string }[] = [
  { key: 'nastaliq', label: 'Nastaliq (Default)', sample: 'اقرأ' },
  { key: 'naskh', label: 'Naskh', sample: 'اقرأ' },
];

export function ReaderSettingsModal({
  visible,
  onClose,
}: ReaderSettingsModalProps): React.JSX.Element {
  const { theme } = useTheme();
  const paperTheme = usePreferencesStore((s) => s.paperTheme);
  const urduScript = usePreferencesStore((s) => s.urduScript);
  const fontSize = usePreferencesStore((s) => s.fontSize);
  const lineHeightMultiplier = usePreferencesStore((s) => s.lineHeightMultiplier);
  const setPaperTheme = usePreferencesStore((s) => s.setPaperTheme);
  const setUrduScript = usePreferencesStore((s) => s.setUrduScript);
  const setFontSize = usePreferencesStore((s) => s.setFontSize);
  const setLineHeightMultiplier = usePreferencesStore((s) => s.setLineHeightMultiplier);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
              borderRadius: theme.radii.lg,
              padding: theme.spacing.xl,
              gap: theme.spacing.lg,
            },
          ]}
        >
          <View style={styles.headerRow}>
            <AppText variant="title" accessibilityRole="header">
              Reader Typography
            </AppText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close typography settings"
              onPress={onClose}
              style={{ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}
            >
              <X size={20} color={theme.colors.textSecondary} strokeWidth={1.75} />
            </Pressable>
          </View>

          <View style={{ gap: theme.spacing.sm }}>
            <AppText variant="label" tone="secondary">
              Paper Theme
            </AppText>
            <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}>
              {PAPER_OPTIONS.map((opt) => {
                const selected = paperTheme === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => void setPaperTheme(opt.key)}
                    style={{
                      flex: 1,
                      minHeight: 48,
                      borderRadius: theme.radii.md,
                      borderWidth: selected ? 2 : 1,
                      borderColor: selected ? theme.colors.accent : theme.colors.border,
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexDirection: 'row',
                      gap: 8,
                    }}
                  >
                    <View
                      style={{
                        width: 14,
                        height: 14,
                        borderRadius: 7,
                        backgroundColor: opt.swatch,
                        borderWidth: 1,
                        borderColor: theme.colors.borderStrong,
                      }}
                    />
                    <AppText variant="label" tone={selected ? 'accent' : 'secondary'}>
                      {opt.label}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={{ gap: theme.spacing.sm }}>
            <AppText variant="label" tone="secondary">
              Urdu Reading Script
            </AppText>
            <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}>
              {URDU_SCRIPT_OPTIONS.map((opt) => {
                const selected = urduScript === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => void setUrduScript(opt.key)}
                    style={{
                      flex: 1,
                      minHeight: 52,
                      paddingHorizontal: theme.spacing.md,
                      borderRadius: theme.radii.md,
                      borderWidth: selected ? 2 : 1,
                      borderColor: selected ? theme.colors.accent : theme.colors.border,
                      backgroundColor: selected ? theme.colors.accentSubtle : 'transparent',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <AppText
                      variant="label"
                      tone={selected ? 'accent' : 'secondary'}
                      align="center"
                    >
                      {opt.label}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={{ flexDirection: 'row', gap: theme.spacing.lg }}>
            <View style={{ flex: 1, gap: theme.spacing.sm }}>
              <AppText variant="label" tone="secondary">
                Text Size ({fontSize})
              </AppText>
              <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Decrease text size"
                  onPress={() => void setFontSize(fontSize - 1)}
                  style={[
                    styles.stepBtn,
                    { borderColor: theme.colors.borderStrong, borderRadius: theme.radii.md },
                  ]}
                >
                  <Minus size={18} color={theme.colors.textPrimary} strokeWidth={1.75} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Increase text size"
                  onPress={() => void setFontSize(fontSize + 1)}
                  style={[
                    styles.stepBtn,
                    { borderColor: theme.colors.borderStrong, borderRadius: theme.radii.md },
                  ]}
                >
                  <Plus size={18} color={theme.colors.textPrimary} strokeWidth={1.75} />
                </Pressable>
              </View>
            </View>

            <View style={{ flex: 1, gap: theme.spacing.sm }}>
              <AppText variant="label" tone="secondary">
                Line Spacing ({lineHeightMultiplier.toFixed(2)}×)
              </AppText>
              <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Decrease line spacing"
                  onPress={() => void setLineHeightMultiplier(lineHeightMultiplier - 0.1)}
                  style={[
                    styles.stepBtn,
                    { borderColor: theme.colors.borderStrong, borderRadius: theme.radii.md },
                  ]}
                >
                  <Minus size={18} color={theme.colors.textPrimary} strokeWidth={1.75} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Increase line spacing"
                  onPress={() => void setLineHeightMultiplier(lineHeightMultiplier + 0.1)}
                  style={[
                    styles.stepBtn,
                    { borderColor: theme.colors.borderStrong, borderRadius: theme.radii.md },
                  ]}
                >
                  <Plus size={18} color={theme.colors.textPrimary} strokeWidth={1.75} />
                </Pressable>
              </View>
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(18, 22, 20, 0.56)',
    justifyContent: 'flex-end',
    alignItems: 'center',
    padding: 16,
  },
  sheet: {
    width: '100%',
    maxWidth: 520,
    borderWidth: 1,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  stepBtn: {
    flex: 1,
    minHeight: 48,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
