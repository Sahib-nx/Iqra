import React, { useEffect, useState } from 'react';
import { View } from 'react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { Surface } from '@/components/Surface';
import { useTheme } from '@/theme/ThemeProvider';
import { checkAvailableTtsVoices } from './ttsService';
import type { VoiceAvailabilitySummary } from './types';

export function VoiceSettingsSection(): React.JSX.Element {
  const { theme } = useTheme();
  const [voices, setVoices] = useState<VoiceAvailabilitySummary | null>(null);
  const [checking, setChecking] = useState(false);

  const inspectVoices = async (): Promise<void> => {
    setChecking(true);
    try {
      const summary = await checkAvailableTtsVoices();
      setVoices(summary);
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    let active = true;
    checkAvailableTtsVoices()
      .then((summary) => {
        if (active) setVoices(summary);
      })
      .catch(() => {
        // Leave null if engine query fails
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <Surface variant="bordered" padding="xl">
      <View style={{ gap: theme.spacing.md }}>
        <View style={{ gap: 2 }}>
          <AppText variant="heading" accessibilityRole="header">
            Voice &amp; Speech
          </AppText>
          <AppText variant="bodySmall" tone="secondary">
            Push-to-talk transcription uses your Gemini BYOK key (NVIDIA ASR does not list Urdu
            support). Translation is always explicit, never automatic.
          </AppText>
        </View>

        <View style={{ gap: theme.spacing.xs }}>
          <AppText variant="label">Device Text-to-Speech Voices</AppText>
          {voices ? (
            <>
              <AppText variant="bodySmall" tone={voices.hasEnglishVoice ? 'accent' : 'warning'}>
                English voice: {voices.hasEnglishVoice ? 'Available' : 'Not detected'}
              </AppText>
              <AppText variant="bodySmall" tone={voices.hasUrduVoice ? 'accent' : 'warning'}>
                Urdu voice: {voices.hasUrduVoice ? 'Available' : 'Not installed on this device'}
              </AppText>
              <AppText variant="bodySmall" tone={voices.hasArabicVoice ? 'accent' : 'muted'}>
                Arabic voice: {voices.hasArabicVoice ? 'Available' : 'Not detected'}
              </AppText>
              {!voices.hasUrduVoice ? (
                <AppText variant="caption" tone="warning">
                  To listen to Urdu explanations offline, install Urdu voice data under Android
                  Settings → Accessibility → Text-to-speech output.
                </AppText>
              ) : null}
            </>
          ) : (
            <AppText variant="caption" tone="muted">
              Checking available device voices…
            </AppText>
          )}
        </View>

        <AppButton
          label="Recheck Device Voices"
          variant="secondary"
          loading={checking}
          onPress={() => void inspectVoices()}
        />

        <View
          style={{
            borderStartWidth: 3,
            borderStartColor: theme.colors.highlight,
            paddingStart: theme.spacing.md,
            gap: 4,
          }}
        >
          <AppText variant="caption" tone="highlight">
            MICROPHONE &amp; AUDIO PRIVACY
          </AppText>
          <AppText variant="caption" tone="secondary">
            Temporary recordings are capped at 90s / 10 MB, sent only when you stop recording to
            transcribe, and deleted immediately after completion or cancellation. Raw audio is never
            saved in SQLite, uploaded to Supabase, or written to logs.
          </AppText>
        </View>
      </View>
    </Surface>
  );
}
