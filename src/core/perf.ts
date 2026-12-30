/**
 * Minimal, privacy-safe performance instrumentation aligned with Spec §6 & §6.3.
 *
 * Strict privacy guarantees:
 * - Collects ONLY opaque metric names, route/format identifiers, numeric timestamps/durations,
 *   and explicit build/measurement mode flags.
 * - NEVER collects personal data, book content, API keys, notes, or audio.
 *
 * IMPORTANT: Measurements captured when `measurementMode !== 'release'`
 * (e.g., Expo Go dev mode or Development Client) MUST NOT be reported as
 * release-build benchmark evidence.
 */

export type PerfMetricType =
  | 'startup_module_init'
  | 'startup_first_render'
  | 'cold_launch'
  | 'warm_launch'
  | 'tap_feedback'
  | 'navigation_start'
  | 'navigation_interactive'
  | 'cached_screen'
  | 'reader_first_page'
  | 'scroll_frame_drop'
  | 'ai_ttft'
  | 'ai_total_latency';

export type MeasurementMode = 'expo_go_dev' | 'dev_client' | 'release';

export interface PerfEvent {
  type: PerfMetricType;
  route?: string;
  timestampMs: number;
  durationMs?: number;
  isDevelopmentBuild: boolean;
  measurementMode: MeasurementMode;
}

export interface PerfSummary {
  metric: PerfMetricType;
  measurementMode: MeasurementMode;
  count: number;
  minMs: number;
  p50Ms: number;
  p75Ms: number;
  p95Ms: number;
  maxMs: number;
}

const MAX_BUFFERED_EVENTS = 200;

function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) {
    return 0;
  }
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  const idx = Math.max(0, Math.min(sorted.length - 1, rank));
  return sorted[idx] ?? 0;
}

export interface PerfTracker {
  markAppInit(): PerfEvent;
  markFirstRender(): PerfEvent;
  markNavigationStart(route: string): PerfEvent;
  markNavigationInteractive(route: string): PerfEvent;
  recordDuration(type: PerfMetricType, durationMs: number, route?: string): PerfEvent;
  summarize(type: PerfMetricType, route?: string): PerfSummary | null;
  getEvents(): readonly PerfEvent[];
  clear(): void;
}

export function createPerfTracker(options?: {
  clock?: () => number;
  isDevelopmentBuild?: boolean;
  measurementMode?: MeasurementMode;
  onEvent?: (event: PerfEvent) => void;
}): PerfTracker {
  const clock = options?.clock ?? nowMs;
  const isDevelopmentBuild =
    options?.isDevelopmentBuild ?? (typeof __DEV__ !== 'undefined' ? __DEV__ : false);
  const measurementMode: MeasurementMode =
    options?.measurementMode ?? (isDevelopmentBuild ? 'expo_go_dev' : 'release');
  const events: PerfEvent[] = [];
  const pendingNavStarts = new Map<string, number>();
  let appInitTimestamp: number | null = null;
  let firstRenderRecorded = false;

  function record(event: PerfEvent): PerfEvent {
    events.push(event);
    if (events.length > MAX_BUFFERED_EVENTS) {
      events.shift();
    }
    options?.onEvent?.(event);
    return event;
  }

  return {
    markAppInit() {
      const timestampMs = clock();
      if (appInitTimestamp === null) {
        appInitTimestamp = timestampMs;
      }
      return record({
        type: 'startup_module_init',
        timestampMs,
        isDevelopmentBuild,
        measurementMode,
      });
    },

    markFirstRender() {
      const timestampMs = clock();
      const durationMs =
        !firstRenderRecorded && appInitTimestamp !== null
          ? Math.max(0, timestampMs - appInitTimestamp)
          : undefined;
      firstRenderRecorded = true;
      return record({
        type: 'startup_first_render',
        timestampMs,
        durationMs,
        isDevelopmentBuild,
        measurementMode,
      });
    },

    markNavigationStart(route: string) {
      const timestampMs = clock();
      pendingNavStarts.set(route, timestampMs);
      return record({
        type: 'navigation_start',
        route,
        timestampMs,
        isDevelopmentBuild,
        measurementMode,
      });
    },

    markNavigationInteractive(route: string) {
      const timestampMs = clock();
      const start = pendingNavStarts.get(route);
      let durationMs: number | undefined;
      if (start !== undefined) {
        durationMs = Math.max(0, timestampMs - start);
        pendingNavStarts.delete(route);
      }
      return record({
        type: 'navigation_interactive',
        route,
        timestampMs,
        durationMs,
        isDevelopmentBuild,
        measurementMode,
      });
    },

    recordDuration(type: PerfMetricType, durationMs: number, route?: string) {
      const safeDuration = Math.max(0, Number.isFinite(durationMs) ? durationMs : 0);
      return record({
        type,
        route,
        timestampMs: clock(),
        durationMs: safeDuration,
        isDevelopmentBuild,
        measurementMode,
      });
    },

    summarize(type: PerfMetricType, route?: string) {
      const samples = events
        .filter(
          (e) =>
            e.type === type &&
            typeof e.durationMs === 'number' &&
            (route === undefined || e.route === route)
        )
        .map((e) => e.durationMs as number)
        .sort((a, b) => a - b);

      if (samples.length === 0) {
        return null;
      }
      return {
        metric: type,
        measurementMode,
        count: samples.length,
        minMs: samples[0] ?? 0,
        p50Ms: percentile(samples, 50),
        p75Ms: percentile(samples, 75),
        p95Ms: percentile(samples, 95),
        maxMs: samples[samples.length - 1] ?? 0,
      };
    },

    getEvents() {
      return [...events];
    },

    clear() {
      events.length = 0;
      pendingNavStarts.clear();
      appInitTimestamp = null;
      firstRenderRecorded = false;
    },
  };
}

export const perf = createPerfTracker();
