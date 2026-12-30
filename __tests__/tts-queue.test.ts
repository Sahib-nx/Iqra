import {
  createTtsQueueController,
  splitIntoSpeechChunks,
  type SpeechCallbacks,
  type SpeechEngineAdapter,
} from '@/features/voice/ttsService';

function createFakeSpeechEngine(): SpeechEngineAdapter & {
  spoken: string[];
  stops: number;
  finishCurrent: () => void;
} {
  let currentCallbacks: SpeechCallbacks | null = null;
  const engine = {
    spoken: [] as string[],
    stops: 0,
    speak(
      text: string,
      options: { language?: string; voice?: string; rate?: number } & SpeechCallbacks
    ) {
      engine.spoken.push(text);
      currentCallbacks = options;
    },
    stop() {
      engine.stops += 1;
      currentCallbacks?.onStopped?.();
      currentCallbacks = null;
    },
    finishCurrent() {
      const cb = currentCallbacks;
      currentCallbacks = null;
      cb?.onDone?.();
    },
  };
  return engine;
}

describe('Phase 3 Android-compatible sentence-chunked TTS queue', () => {
  it('splits English and Urdu sentences cleanly for chunked pause/resume', () => {
    const en = splitIntoSpeechChunks('First sentence. Second sentence! Third question?');
    expect(en).toEqual(['First sentence.', 'Second sentence!', 'Third question?']);

    const ur = splitIntoSpeechChunks('صبر ایک عظیم صفت ہے۔ شکر دل کو سکون دیتا ہے؟');
    expect(ur).toHaveLength(2);
    expect(ur[0]).toContain('صبر');
    expect(ur[1]).toContain('شکر');
  });

  it('supports play, pause, resume from paused sentence, stop, and replay without iOS-only APIs', () => {
    const engine = createFakeSpeechEngine();
    const states: string[] = [];
    const controller = createTtsQueueController(engine, (snap) => {
      states.push(`${snap.status}:${snap.chunkIndex}/${snap.totalChunks}`);
    });

    controller.start('One. Two. Three.', { language: 'en-US' });
    expect(engine.spoken).toEqual(['One.']);
    expect(controller.getSnapshot().status).toBe('playing');

    // Finish chunk 0 -> advances automatically to chunk 1
    engine.finishCurrent();
    expect(engine.spoken).toEqual(['One.', 'Two.']);
    expect(controller.getSnapshot().chunkIndex).toBe(1);

    // Pause stops engine and preserves chunkIndex = 1
    controller.pause();
    expect(controller.getSnapshot().status).toBe('paused');
    expect(controller.getSnapshot().chunkIndex).toBe(1);

    // Resume restarts cleanly at chunk 1 ("Two.")
    controller.resume();
    expect(engine.spoken).toEqual(['One.', 'Two.', 'Two.']);
    expect(controller.getSnapshot().status).toBe('playing');

    // Advance to final chunk and finish -> completed
    engine.finishCurrent();
    expect(engine.spoken[engine.spoken.length - 1]).toBe('Three.');
    engine.finishCurrent();
    expect(controller.getSnapshot().status).toBe('completed');

    // Replay restarts from chunk 0 ("One.")
    controller.replay();
    expect(engine.spoken[engine.spoken.length - 1]).toBe('One.');
    expect(controller.getSnapshot().status).toBe('playing');

    // Stop resets cursor cleanly
    controller.stop();
    expect(controller.getSnapshot().status).toBe('stopped');
    expect(controller.getSnapshot().chunkIndex).toBe(0);
    expect(states.length).toBeGreaterThan(5);
  });
});
