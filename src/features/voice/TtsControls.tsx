import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Pause, Play, RotateCcw, Square, Volume2 } from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import type { AiTargetLanguage } from '@/features/ai/types';
import { useTheme } from '@/theme/ThemeProvider';
import {
  checkAvailableTtsVoices,
  createTtsQueueController,
  type TtsQueueController,
} from './ttsService';
import type { TtsPlaybackStatus, VoiceAvailabilitySummary } from './types';

export interface TtsControlsProps {
  text: string;
  language: AiTargetLanguage;
}

export function TtsControls({ text, language }: TtsControlsProps): React.JSX.Element {
  const { theme } = useTheme();
  const [status, setStatus] = useState<TtsPlaybackStatus>('idle');
  const [chunkInfo, setChunkInfo] = useState({ index: 0, total: 0 });
  const [voices, setVoices] = useState<VoiceAvailabilitySummary | null>(null);
  const controllerRef = useRef<TtsQueueController | null>(null);

  useEffect(() => {
    let active = true;
    const controller = createTtsQueueController(undefined, (snap) => {
      if (!active) return;
      setStatus(snap.status);
      setChunkInfo({ index: snap.chunkIndex, total: snap.totalChunks });
    });
    controllerRef.current = controller;

    checkAvailableTtsVoices()
      .then((summary) => {
        if (active) setVoices(summary);
      })
      .catch(() => {
        // Leave null if engine query fails
      });

    return () => {
      active = false;
      controller.stop();
    };
  }, []);

  // Stop speaking if text changes
  useEffect(() => {
    controllerRef.current?.stop();
  }, [text]);

  const missingUrduVoice = language === 'ur' && voices !== null && !voices.hasUrduVoice;

  const handlePlay = (): void => {
    const langCode = language === 'ur' ? 'ur-PK' : 'en-US';
    const voiceId = language === 'ur' ? voices?.urduVoiceId ?? undefined : voices?.englishVoiceId ?? undefined;
    controllerRef.current?.start(text, { language: langCode, voice: voiceId, rate: 0.96 });
  };

  return (
    <View style={{ gap: theme.spacing.xs }}>
      <View style={styles.row}>
        <Volume2 size={15} color={theme.colors.accent} strokeWidth={1.75} />
        <AppText variant="caption" tone="secondary">
          Listen
          {status === 'playing' && chunkInfo.total > 1
            ? ` · ${chunkInfo.index + 1}/${chunkInfo.total}`
            : status === 'paused'
              ? ' · Paused'
              : ''}
        </AppText>
      </View>

      <View style={styles.controls}>
        {status === 'idle' || status === 'stopped' || status === 'completed' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Read explanation aloud"
            onPress={handlePlay}
            style={[
              styles.btn,
              {
                backgroundColor: theme.colors.accentSubtle,
                borderRadius: theme.radii.sm,
              },
            ]}
          >
            <Play size={15} color={theme.colors.accent} strokeWidth={1.75} />
            <AppText variant="caption" tone="accent">
              {status === 'completed' ? 'Play again' : 'Play'}
            </AppText>
          </Pressable>
        ) : status === 'playing' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Pause reading aloud"
            onPress={() => controllerRef.current?.pause()}
            style={[
              styles.btn,
              {
                backgroundColor: theme.colors.surfaceSubtle,
                borderRadius: theme.radii.sm,
              },
            ]}
          >
            <Pause size={15} color={theme.colors.textPrimary} strokeWidth={1.75} />
            <AppText variant="caption">Pause</AppText>
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Resume reading aloud"
            onPress={() => controllerRef.current?.resume()}
            style={[
              styles.btn,
              {
                backgroundColor: theme.colors.accentSubtle,
                borderRadius: theme.radii.sm,
              },
            ]}
          >
            <Play size={15} color={theme.colors.accent} strokeWidth={1.75} />
            <AppText variant="caption" tone="accent">
              Resume
            </AppText>
          </Pressable>
        )}

        {status === 'playing' || status === 'paused' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Stop reading aloud"
            onPress={() => controllerRef.current?.stop()}
            style={[
              styles.btn,
              {
                backgroundColor: theme.colors.surfaceSubtle,
                borderRadius: theme.radii.sm,
              },
            ]}
          >
            <Square size={14} color={theme.colors.textPrimary} strokeWidth={1.75} />
            <AppText variant="caption">Stop</AppText>
          </Pressable>
        ) : null}

        {chunkInfo.total > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Replay from beginning"
            onPress={() => controllerRef.current?.replay()}
            style={[
              styles.btn,
              {
                backgroundColor: theme.colors.surfaceSubtle,
                borderRadius: theme.radii.sm,
              },
            ]}
          >
            <RotateCcw size={14} color={theme.colors.textPrimary} strokeWidth={1.75} />
            <AppText variant="caption">Replay</AppText>
          </Pressable>
        ) : null}
      </View>

      {missingUrduVoice ? (
        <AppText variant="caption" tone="warning">
          No local Urdu TTS voice was detected on this device. Android speech playback may be
          unavailable or fall back poorly — install Urdu speech data in Android Text-to-Speech
          settings if needed.
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  controls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 12,
  },
});
