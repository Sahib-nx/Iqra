import { File } from 'expo-file-system';

export const MAX_RECORDING_DURATION_MS = 90_000; // 90 seconds push-to-talk cap
export const MIN_RECORDING_DURATION_MS = 500;
export const MAX_AUDIO_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB inline audio safety cap

export interface AudioValidationResult {
  valid: boolean;
  mimeType: string;
  error: string | null;
}

export function inferAudioMimeType(uri: string): string {
  const lower = uri.split('?')[0]?.toLowerCase() ?? '';
  if (lower.endsWith('.m4a') || lower.endsWith('.mp4')) return 'audio/mp4';
  if (lower.endsWith('.aac')) return 'audio/aac';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.ogg') || lower.endsWith('.opus')) return 'audio/ogg';
  if (lower.endsWith('.webm')) return 'audio/webm';
  // Default format produced by expo-audio RecordingPresets.HIGH_QUALITY
  return 'audio/mp4';
}

export function validateAudioRecording(params: {
  durationMs: number;
  sizeBytes: number;
  uri: string;
}): AudioValidationResult {
  const mimeType = inferAudioMimeType(params.uri);

  if (!params.uri.trim()) {
    return { valid: false, mimeType, error: 'No audio recording was captured. Please try again.' };
  }
  if (params.durationMs < MIN_RECORDING_DURATION_MS) {
    return { valid: false, mimeType, error: 'Recording was too short. Hold and speak a little longer.' };
  }
  if (params.durationMs > MAX_RECORDING_DURATION_MS + 2_000) {
    return {
      valid: false,
      mimeType,
      error: 'Recording exceeded the 90-second limit. Try a shorter question.',
    };
  }
  if (params.sizeBytes <= 0) {
    return { valid: false, mimeType, error: 'Recorded audio file was empty. Please check your microphone.' };
  }
  if (params.sizeBytes > MAX_AUDIO_SIZE_BYTES) {
    return {
      valid: false,
      mimeType,
      error: 'Recording file exceeded the 10 MB upload limit. Try a shorter question.',
    };
  }

  return { valid: true, mimeType, error: null };
}

export function formatElapsedTime(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Deletes a temporary local voice recording safely after transcription or cancel.
 * NEVER logs file contents, base64 audio, or transcripts.
 */
export async function deleteTempAudioSafely(uri: string | null | undefined): Promise<void> {
  if (!uri) return;
  try {
    const file = new File(uri);
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Ignore cleanup errors for already-removed cache files
  }
}

export async function readAudioAsBase64(uri: string): Promise<{ base64: string; sizeBytes: number }> {
  const file = new File(uri);
  const info = file.info();
  const sizeBytes = info.exists && typeof info.size === 'number' ? info.size : 0;
  const base64 = await file.base64();
  const estimatedBytes =
    sizeBytes > 0 ? sizeBytes : Math.floor((base64.length * 3) / 4);
  return { base64, sizeBytes: estimatedBytes };
}
