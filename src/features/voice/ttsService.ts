import * as Speech from 'expo-speech';

import type { TtsPlaybackStatus, VoiceAvailabilitySummary } from './types';

export interface SpeechCallbacks {
  onDone?: () => void;
  onStopped?: () => void;
  onError?: () => void;
}

export interface SpeechEngineAdapter {
  speak: (
    text: string,
    options: { language?: string; voice?: string; rate?: number } & SpeechCallbacks
  ) => void;
  stop: () => Promise<void> | void;
}

const defaultSpeechEngine: SpeechEngineAdapter = {
  speak(text, options) {
    Speech.speak(text, {
      language: options.language,
      voice: options.voice,
      rate: options.rate ?? 0.96,
      onDone: options.onDone,
      onStopped: options.onStopped,
      onError: options.onError,
    });
  },
  stop() {
    return Speech.stop();
  },
};

/**
 * Splits prose into sentence-sized chunks so Pause/Resume works reliably on
 * Android (where `expo-speech` `pause()` and `resume()` are unsupported).
 */
export function splitIntoSpeechChunks(text: string, maxChunkChars = 220): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return [];
  }

  // Split on English, Arabic, and Urdu sentence terminators
  const rawSentences = normalized.split(/(?<=[.!?۔؟؛])\s+/);
  const chunks: string[] = [];

  for (const sentence of rawSentences) {
    const s = sentence.trim();
    if (!s) continue;
    if (s.length <= maxChunkChars) {
      chunks.push(s);
      continue;
    }
    // Further split very long sentences on clauses/spaces
    const words = s.split(' ');
    let current = '';
    for (const word of words) {
      const next = current ? `${current} ${word}` : word;
      if (next.length > maxChunkChars && current) {
        chunks.push(current);
        current = word;
      } else {
        current = next;
      }
    }
    if (current) {
      chunks.push(current);
    }
  }

  return chunks;
}

export interface TtsQueueSnapshot {
  status: TtsPlaybackStatus;
  chunkIndex: number;
  totalChunks: number;
}

export interface TtsQueueController {
  start: (text: string, opts?: { language?: string; voice?: string; rate?: number }) => void;
  pause: () => void;
  resume: () => void;
  stop: () => void;
  replay: () => void;
  getSnapshot: () => TtsQueueSnapshot;
}

/**
 * Cross-platform sentence-chunked TTS queue controller.
 * Provides real Pause, Resume, Stop, and Replay on Android without invoking
 * iOS-only `Speech.pause()` / `Speech.resume()`.
 */
export function createTtsQueueController(
  engine: SpeechEngineAdapter = defaultSpeechEngine,
  onStateChange?: (snapshot: TtsQueueSnapshot) => void
): TtsQueueController {
  let chunks: string[] = [];
  let chunkIndex = 0;
  let status: TtsPlaybackStatus = 'idle';
  let activeOpts: { language?: string; voice?: string; rate?: number } = {};
  let generation = 0;

  const emit = (): void => {
    onStateChange?.({
      status,
      chunkIndex,
      totalChunks: chunks.length,
    });
  };

  const speakCurrent = (): void => {
    const myGen = generation;
    const text = chunks[chunkIndex];
    if (!text) {
      status = 'completed';
      chunkIndex = 0;
      emit();
      return;
    }

    status = 'playing';
    emit();

    engine.speak(text, {
      ...activeOpts,
      onDone: () => {
        if (generation !== myGen || status !== 'playing') {
          return;
        }
        if (chunkIndex + 1 < chunks.length) {
          chunkIndex += 1;
          speakCurrent();
        } else {
          status = 'completed';
          chunkIndex = 0;
          emit();
        }
      },
      onStopped: () => {
        // Controlled via pause()/stop() generation bumps
      },
      onError: () => {
        if (generation !== myGen) return;
        status = 'stopped';
        emit();
      },
    });
  };

  return {
    start(text, opts = {}) {
      generation += 1;
      void engine.stop();
      chunks = splitIntoSpeechChunks(text);
      chunkIndex = 0;
      activeOpts = opts;
      if (chunks.length === 0) {
        status = 'idle';
        emit();
        return;
      }
      speakCurrent();
    },

    pause() {
      if (status !== 'playing') return;
      generation += 1;
      status = 'paused';
      void engine.stop();
      emit();
    },

    resume() {
      if (status !== 'paused' || chunks.length === 0) return;
      generation += 1;
      speakCurrent();
    },

    stop() {
      generation += 1;
      void engine.stop();
      chunkIndex = 0;
      status = 'stopped';
      emit();
    },

    replay() {
      if (chunks.length === 0) return;
      generation += 1;
      void engine.stop();
      chunkIndex = 0;
      speakCurrent();
    },

    getSnapshot() {
      return {
        status,
        chunkIndex,
        totalChunks: chunks.length,
      };
    },
  };
}

/**
 * Queries device TTS engine for available Urdu, English, and Arabic voices.
 * Reports honestly if Urdu TTS is unavailable on the target phone.
 */
export async function checkAvailableTtsVoices(): Promise<VoiceAvailabilitySummary> {
  try {
    const voices = await Speech.getAvailableVoicesAsync();
    const findByPrefix = (prefixes: string[]) =>
      voices.find((v) =>
        prefixes.some((p) => v.language.toLowerCase().startsWith(p))
      ) ?? null;

    const urdu = findByPrefix(['ur-pk', 'ur-in', 'ur']);
    const english = findByPrefix(['en-us', 'en-gb', 'en']);
    const arabic = findByPrefix(['ar-sa', 'ar']);

    return {
      totalVoices: voices.length,
      hasUrduVoice: Boolean(urdu),
      hasEnglishVoice: Boolean(english),
      hasArabicVoice: Boolean(arabic),
      urduVoiceId: urdu?.identifier ?? null,
      englishVoiceId: english?.identifier ?? null,
      arabicVoiceId: arabic?.identifier ?? null,
    };
  } catch {
    return {
      totalVoices: 0,
      hasUrduVoice: false,
      hasEnglishVoice: false,
      hasArabicVoice: false,
      urduVoiceId: null,
      englishVoiceId: null,
      arabicVoiceId: null,
    };
  }
}
