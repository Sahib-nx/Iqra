import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Compass,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { Surface } from '@/components/Surface';
import {
  deleteHistoryEntry,
  listHistoryEntries,
  saveHistoryEntry,
} from '@/data/sqlite/historyRepositories';
import { listBooks } from '@/data/sqlite/repositories';
import type { BookWithProgress } from '@/domain/models';
import {
  filterHistoryEntries,
  HISTORY_CONFIDENCE_META,
  HISTORY_PERIODS,
  type HistoryConfidence,
  type HistoryEntryRecord,
  type HistoryEntryType,
  type HistoryPeriodKey,
} from '@/features/history/types';
import { usePreferencesStore } from '@/store/usePreferencesStore';
import { useTheme } from '@/theme/ThemeProvider';

export default function HistoryExplorerScreen(): React.JSX.Element {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme, layout } = useTheme();
  const urduScript = usePreferencesStore((s) => s.urduScript);
  const isTablet = layout.sizeClass === 'expanded';

  const [entries, setEntries] = useState<HistoryEntryRecord[]>([]);
  const [books, setBooks] = useState<BookWithProgress[]>([]);
  const [displayLang, setDisplayLang] = useState<'en' | 'ur'>('en');
  const [period, setPeriod] = useState<HistoryPeriodKey | 'all'>('all');
  const [entryType, setEntryType] = useState<HistoryEntryType | 'all'>('all');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Add personal source-grounded entry modal
  const [addOpen, setAddOpen] = useState(false);
  const [newType, setNewType] = useState<HistoryEntryType>('event');
  const [newPeriod, setNewPeriod] = useState<HistoryPeriodKey>('makkan');
  const [newTitle, setNewTitle] = useState('');
  const [newTitleUr, setNewTitleUr] = useState('');
  const [newDate, setNewDate] = useState('');
  const [newSummary, setNewSummary] = useState('');
  const [newSource, setNewSource] = useState('');
  const [newConflict, setNewConflict] = useState('');
  const [newPeople, setNewPeople] = useState('');
  const [newPlaces, setNewPlaces] = useState('');
  const [newConfidence, setNewConfidence] = useState<HistoryConfidence>('user_notes');
  const [newBookId, setNewBookId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const [loadedEntries, loadedBooks] = await Promise.all([
        listHistoryEntries(),
        listBooks().catch(() => []),
      ]);
      setEntries(loadedEntries);
      setBooks(loadedBooks);
      setSelectedId((prev) => prev ?? loadedEntries[0]?.id ?? null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load history timeline.');
    }
  }, []);

  useEffect(() => {
    let active = true;
    const t = setTimeout(() => {
      if (active) void loadData();
    }, 0);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [loadData]);

  const filtered = useMemo(
    () => filterHistoryEntries(entries, { period, entryType, query }),
    [entries, period, entryType, query]
  );

  const selectedEntry =
    filtered.find((e) => e.id === selectedId) ?? filtered[0] ?? null;

  const isUrdu = displayLang === 'ur';

  const handleCreateEntry = async (): Promise<void> => {
    if (!newTitle.trim() || !newSource.trim()) {
      setError('Enter both a title and a source attribution label.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const created = await saveHistoryEntry({
        entryType: newType,
        periodKey: newPeriod,
        title: newTitle,
        titleUr: newTitleUr || null,
        dateLabel: newDate,
        summary: newSummary,
        confidence: newConfidence,
        sources: [{ label: newSource.trim(), verification: 'user_approved' }],
        conflictingReports: newConflict.trim()
          ? [{ report: newConflict.trim(), source: 'User-noted differing report' }]
          : [],
        relatedPeople: newPeople
          .split(',')
          .map((p) => p.trim())
          .filter(Boolean),
        relatedPlaces: newPlaces
          .split(',')
          .map((p) => p.trim())
          .filter(Boolean),
        linkedBookId: newBookId,
      });
      setNewTitle('');
      setNewTitleUr('');
      setNewDate('');
      setNewSummary('');
      setNewSource('');
      setNewConflict('');
      setNewPeople('');
      setNewPlaces('');
      setNewBookId(null);
      setAddOpen(false);
      await loadData();
      setSelectedId(created.id);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save entry.');
    } finally {
      setSaving(false);
    }
  };

  const renderDetail = (entry: HistoryEntryRecord): React.JSX.Element => {
    const conf = HISTORY_CONFIDENCE_META[entry.confidence];
    const linkedBook = entry.linkedBookId
      ? books.find((b) => b.id === entry.linkedBookId) ?? null
      : null;
    const titleText = isUrdu && entry.titleUr ? entry.titleUr : entry.title;
    const summaryText = isUrdu && entry.summaryUr ? entry.summaryUr : entry.summary;

    return (
      <Surface variant="bordered" padding="xl">
        <View style={{ gap: theme.spacing.md }}>
          <View style={styles.rowBetween}>
            <AppText variant="caption" tone={conf.tone}>
              {conf.label} · {entry.entryType.toUpperCase()}
              {entry.isCurated ? ' · ANCHOR OUTLINE' : ' · PRIVATE NOTE'}
            </AppText>
            {!entry.isCurated ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Delete personal history entry"
                onPress={async () => {
                  await deleteHistoryEntry(entry.id);
                  await loadData();
                }}
                style={styles.iconBtn}
              >
                <Trash2 size={16} color={theme.colors.danger} strokeWidth={1.75} />
              </Pressable>
            ) : null}
          </View>

          <View style={{ gap: 4 }}>
            <AppText
              variant="title"
              fontRole="editorial"
              language={isUrdu && entry.titleUr ? 'ur' : undefined}
              urduScript={isUrdu && entry.titleUr ? urduScript : undefined}
            >
              {titleText}
            </AppText>
            {entry.dateLabel ? (
              <AppText variant="caption" tone="highlight">
                {entry.dateLabel}
              </AppText>
            ) : null}
          </View>

          {summaryText ? (
            <AppText
              variant="body"
              language={isUrdu && entry.summaryUr ? 'ur' : undefined}
              urduScript={isUrdu && entry.summaryUr ? urduScript : undefined}
            >
              {summaryText}
            </AppText>
          ) : null}

          {entry.relatedPeople.length > 0 || entry.relatedPlaces.length > 0 ? (
            <View style={{ gap: 6 }}>
              {entry.relatedPeople.length > 0 ? (
                <AppText variant="caption" tone="secondary">
                  People: {entry.relatedPeople.join(' · ')}
                </AppText>
              ) : null}
              {entry.relatedPlaces.length > 0 ? (
                <AppText variant="caption" tone="secondary">
                  Places: {entry.relatedPlaces.join(' · ')}
                </AppText>
              ) : null}
            </View>
          ) : null}

          {/* Source attribution (mandatory on every historical claim) */}
          <View style={[styles.ruleBlock, { borderStartColor: theme.colors.accent }]}>
            <AppText variant="caption" tone="accent">
              SOURCE ATTRIBUTION
            </AppText>
            {entry.sources.map((s, idx) => (
              <AppText key={idx} variant="caption" tone="secondary">
                • {s.label} ({s.verification.replace('_', ' ')})
              </AppText>
            ))}
          </View>

          {/* Conflicting reports displayed SEPARATELY — never flattened */}
          {entry.conflictingReports.length > 0 ? (
            <View style={[styles.ruleBlock, { borderStartColor: theme.colors.warning }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <AlertTriangle size={14} color={theme.colors.warning} strokeWidth={1.75} />
                <AppText variant="caption" tone="warning">
                  CONFLICTING / DIFFERING REPORTS
                </AppText>
              </View>
              {entry.conflictingReports.map((cr, idx) => (
                <View key={idx} style={{ gap: 2 }}>
                  <AppText variant="bodySmall">{cr.report}</AppText>
                  <AppText variant="caption" tone="muted">
                    Source: {cr.source}
                  </AppText>
                </View>
              ))}
            </View>
          ) : null}

          <View style={styles.wrapRow}>
            {linkedBook ? (
              <AppButton
                label={`Open ${linkedBook.title}`}
                onPress={() => router.push(`/reader/${linkedBook.id}` as never)}
              />
            ) : null}
            <AppButton
              label="Open Knowledge Vault"
              variant="secondary"
              onPress={() => router.push('/knowledge' as never)}
            />
          </View>
        </View>
      </Surface>
    );
  };

  const timelinePane = (
    <View style={{ gap: theme.spacing.md, flex: isTablet ? 1 : undefined }}>
      <View
        style={[
          styles.searchRow,
          {
            borderColor: theme.colors.borderStrong,
            backgroundColor: theme.colors.surfaceElevated,
            borderRadius: theme.radii.md,
          },
        ]}
      >
        <Search size={16} color={theme.colors.textMuted} strokeWidth={1.75} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search timeline, people, places, sources…"
          placeholderTextColor={theme.colors.textMuted}
          style={{ flex: 1, fontSize: 14.5, color: theme.colors.textPrimary, minHeight: 40 }}
        />
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {HISTORY_PERIODS.map((p) => (
          <AppButton
            key={p.key}
            label={isUrdu ? p.labelUr : p.label}
            variant={period === p.key ? 'primary' : 'secondary'}
            onPress={() => setPeriod(p.key)}
          />
        ))}
      </ScrollView>

      <View style={styles.wrapRow}>
        {(['all', 'event', 'person', 'place'] as const).map((t) => (
          <Pressable
            key={t}
            accessibilityRole="button"
            onPress={() => setEntryType(t)}
            style={[
              styles.chip,
              {
                borderColor: entryType === t ? theme.colors.highlight : theme.colors.border,
                backgroundColor:
                  entryType === t ? theme.colors.surfaceElevated : theme.colors.surfaceSubtle,
                borderRadius: theme.radii.sm,
              },
            ]}
          >
            <AppText variant="caption" tone={entryType === t ? 'highlight' : 'secondary'}>
              {t === 'all' ? 'All Types' : `${t.charAt(0).toUpperCase()}${t.slice(1)}s`}
            </AppText>
          </Pressable>
        ))}
      </View>

      {filtered.length === 0 ? (
        <Surface variant="bordered" padding="xl">
          <AppText variant="bodySmall" tone="muted">
            No source-grounded entries match your filter. Add a personal study note with source
            attribution using + above.
          </AppText>
        </Surface>
      ) : (
        filtered.map((entry) => {
          const active = selectedEntry?.id === entry.id;
          const conf = HISTORY_CONFIDENCE_META[entry.confidence];
          return (
            <Pressable
              key={entry.id}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => setSelectedId(entry.id)}
              style={[
                styles.timelineRow,
                {
                  borderStartColor: active ? theme.colors.accent : theme.colors.borderStrong,
                  backgroundColor: active
                    ? theme.colors.accentSubtle
                    : theme.colors.surface,
                  borderColor: theme.colors.border,
                  borderRadius: theme.radii.md,
                },
              ]}
            >
              <View style={{ gap: 2 }}>
                <AppText variant="caption" tone={conf.tone}>
                  {entry.dateLabel || conf.label}
                </AppText>
                <AppText
                  variant="label"
                  language={isUrdu && entry.titleUr ? 'ur' : undefined}
                  urduScript={isUrdu && entry.titleUr ? urduScript : undefined}
                >
                  {isUrdu && entry.titleUr ? entry.titleUr : entry.title}
                </AppText>
                <AppText variant="caption" tone="muted">
                  {entry.entryType.toUpperCase()}
                  {entry.conflictingReports.length > 0 ? ' · Has differing reports' : ''}
                </AppText>
              </View>
            </Pressable>
          );
        })
      )}
    </View>
  );

  const inputStyle = {
    minHeight: 44,
    borderWidth: 1,
    borderColor: theme.colors.borderStrong,
    borderRadius: theme.radii.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14.5,
    color: theme.colors.textPrimary,
    backgroundColor: theme.colors.surfaceElevated,
  };

  return (
    <View style={[styles.root, { backgroundColor: theme.colors.background, paddingTop: insets.top }]}>
      <View
        style={[
          styles.header,
          { backgroundColor: theme.colors.surface, borderBottomColor: theme.colors.border },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          style={styles.iconBtn}
        >
          <ArrowLeft size={20} color={theme.colors.textPrimary} strokeWidth={1.75} />
        </Pressable>
        <Compass size={18} color={theme.colors.highlight} strokeWidth={1.75} />
        <View style={{ flex: 1 }}>
          <AppText variant="label" numberOfLines={1}>
            Seerah & History Explorer
          </AppText>
          <AppText variant="caption" tone="muted" numberOfLines={1}>
            Source-grounded · Differing reports shown separately
          </AppText>
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => setDisplayLang((l) => (l === 'en' ? 'ur' : 'en'))}
          style={[
            styles.chip,
            {
              borderColor: theme.colors.accent,
              backgroundColor: theme.colors.accentSubtle,
              borderRadius: theme.radii.sm,
            },
          ]}
        >
          <AppText variant="caption" tone="accent">
            {displayLang === 'en' ? 'اُردو' : 'EN'}
          </AppText>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add source-attributed entry"
          onPress={() => setAddOpen(true)}
          style={styles.iconBtn}
        >
          <Plus size={20} color={theme.colors.accent} strokeWidth={1.75} />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={{
          padding: theme.spacing.lg,
          gap: theme.spacing.lg,
          paddingBottom: Math.max(insets.bottom, theme.spacing['2xl']),
        }}
      >
        <View style={[styles.ruleBlock, { borderStartColor: theme.colors.highlight }]}>
          <AppText variant="caption" tone="secondary">
            اقرأ includes only high-level chronological anchors with explicit uncertainty notes — no
            fabricated citations or AI-generated dates. Always verify details against your primary
            Seerah books.
          </AppText>
        </View>

        {error ? (
          <View style={[styles.ruleBlock, { borderStartColor: theme.colors.danger }]}>
            <AppText variant="caption" tone="danger">
              {error}
            </AppText>
          </View>
        ) : null}

        {isTablet ? (
          <View style={{ flexDirection: 'row', gap: theme.spacing.xl, alignItems: 'flex-start' }}>
            {timelinePane}
            <View style={{ flex: 1.25 }}>
              {selectedEntry ? (
                renderDetail(selectedEntry)
              ) : (
                <Surface variant="bordered" padding="xl">
                  <AppText variant="bodySmall" tone="muted">
                    Select a timeline event, person, or place to inspect sources and differing
                    reports.
                  </AppText>
                </Surface>
              )}
            </View>
          </View>
        ) : (
          <>
            {timelinePane}
            {selectedEntry ? renderDetail(selectedEntry) : null}
          </>
        )}
      </ScrollView>

      {/* Add personal source-attributed historical note */}
      <Modal visible={addOpen} transparent animationType="slide" onRequestClose={() => setAddOpen(false)}>
        <View style={styles.backdrop}>
          <View style={[styles.sheet, { backgroundColor: theme.colors.surface, borderTopColor: theme.colors.border }]}>
            <View style={[styles.header, { borderBottomColor: theme.colors.border }]}>
              <AppText variant="heading" style={{ flex: 1 }}>
                Add Source-Grounded Entry
              </AppText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close add history entry modal"
                onPress={() => setAddOpen(false)}
                style={styles.iconBtn}
              >
                <X size={20} color={theme.colors.textPrimary} strokeWidth={1.75} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={{ padding: theme.spacing.lg, gap: theme.spacing.sm }}>
              <View style={styles.wrapRow}>
                {(['event', 'person', 'place'] as HistoryEntryType[]).map((t) => (
                  <AppButton
                    key={t}
                    label={t}
                    variant={newType === t ? 'primary' : 'secondary'}
                    onPress={() => setNewType(t)}
                  />
                ))}
              </View>
              <View style={styles.wrapRow}>
                {(['pre_prophethood', 'makkan', 'madinan', 'later_history'] as HistoryPeriodKey[]).map((pk) => (
                  <AppButton
                    key={pk}
                    label={pk.replace('_', ' ')}
                    variant={newPeriod === pk ? 'primary' : 'secondary'}
                    onPress={() => setNewPeriod(pk)}
                  />
                ))}
              </View>
              <View style={styles.wrapRow}>
                {(['user_notes', 'approximate_date', 'disputed_details', 'established_event'] as HistoryConfidence[]).map((c) => (
                  <AppButton
                    key={c}
                    label={c.replace('_', ' ')}
                    variant={newConfidence === c ? 'primary' : 'secondary'}
                    onPress={() => setNewConfidence(c)}
                  />
                ))}
              </View>
              <TextInput
                value={newTitle}
                onChangeText={setNewTitle}
                placeholder="Title (required)"
                placeholderTextColor={theme.colors.textMuted}
                style={inputStyle}
              />
              <TextInput
                value={newTitleUr}
                onChangeText={setNewTitleUr}
                placeholder="Urdu title (optional)"
                placeholderTextColor={theme.colors.textMuted}
                style={inputStyle}
              />
              <TextInput
                value={newDate}
                onChangeText={setNewDate}
                placeholder="Date or range (e.g. 2 AH / ~624 CE)"
                placeholderTextColor={theme.colors.textMuted}
                style={inputStyle}
              />
              <TextInput
                value={newSummary}
                onChangeText={setNewSummary}
                placeholder="Concise summary from your source book"
                placeholderTextColor={theme.colors.textMuted}
                multiline
                style={[inputStyle, { minHeight: 72, textAlignVertical: 'top' }]}
              />
              <TextInput
                value={newSource}
                onChangeText={setNewSource}
                placeholder="Source attribution (required — book, author, chapter/page)"
                placeholderTextColor={theme.colors.textMuted}
                style={inputStyle}
              />
              <TextInput
                value={newConflict}
                onChangeText={setNewConflict}
                placeholder="Conflicting / differing report (optional)"
                placeholderTextColor={theme.colors.textMuted}
                multiline
                style={inputStyle}
              />
              <TextInput
                value={newPeople}
                onChangeText={setNewPeople}
                placeholder="Related people (comma-separated)"
                placeholderTextColor={theme.colors.textMuted}
                style={inputStyle}
              />
              <TextInput
                value={newPlaces}
                onChangeText={setNewPlaces}
                placeholder="Related places (comma-separated)"
                placeholderTextColor={theme.colors.textMuted}
                style={inputStyle}
              />
              {books.length > 0 ? (
                <View style={{ gap: 6 }}>
                  <AppText variant="caption" tone="muted">
                    Link saved library book (optional):
                  </AppText>
                  <View style={styles.wrapRow}>
                    {books.slice(0, 6).map((b) => (
                      <Pressable
                        key={b.id}
                        accessibilityRole="button"
                        accessibilityState={{ selected: newBookId === b.id }}
                        accessibilityLabel={`Link book ${b.title}`}
                        onPress={() => setNewBookId((prev) => (prev === b.id ? null : b.id))}
                        style={[
                          styles.chip,
                          {
                            borderColor: newBookId === b.id ? theme.colors.accent : theme.colors.border,
                            backgroundColor:
                              newBookId === b.id ? theme.colors.accentSubtle : theme.colors.surfaceSubtle,
                            borderRadius: theme.radii.sm,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 4,
                          },
                        ]}
                      >
                        <BookOpen size={12} color={theme.colors.accent} strokeWidth={1.75} />
                        <AppText variant="caption" numberOfLines={1}>
                          {b.title}
                        </AppText>
                      </Pressable>
                    ))}
                  </View>
                </View>
              ) : null}
              <AppButton label="Save Privately" loading={saving} onPress={() => void handleCreateEntry()} />
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    paddingHorizontal: 8,
    minHeight: 54,
    gap: 6,
  },
  iconBtn: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  wrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    paddingHorizontal: 10,
    gap: 8,
  },
  chip: {
    minHeight: 36,
    paddingHorizontal: 10,
    borderWidth: 1,
    justifyContent: 'center',
  },
  timelineRow: {
    borderWidth: 1,
    borderStartWidth: 3,
    padding: 12,
  },
  ruleBlock: {
    borderStartWidth: 3,
    paddingStart: 12,
    gap: 4,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(18, 22, 20, 0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    maxHeight: '86%',
    borderTopWidth: 1,
  },
});
