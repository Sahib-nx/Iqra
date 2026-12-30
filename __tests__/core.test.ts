import { createPerfTracker } from '@/core/perf';
import { redactString, redactValue } from '@/core/logger';
import { resolveRouteKey } from '@/navigation/routes';

describe('perf tracker', () => {
  it('measures startup and navigation durations without collecting sensitive data', () => {
    let now = 100;
    const tracker = createPerfTracker({
      clock: () => now,
      isDevelopmentBuild: true,
    });

    const initEvent = tracker.markAppInit();
    expect(initEvent.type).toBe('startup_module_init');
    expect(initEvent.isDevelopmentBuild).toBe(true);
    expect(initEvent.measurementMode).toBe('expo_go_dev');

    now = 240;
    const renderEvent = tracker.markFirstRender();
    expect(renderEvent.durationMs).toBe(140);

    now = 300;
    tracker.markNavigationStart('library');

    now = 385;
    const navDone = tracker.markNavigationInteractive('library');
    expect(navDone.durationMs).toBe(85);
    expect(navDone.route).toBe('library');
    expect(tracker.getEvents()).toHaveLength(4);

    // Ensure no personal or content fields exist on events
    for (const event of tracker.getEvents()) {
      expect(Object.keys(event).sort()).toEqual(
        event.route
          ? event.durationMs !== undefined
            ? ['durationMs', 'isDevelopmentBuild', 'measurementMode', 'route', 'timestampMs', 'type']
            : ['isDevelopmentBuild', 'measurementMode', 'route', 'timestampMs', 'type']
          : event.durationMs !== undefined
            ? ['durationMs', 'isDevelopmentBuild', 'measurementMode', 'timestampMs', 'type']
            : ['isDevelopmentBuild', 'measurementMode', 'timestampMs', 'type']
      );
    }

    // Verify repeatable p50/p75/p95 summary computation
    tracker.recordDuration('reader_first_page', 1200, 'pdf');
    tracker.recordDuration('reader_first_page', 1500, 'pdf');
    tracker.recordDuration('reader_first_page', 1800, 'pdf');
    tracker.recordDuration('reader_first_page', 2100, 'pdf');
    const summary = tracker.summarize('reader_first_page', 'pdf');
    expect(summary).toEqual({
      metric: 'reader_first_page',
      measurementMode: 'expo_go_dev',
      count: 4,
      minMs: 1200,
      p50Ms: 1500,
      p75Ms: 1800,
      p95Ms: 2100,
      maxMs: 2100,
    });
  });
});

describe('logger redaction', () => {
  it('redacts sensitive object keys and token-like values', () => {
    const fakeGemini = 'AIzaSyTestFakeKeyValue1234567890';
    const fakeNvidia = 'nvapi-FakeTestKeyValue1234567890';
    expect(redactString(`key=${fakeGemini}`)).toBe('key=[REDACTED]');
    expect(redactString(`key=${fakeNvidia}`)).toBe('key=[REDACTED]');
    expect(
      redactValue({
        apiKey: 'secret-value',
        nested: { authorization: 'Bearer abc', safe: 'ok' },
      })
    ).toEqual({
      apiKey: '[REDACTED]',
      nested: { authorization: '[REDACTED]', safe: 'ok' },
    });
  });
});

describe('navigation route resolution', () => {
  it('maps pathnames to primary tab keys', () => {
    expect(resolveRouteKey('/')).toBe('home');
    expect(resolveRouteKey('/library')).toBe('library');
    expect(resolveRouteKey('/rooms')).toBe('rooms');
    expect(resolveRouteKey('/knowledge')).toBe('knowledge');
    expect(resolveRouteKey('/settings')).toBe('settings');
  });
});
