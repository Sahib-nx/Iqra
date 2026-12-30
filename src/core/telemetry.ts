import { redactString, redactValue } from './logger';

/**
 * Privacy-safe crash reporting & strictly opt-in analytics (Spec §5.1, §6.3, §11).
 *
 * Guarantees:
 * - Off by default (`optInEnabled === false`). Nothing leaves the device unless
 *   the user explicitly opts in AND a valid HTTPS sink URL is configured.
 * - EVERY event name & metadata object passes through `redactValue()` and strips
 *   content/PII keys (`book`, `content`, `body`, `note`, `transcript`, `audio`,
 *   `image`, `ocr`, `selected_text`, `prompt`, `response`, `email`, `user_id`,
 *   `device_id`, `password`, `api_key`, `token`).
 */

export interface TelemetryEvent {
  type: 'crash' | 'analytics';
  name: string;
  timestampIso: string;
  meta?: Record<string, unknown>;
}

export type TelemetrySink = (
  events: readonly TelemetryEvent[]
) => Promise<{ ok: true } | { ok: false; error: string }>;

const MAX_EVENTS = 100;

let optInEnabled = false;
let activeSink: TelemetrySink | null = null;
let lastDeliveryStatus: 'idle' | 'delivered' | 'failed' | 'unconfigured' | 'opted_out' = 'opted_out';
const buffer: TelemetryEvent[] = [];
const pendingQueue: TelemetryEvent[] = [];

const BLOCKED_CONTENT_KEYS =
  /(book|content|body|note|transcript|audio|image|ocr|selected_?text|prompt|response|email|user[-_]?id|device[-_]?id|phone|name|password|api[-_]?key|token)/i;

function sanitizeMeta(meta?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!meta) return undefined;
  const filtered: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (BLOCKED_CONTENT_KEYS.test(key)) {
      filtered[key] = '[EXCLUDED]';
      continue;
    }
    filtered[key] = redactValue(value);
  }
  return filtered;
}

export function createHttpsCrashSink(endpointUrl: string): TelemetrySink {
  return async (events) => {
    try {
      const parsed = new URL(endpointUrl.trim());
      if (parsed.protocol !== 'https:') {
        return { ok: false, error: 'Crash sink endpoint must use HTTPS.' };
      }
    } catch {
      return { ok: false, error: 'Crash sink endpoint URL is invalid.' };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      const res = await fetch(endpointUrl.trim(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          schema: 'iqra_crash_batch_v1',
          events: events.map((e) => ({
            type: e.type,
            name: e.name,
            timestampIso: e.timestampIso,
            meta: sanitizeMeta(e.meta),
          })),
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        return { ok: false, error: `Crash sink returned HTTP ${res.status}.` };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Crash sink unreachable (offline or timed out).' };
    } finally {
      clearTimeout(timer);
    }
  };
}

export function setCrashReportSink(sink: TelemetrySink | null): void {
  activeSink = sink;
  if (!sink && optInEnabled) {
    lastDeliveryStatus = 'unconfigured';
  }
}

export function setAnalyticsOptIn(enabled: boolean): void {
  optInEnabled = Boolean(enabled);
  if (!optInEnabled) {
    pendingQueue.length = 0;
    lastDeliveryStatus = 'opted_out';
  } else {
    lastDeliveryStatus = activeSink ? 'idle' : 'unconfigured';
  }
}

export function isAnalyticsOptIn(): boolean {
  return optInEnabled;
}

export function getTelemetryStatus(): {
  optInEnabled: boolean;
  sinkConfigured: boolean;
  bufferedCount: number;
  pendingDeliveryCount: number;
  lastDeliveryStatus: typeof lastDeliveryStatus;
} {
  return {
    optInEnabled,
    sinkConfigured: Boolean(activeSink),
    bufferedCount: buffer.length,
    pendingDeliveryCount: pendingQueue.length,
    lastDeliveryStatus,
  };
}

export function recordAnalyticsEvent(
  eventName: string,
  meta?: Record<string, unknown>
): boolean {
  if (!optInEnabled) {
    return false;
  }
  const entry: TelemetryEvent = {
    type: 'analytics',
    name: redactString(eventName).slice(0, 64),
    timestampIso: new Date().toISOString(),
    meta: sanitizeMeta(meta),
  };
  buffer.push(entry);
  pendingQueue.push(entry);
  if (buffer.length > MAX_EVENTS) buffer.shift();
  if (pendingQueue.length > MAX_EVENTS) pendingQueue.shift();
  return true;
}

export function recordCrashReport(
  errorName: string,
  errorMessage: string,
  componentArea?: string
): TelemetryEvent {
  const entry: TelemetryEvent = {
    type: 'crash',
    name: redactString(errorName || 'Error').slice(0, 80),
    timestampIso: new Date().toISOString(),
    meta: sanitizeMeta({
      area: componentArea ?? 'app',
      message: redactString(errorMessage || 'Unexpected error').slice(0, 200),
    }),
  };
  buffer.push(entry);
  if (buffer.length > MAX_EVENTS) buffer.shift();

  // Only queue for off-device delivery when the user has explicitly opted in
  if (optInEnabled) {
    pendingQueue.push(entry);
    if (pendingQueue.length > MAX_EVENTS) pendingQueue.shift();
  }
  return entry;
}

/**
 * Delivers queued redacted crash/analytics reports when opted in AND a sink is configured.
 * Preserves queued events on failure so delivery retries cleanly later.
 */
export async function flushTelemetryReports(): Promise<{
  deliveredCount: number;
  remainingCount: number;
  status: typeof lastDeliveryStatus;
}> {
  if (!optInEnabled) {
    lastDeliveryStatus = 'opted_out';
    return { deliveredCount: 0, remainingCount: 0, status: 'opted_out' };
  }
  if (!activeSink) {
    lastDeliveryStatus = 'unconfigured';
    return {
      deliveredCount: 0,
      remainingCount: pendingQueue.length,
      status: 'unconfigured',
    };
  }
  if (pendingQueue.length === 0) {
    return { deliveredCount: 0, remainingCount: 0, status: lastDeliveryStatus };
  }

  const batch = [...pendingQueue];
  const res = await activeSink(batch);
  if (res.ok) {
    pendingQueue.splice(0, batch.length);
    lastDeliveryStatus = 'delivered';
    return {
      deliveredCount: batch.length,
      remainingCount: pendingQueue.length,
      status: 'delivered',
    };
  }

  lastDeliveryStatus = 'failed';
  return {
    deliveredCount: 0,
    remainingCount: pendingQueue.length,
    status: 'failed',
  };
}

export function getTelemetryBuffer(): readonly TelemetryEvent[] {
  return [...buffer];
}

export function clearTelemetryBuffer(): void {
  buffer.length = 0;
  pendingQueue.length = 0;
  lastDeliveryStatus = optInEnabled ? (activeSink ? 'idle' : 'unconfigured') : 'opted_out';
}
