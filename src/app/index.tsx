import React, { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { IqraWordmark } from '@/components/brand';
import { ScreenContainer } from '@/components/ScreenContainer';
import { SkeletonBlock } from '@/components/SkeletonBlock';
import { Surface } from '@/components/Surface';
import { getMostRecentBook, listNotes } from '@/data/sqlite/repositories';
import { getSupabaseStatus } from '@/data/supabase/client';
import type { BookWithProgress, NoteRecord } from '@/domain/models';
import { formatLabel } from '@/services/bookStorage';
import { usePreferencesStore } from '@/store/usePreferencesStore';
import { useTheme } from '@/theme/ThemeProvider';

export default function HomeScreen(): React.JSX.Element {
  const { theme } = useTheme();
  const router = useRouter();
  const urduScript = usePreferencesStore((s) => s.urduScript);
  const supabaseStatus = getSupabaseStatus();

  const [recentBook, setRecentBook] = useState<BookWithProgress | null>(null);
  const [recentNotes, setRecentNotes] = useState<NoteRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadHome = useCallback(async () => {
    setError(null);
    try {
      const [book, notes] = await Promise.all([getMostRecentBook(), listNotes()]);
      setRecentBook(book);
      setRecentNotes(notes.slice(0, 3));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load local library state.');
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadHome();
    }, [loadHome])
  );

  return (
    <ScreenContainer>
      <View style={{ gap: theme.spacing.xs }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: theme.spacing.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm }}>
            <IqraWordmark variant="compact" size={26} />
            <AppText variant="caption" tone="accent">
              • IQRA · {supabaseStatus.configured ? 'CONNECTED' : 'LOCAL GUEST MODE'}
            </AppText>
          </View>
          <AppText variant="caption" tone="offline">
            Offline ready
          </AppText>
        </View>
        <AppText variant="display" accessibilityRole="header">
          Assalamu alaikum
        </AppText>
        <AppText variant="body" tone="secondary">
          A calm place for focused reading, notes, and reflection.
        </AppText>
      </View>

      {error ? (
        <View
          style={{
            borderStartWidth: 3,
            borderStartColor: theme.colors.danger,
            paddingStart: theme.spacing.md,
            gap: theme.spacing.sm,
          }}
        >
          <AppText variant="bodySmall" tone="danger">
            {error}
          </AppText>
          <AppButton label="Retry" variant="secondary" onPress={() => void loadHome()} />
        </View>
      ) : null}

      {/* Resume Reading Folio (hairline-framed, zero heavy card stacks) */}
      <View
        style={{
          borderTopWidth: 1,
          borderBottomWidth: 1,
          borderColor: theme.colors.border,
          paddingVertical: theme.spacing.xl,
          gap: theme.spacing.md,
        }}
      >
        <AppText variant="caption" tone="highlight">
          CONTINUE READING
        </AppText>

        {loading ? (
          <View style={{ gap: theme.spacing.sm }}>
            <SkeletonBlock height={24} width="60%" />
            <SkeletonBlock height={16} width="40%" />
            <SkeletonBlock height={4} width="100%" />
          </View>
        ) : recentBook ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Resume reading ${recentBook.title}`}
            onPress={() =>
              router.push({ pathname: '/reader/[bookId]', params: { bookId: recentBook.id } })
            }
            style={({ pressed }) => ({
              gap: theme.spacing.sm,
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: theme.spacing.md }}>
              <AppText variant="title" fontRole="editorial" style={{ flex: 1 }}>
                {recentBook.title}
              </AppText>
              <AppText variant="caption" tone="muted">
                {formatLabel(recentBook.format)}
              </AppText>
            </View>
            {recentBook.author ? (
              <AppText variant="bodySmall" tone="secondary">
                {recentBook.author}
              </AppText>
            ) : null}
            <View
              style={{
                height: 3,
                backgroundColor: theme.colors.border,
                borderRadius: 2,
                overflow: 'hidden',
                marginTop: 4,
              }}
            >
              <View
                style={{
                  height: 3,
                  width: `${Math.round(recentBook.progress?.progressPercent ?? 0)}%`,
                  backgroundColor: theme.colors.accent,
                }}
              />
            </View>
            <AppText variant="caption" tone="muted">
              {recentBook.progress
                ? `${recentBook.progress.chapterLabel ?? recentBook.progress.locatorValue} · ${Math.round(recentBook.progress.progressPercent)}%`
                : 'Ready to begin'}
            </AppText>
          </Pressable>
        ) : (
          <View style={{ gap: theme.spacing.md }}>
            <AppText variant="body" tone="secondary">
              Your library is empty. Import a PDF or EPUB from your device, or add a physical book to track your progress locally.
            </AppText>
            <AppButton
              label="Go to Library"
              onPress={() => router.replace('/library')}
              style={{ alignSelf: 'flex-start' }}
            />
          </View>
        )}
      </View>

      {/* Recent Private Notes */}
      {recentNotes.length > 0 ? (
        <View style={{ gap: theme.spacing.md }}>
          <AppText variant="caption" tone="muted">
            RECENT PRIVATE NOTES
          </AppText>
          {recentNotes.map((note) => (
            <View
              key={note.id}
              style={{
                borderStartWidth: 3,
                borderStartColor: theme.colors.borderStrong,
                paddingStart: theme.spacing.md,
                paddingBottom: theme.spacing.sm,
                gap: 2,
              }}
            >
              {note.title ? <AppText variant="label">{note.title}</AppText> : null}
              <AppText variant="bodySmall" tone="secondary" numberOfLines={2}>
                {note.body}
              </AppText>
            </View>
          ))}
        </View>
      ) : null}

      {/* Seerah & History Explorer entry (keeps primary 5-tab bar unchanged) */}
      <Surface variant="bordered" padding="lg">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open Seerah and History Explorer"
          onPress={() => router.push('/history' as never)}
          style={{ gap: 4 }}
        >
          <AppText variant="caption" tone="highlight">
            SEERAH & HISTORY EXPLORER
          </AppText>
          <AppText variant="heading">Timeline, People & Places</AppText>
          <AppText variant="bodySmall" tone="secondary">
            Source-grounded chronological outline with explicit uncertainty notes and differing
            reports shown separately.
          </AppText>
        </Pressable>
      </Surface>

      {/* Typography Verification Strip (reflects live Urdu Nastaliq/Naskh setting) */}
      <Surface variant="subtle" padding="lg">
        <View style={{ gap: theme.spacing.xs }}>
          <AppText variant="caption" tone="muted">
            BILINGUAL TYPOGRAPHY ({urduScript === 'nastaliq' ? 'Nastaliq default' : 'Naskh'})
          </AppText>
          <AppText variant="readerBody" language="ur" urduScript={urduScript}>
            اقرأ — پڑھنے اور سیکھنے کا پرامن ساتھی
          </AppText>
          <AppText variant="bodySmall" language="ar" fontRole="scripture" tone="secondary">
            بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ
          </AppText>
        </View>
      </Surface>
    </ScreenContainer>
  );
}
