import { create } from 'zustand';

import {
  DEFAULT_READER_PREFERENCES,
  type ReaderPaperTheme,
  type ReaderPreferences,
  type UrduScriptPreference,
} from '@/domain/models';
import {
  loadReaderPreferences,
  saveReaderPreferences,
} from '@/data/sqlite/repositories';

interface PreferencesState extends ReaderPreferences {
  hydrated: boolean;
  hydrate: () => Promise<void>;
  setUrduScript: (script: UrduScriptPreference) => Promise<void>;
  setPaperTheme: (theme: ReaderPaperTheme) => Promise<void>;
  setFontSize: (size: number) => Promise<void>;
  setLineHeightMultiplier: (multiplier: number) => Promise<void>;
  setLibraryView: (view: 'list' | 'grid') => Promise<void>;
}

async function persist(state: ReaderPreferences): Promise<void> {
  try {
    await saveReaderPreferences(state);
  } catch {
    // Non-fatal: UI stays responsive with in-memory preference
  }
}

export const usePreferencesStore = create<PreferencesState>((set, get) => ({
  ...DEFAULT_READER_PREFERENCES,
  hydrated: false,

  hydrate: async () => {
    if (get().hydrated) {
      return;
    }
    try {
      const prefs = await loadReaderPreferences();
      set({ ...prefs, hydrated: true });
    } catch {
      set({ hydrated: true });
    }
  },

  setUrduScript: async (urduScript) => {
    set({ urduScript });
    const s = get();
    await persist({
      urduScript,
      paperTheme: s.paperTheme,
      fontSize: s.fontSize,
      lineHeightMultiplier: s.lineHeightMultiplier,
      libraryView: s.libraryView,
    });
  },

  setPaperTheme: async (paperTheme) => {
    set({ paperTheme });
    const s = get();
    await persist({
      urduScript: s.urduScript,
      paperTheme,
      fontSize: s.fontSize,
      lineHeightMultiplier: s.lineHeightMultiplier,
      libraryView: s.libraryView,
    });
  },

  setFontSize: async (rawSize) => {
    const fontSize = Math.max(13, Math.min(28, Math.round(rawSize)));
    set({ fontSize });
    const s = get();
    await persist({
      urduScript: s.urduScript,
      paperTheme: s.paperTheme,
      fontSize,
      lineHeightMultiplier: s.lineHeightMultiplier,
      libraryView: s.libraryView,
    });
  },

  setLineHeightMultiplier: async (rawMultiplier) => {
    const lineHeightMultiplier = Math.max(
      1.3,
      Math.min(2.4, Math.round(rawMultiplier * 20) / 20)
    );
    set({ lineHeightMultiplier });
    const s = get();
    await persist({
      urduScript: s.urduScript,
      paperTheme: s.paperTheme,
      fontSize: s.fontSize,
      lineHeightMultiplier,
      libraryView: s.libraryView,
    });
  },

  setLibraryView: async (libraryView) => {
    set({ libraryView });
    const s = get();
    await persist({
      urduScript: s.urduScript,
      paperTheme: s.paperTheme,
      fontSize: s.fontSize,
      lineHeightMultiplier: s.lineHeightMultiplier,
      libraryView,
    });
  },
}));
