import {
  getRecordingPermissionsAsync,
  requestRecordingPermissionsAsync,
} from 'expo-audio';
import { Linking } from 'react-native';

export type MicPermissionState =
  | 'granted'
  | 'undetermined'
  | 'denied'
  | 'permanently_denied';

export interface MicPermissionOutcome {
  state: MicPermissionState;
  canAskAgain: boolean;
  message: string | null;
}

/**
 * Maps an Expo Audio permission response into explicit UI states without
 * ever re-prompting a user who has permanently denied microphone access.
 */
export function classifyMicPermissionResponse(res: {
  granted?: boolean;
  status?: string;
  canAskAgain?: boolean;
}): MicPermissionOutcome {
  if (res.granted || res.status === 'granted') {
    return { state: 'granted', canAskAgain: true, message: null };
  }
  const canAskAgain = res.canAskAgain !== false;
  if (res.status === 'undetermined' && canAskAgain) {
    return {
      state: 'undetermined',
      canAskAgain: true,
      message: 'Microphone permission is needed to record foreground voice notes.',
    };
  }
  if (!canAskAgain) {
    return {
      state: 'permanently_denied',
      canAskAgain: false,
      message:
        'Microphone access is turned off for اقرأ. Open App Info → Permissions → Microphone to enable it.',
    };
  }
  return {
    state: 'denied',
    canAskAgain: true,
    message:
      'Microphone permission was denied. Tap Allow Microphone or open Android App Info to enable it.',
  };
}

export async function checkMicPermissionStatus(): Promise<MicPermissionOutcome> {
  const res = await getRecordingPermissionsAsync();
  return classifyMicPermissionResponse(res);
}

/**
 * Checks existing status first so users who permanently denied microphone access
 * are NOT repeatedly hit with system prompts.
 */
export async function ensureForegroundMicPermission(): Promise<MicPermissionOutcome> {
  const current = await getRecordingPermissionsAsync();
  const classified = classifyMicPermissionResponse(current);
  if (classified.state === 'granted' || classified.state === 'permanently_denied') {
    return classified;
  }
  const requested = await requestRecordingPermissionsAsync();
  return classifyMicPermissionResponse(requested);
}

export async function openAppPermissionSettings(): Promise<boolean> {
  try {
    await Linking.openSettings();
    return true;
  } catch {
    return false;
  }
}

/**
 * Distinguishes real recording failures (e.g., global Android microphone privacy toggle,
 * hardware busy, codec failure) from missing runtime app permission.
 */
export function describeRecordingFailure(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const trimmed = raw.trim();
  if (/privacy|muted|disabled|in use|busy|occupied/i.test(trimmed)) {
    return `Microphone recording failed: ${trimmed}. Check Android's system-wide Microphone toggle in Quick Settings or close other recording apps.`;
  }
  if (trimmed) {
    return `Microphone recording failed (${trimmed}). If permission is already enabled, check Android's system-wide Microphone privacy toggle in Quick Settings.`;
  }
  return "Could not start recording. If permission is already enabled, check Android's system-wide Microphone privacy toggle in Quick Settings.";
}
