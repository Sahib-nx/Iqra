import React, { useCallback, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { FlashList } from '@shopify/flash-list';
import { LayoutGrid, List, Plus, Search, Trash2 } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AddBookModal } from '@/components/AddBookModal';
import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { IqraWordmark } from '@/components/brand';
import { SkeletonBlock } from '@/components/SkeletonBlock';
import { deleteBook, listBooks } from '@/data/sqlite/repositories';
import { SHELF_CATEGORIES, type BookWithProgress, type ShelfCategory } from '@/domain/models';
import { deleteLocalBookFile, formatFileSize, formatLabel } from '@/services/bookStorage';
import { usePreferencesStore } from '@/store/usePreferencesStore';
import { useTheme } from '@/theme/ThemeProvider';

export default function LibraryScreen(): React.JSX.Element {
  const { theme, layout } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const libraryView = usePreferencesStore((s) => s.libraryView);
  const setLibraryView = usePreferencesStore((s) => s.setLibraryView);

  const [books, setBooks] = useState<BookWithProgress[]>([]);
  const [selectedShelf, setSelectedShelf] = useState<ShelfCategory | 'all' | 'physical'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);

  const loadBooks = useCallback(async () => {
    setError(null);
    try {
      const items = await listBooks({ shelf: selectedShelf, search: searchQuery });
      setBooks(items);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to read local library.');
    } finally {
      setLoading(false);
    }
  }, [selectedShelf, searchQuery]);

  useFocusEffect(
    useCallback(() => {
      void loadBooks();
    }, [loadBooks])
  );

  const handleDelete = (book: BookWithProgress): void => {
    Alert.alert(
      'Remove book?',
      `Remove "${book.title}" from your local library?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              await deleteBook(book.id);
              deleteLocalBookFile(book.localUri);
              await loadBooks();
            })();
          },
        },
      ]
    );
  };

  const numColumns = libraryView === 'grid' ? (layout.isTablet ? 3 : 2) : 1;
  const horizontalPad = layout.isTablet ? theme.spacing['3xl'] : theme.spacing.lg;

  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: theme.colors.background,
          paddingTop: insets.top + theme.spacing.lg,
        },
      ]}
    >
      <View
        style={{
          maxWidth: layout.contentMaxWidth,
          width: '100%',
          alignSelf: 'center',
          paddingHorizontal: horizontalPad,
          gap: theme.spacing.md,
        }}
      >
        {/* Header */}
        <View style={styles.headerRow}>
          <View style={{ flex: 1, gap: 2 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {layout.navigationMode === 'bottom-tabs' ? (
                <IqraWordmark variant="compact" size={24} />
              ) : null}
              <AppText variant="title" accessibilityRole="header">
                Library
              </AppText>
            </View>
            <AppText variant="caption" tone="offline">
              Stored locally · Offline ready
            </AppText>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={libraryView === 'grid' ? 'Switch to list view' : 'Switch to grid view'}
            onPress={() => void setLibraryView(libraryView === 'grid' ? 'list' : 'grid')}
            style={[styles.iconBtn, { borderColor: theme.colors.border, borderRadius: theme.radii.md }]}
          >
            {libraryView === 'grid' ? (
              <List size={18} color={theme.colors.textPrimary} strokeWidth={1.75} />
            ) : (
              <LayoutGrid size={18} color={theme.colors.textPrimary} strokeWidth={1.75} />
            )}
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add book"
            onPress={() => setAddModalOpen(true)}
            style={{
              minHeight: 48,
              paddingHorizontal: theme.spacing.md,
              borderRadius: theme.radii.md,
              backgroundColor: theme.colors.accent,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <Plus size={18} color={theme.colors.onAccent} strokeWidth={2} />
            <AppText variant="label" tone="onAccent">
              Add Book
            </AppText>
          </Pressable>
        </View>

        {/* Search Input */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            minHeight: 46,
            borderWidth: 1,
            borderColor: theme.colors.border,
            borderRadius: theme.radii.md,
            backgroundColor: theme.colors.surface,
            paddingHorizontal: theme.spacing.md,
            gap: theme.spacing.sm,
          }}
        >
          <Search size={17} color={theme.colors.textMuted} strokeWidth={1.75} />
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search title or author…"
            placeholderTextColor={theme.colors.textMuted}
            style={{
              flex: 1,
              color: theme.colors.textPrimary,
              fontSize: 14,
              paddingVertical: 8,
            }}
            accessibilityLabel="Search library"
          />
        </View>

        {/* Underline Shelf Tabs */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: theme.spacing.lg, paddingBottom: 2 }}
        >
          {SHELF_CATEGORIES.map((shelf) => {
            const selected = selectedShelf === shelf.key;
            return (
              <Pressable
                key={shelf.key}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                onPress={() => setSelectedShelf(shelf.key)}
                style={{
                  minHeight: 44,
                  justifyContent: 'center',
                  borderBottomWidth: selected ? 2 : 0,
                  borderBottomColor: theme.colors.accent,
                }}
              >
                <AppText variant="label" tone={selected ? 'accent' : 'muted'}>
                  {shelf.label}
                </AppText>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <View
        style={{
          flex: 1,
          maxWidth: layout.contentMaxWidth,
          width: '100%',
          alignSelf: 'center',
          paddingHorizontal: horizontalPad,
          paddingTop: theme.spacing.md,
          borderTopWidth: 1,
          borderTopColor: theme.colors.border,
        }}
      >
        {loading ? (
          <View style={{ gap: theme.spacing.md, paddingTop: theme.spacing.md }}>
            <SkeletonBlock height={64} />
            <SkeletonBlock height={64} />
            <SkeletonBlock height={64} />
          </View>
        ) : error ? (
          <View style={{ gap: theme.spacing.md, paddingTop: theme.spacing.lg }}>
            <AppText variant="bodySmall" tone="danger">
              {error}
            </AppText>
            <AppButton label="Retry" variant="secondary" onPress={() => void loadBooks()} />
          </View>
        ) : books.length === 0 ? (
          <View style={{ gap: theme.spacing.md, paddingTop: theme.spacing['3xl'], alignItems: 'center' }}>
            <AppText variant="heading" align="center">
              No books on this shelf yet
            </AppText>
            <AppText variant="bodySmall" tone="secondary" align="center">
              Import a PDF or EPUB from your device, or add a physical book to track reading progress offline.
            </AppText>
            <AppButton label="Add Book" onPress={() => setAddModalOpen(true)} />
          </View>
        ) : (
          <FlashList
            key={`${libraryView}-${numColumns}`}
            data={books}
            numColumns={numColumns}
            keyExtractor={(item) => item.id}
            contentContainerStyle={{ paddingBottom: theme.spacing['3xl'] }}
            renderItem={({ item }) => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open ${item.title}`}
                onPress={() =>
                  router.push({ pathname: '/reader/[bookId]', params: { bookId: item.id } })
                }
                style={({ pressed }) => [
                  libraryView === 'grid'
                    ? {
                        flex: 1,
                        margin: 6,
                        padding: theme.spacing.md,
                        borderWidth: 1,
                        borderColor: theme.colors.border,
                        borderRadius: theme.radii.md,
                        backgroundColor: theme.colors.surface,
                        gap: 6,
                      }
                    : {
                        paddingVertical: theme.spacing.md,
                        borderBottomWidth: 1,
                        borderBottomColor: theme.colors.border,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: theme.spacing.md,
                      },
                  { opacity: pressed ? 0.78 : 1 },
                ]}
              >
                <View style={{ flex: 1, gap: 4 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <AppText variant="caption" tone="accent">
                      {formatLabel(item.format)}
                    </AppText>
                    <AppText variant="caption" tone="muted">
                      {item.shelf.toUpperCase()}
                      {item.sizeBytes ? ` · ${formatFileSize(item.sizeBytes)}` : ''}
                    </AppText>
                  </View>
                  <AppText variant="heading" fontRole="editorial" numberOfLines={2}>
                    {item.title}
                  </AppText>
                  {item.author ? (
                    <AppText variant="bodySmall" tone="secondary" numberOfLines={1}>
                      {item.author}
                    </AppText>
                  ) : null}
                  {item.progress ? (
                    <AppText variant="caption" tone="highlight">
                      {item.progress.chapterLabel ?? item.progress.locatorValue} ·{' '}
                      {Math.round(item.progress.progressPercent)}%
                    </AppText>
                  ) : (
                    <AppText variant="caption" tone="muted">
                      Local · Not started
                    </AppText>
                  )}
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${item.title}`}
                  onPress={() => handleDelete(item)}
                  style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
                >
                  <Trash2 size={17} color={theme.colors.textMuted} strokeWidth={1.75} />
                </Pressable>
              </Pressable>
            )}
          />
        )}
      </View>

      <AddBookModal
        visible={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        onBookCreated={(created) => {
          setAddModalOpen(false);
          void loadBooks();
          router.push({ pathname: '/reader/[bookId]', params: { bookId: created.id } });
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconBtn: {
    minWidth: 48,
    minHeight: 48,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
