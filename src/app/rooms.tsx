import React, { useCallback, useEffect, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Plus, RefreshCw, UserPlus, Users, X } from 'lucide-react-native';

import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { ScreenContainer } from '@/components/ScreenContainer';
import { Surface } from '@/components/Surface';
import { listBooks } from '@/data/sqlite/repositories';
import {
  linkLocalBookToRoom,
  listCachedRooms,
  listPendingRoomOutboxOps,
} from '@/data/sqlite/roomRepositories';
import { getSupabaseStatus, subscribeToAuthState } from '@/data/supabase/client';
import { describeSyncState, type SyncState } from '@/data/sync/outbox';
import type { BookWithProgress } from '@/domain/models';
import { buildSharedBookMetadata } from '@/features/rooms/bookMatching';
import {
  createReadingRoom,
  fetchActiveRooms,
  getCurrentAuthUser,
  joinRoomByCode,
  replayPendingRoomOutbox,
  signInWithEmail,
  signOutAccount,
  signUpWithEmail,
} from '@/features/rooms/roomsService';
import type { ReadingRoom } from '@/features/rooms/types';
import { useTheme } from '@/theme/ThemeProvider';

export default function RoomsScreen(): React.JSX.Element {
  const { theme, layout } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ code?: string }>();
  const deepLinkCode = typeof params.code === 'string' ? params.code.trim() : '';
  const supabaseStatus = getSupabaseStatus();

  const [user, setUser] = useState<{ id: string; email: string } | null>(null);
  const [rooms, setRooms] = useState<ReadingRoom[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [syncState, setSyncState] = useState<SyncState>('local_only');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Auth modal state
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  // Create room modal (REQUIRES selecting one local library book; stores metadata + fingerprint ONLY)
  const [createOpen, setCreateOpen] = useState(false);
  const [libraryBooks, setLibraryBooks] = useState<BookWithProgress[]>([]);
  const [selectedBookId, setSelectedBookId] = useState<string | null>(null);
  const [roomName, setRoomName] = useState('');
  const [roomDesc, setRoomDesc] = useState('');
  const [chapterLabel, setChapterLabel] = useState('');
  const [pageValue, setPageValue] = useState('1');
  const [creating, setCreating] = useState(false);

  // Join room modal
  const [joinOpen, setJoinOpen] = useState(Boolean(deepLinkCode));
  const [inviteInput, setInviteInput] = useState(deepLinkCode);
  const [displayName, setDisplayName] = useState('');
  const [joining, setJoining] = useState(false);

  const loadRooms = useCallback(async () => {
    setError(null);
    try {
      const pending = await listPendingRoomOutboxOps();
      setPendingCount(pending.length);

      if (!supabaseStatus.configured) {
        const cached = await listCachedRooms();
        setRooms(cached);
        setSyncState('local_only');
        return;
      }

      const authUser = await getCurrentAuthUser();
      setUser(authUser);
      if (!authUser) {
        const cached = await listCachedRooms();
        setRooms(cached);
        setSyncState('local_only');
        return;
      }

      setSyncState('syncing');
      await replayPendingRoomOutbox();
      const [fresh, remaining] = await Promise.all([
        fetchActiveRooms(),
        listPendingRoomOutboxOps(),
      ]);
      setRooms(fresh);
      setPendingCount(remaining.length);
      setSyncState(remaining.length > 0 ? 'failed' : 'synced');
    } catch (err: unknown) {
      const cached = await listCachedRooms().catch(() => []);
      setRooms(cached);
      setSyncState('offline');
      setError(err instanceof Error ? err.message : 'Offline — showing cached rooms.');
    }
  }, [supabaseStatus.configured]);

  useEffect(() => {
    let active = true;
    const t = setTimeout(() => {
      if (active) void loadRooms();
    }, 0);

    // Keep Rooms UI synchronized with session restoration, background token refresh,
    // explicit sign-out (e.g. from Settings), and genuine session revocation.
    const unsubscribe = subscribeToAuthState((event, session) => {
      if (!active) return;
      if (session?.user) {
        setUser({ id: session.user.id, email: session.user.email ?? 'Member' });
        if (event === 'SIGNED_IN') {
          void loadRooms();
        }
      } else if (event === 'SIGNED_OUT') {
        setUser(null);
        void listCachedRooms()
          .then((cached) => {
            if (active) {
              setRooms(cached);
              setSyncState('local_only');
            }
          })
          .catch(() => {});
      }
    });

    return () => {
      active = false;
      clearTimeout(t);
      unsubscribe();
    };
  }, [loadRooms]);

  const handleAuthSubmit = async (): Promise<void> => {
    if (!email.trim() || password.length < 6) {
      setError('Enter a valid email and password (at least 6 characters).');
      return;
    }
    setAuthBusy(true);
    setError(null);
    try {
      if (authMode === 'signin') {
        await signInWithEmail(email, password);
        setNotice('Signed in.');
      } else {
        const msg = await signUpWithEmail(email, password);
        setNotice(msg);
      }
      setPassword('');
      setAuthModalOpen(false);
      await loadRooms();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleOpenCreateModal = async (): Promise<void> => {
    setError(null);
    const books = await listBooks().catch(() => []);
    setLibraryBooks(books);
    setSelectedBookId((prev) =>
      prev && books.some((b) => b.id === prev) ? prev : books[0]?.id ?? null
    );
    setCreateOpen(true);
  };

  const handleCreateRoom = async (): Promise<void> => {
    if (!roomName.trim()) {
      setError('Give the reading room a name.');
      return;
    }
    const chosenBook = libraryBooks.find((b) => b.id === selectedBookId);
    if (!chosenBook) {
      setError('Select one book from your library to create a room.');
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const sharedMeta = buildSharedBookMetadata(chosenBook);
      const created = await createReadingRoom({
        name: roomName,
        description: roomDesc,
        bookTitle: sharedMeta.bookTitle,
        bookAuthor: sharedMeta.bookAuthor,
        bookEdition: sharedMeta.bookEdition,
        bookFormat: sharedMeta.bookFormat,
        bookLanguage: sharedMeta.bookLanguage,
        bookTotalPages: sharedMeta.bookTotalPages,
        bookFingerprint: sharedMeta.bookFingerprint,
        sharedChapterLabel: chapterLabel || null,
        sharedLocatorValue: pageValue || '1',
      });
      await linkLocalBookToRoom(
        created.id,
        chosenBook.id,
        sharedMeta.bookFingerprint ? 'fingerprint' : 'manual'
      );
      setCreateOpen(false);
      setRoomName('');
      setRoomDesc('');
      setChapterLabel('');
      setPageValue('1');
      await loadRooms();
      router.push(`/rooms/${created.id}` as never);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not create room.');
    } finally {
      setCreating(false);
    }
  };

  const handleJoinRoom = async (): Promise<void> => {
    if (!inviteInput.trim()) {
      setError('Enter an invite code or iqra:// invite link.');
      return;
    }
    setJoining(true);
    setError(null);
    try {
      const roomId = await joinRoomByCode(inviteInput, displayName);
      setJoinOpen(false);
      setInviteInput('');
      await loadRooms();
      router.push(`/rooms/${roomId}` as never);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not join room.');
    } finally {
      setJoining(false);
    }
  };

  const isTabletGrid = layout.sizeClass === 'expanded';

  return (
    <ScreenContainer>
      <View style={{ gap: theme.spacing.xs }}>
        <AppText variant="title" accessibilityRole="header">
          Rooms
        </AppText>
        <AppText variant="body" tone="secondary">
          Private reading circles with shared locations and explicit sharing only.
        </AppText>
      </View>

      <Surface variant="subtle" padding="lg">
        <View style={{ gap: theme.spacing.sm }}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1, gap: 2 }}>
              <AppText variant="label">
                {user ? `Signed in: ${user.email}` : 'Local guest mode (offline reading unaffected)'}
              </AppText>
              <AppText variant="caption" tone="muted">
                {describeSyncState(syncState)}
                {pendingCount > 0 ? ` · ${pendingCount} queued` : ''}
              </AppText>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Sync reading rooms"
              onPress={() => void loadRooms()}
              style={styles.iconBtn}
            >
              <RefreshCw size={18} color={theme.colors.accent} strokeWidth={1.75} />
            </Pressable>
          </View>

          <View style={styles.wrapRow}>
            {!supabaseStatus.configured ? (
              <AppText variant="caption" tone="warning">
                Supabase is not configured in this build. Private local reading continues normally.
              </AppText>
            ) : user ? (
              <AppButton
                label="Sign Out"
                variant="ghost"
                onPress={async () => {
                  await signOutAccount();
                  setUser(null);
                  setNotice('Signed out. Local books and notes remain intact.');
                  await loadRooms();
                }}
              />
            ) : (
              <AppButton
                label="Sign In / Create Account"
                variant="secondary"
                onPress={() => {
                  setError(null);
                  setAuthModalOpen(true);
                }}
              />
            )}
          </View>
        </View>
      </Surface>

      {notice ? (
        <View style={[styles.ruleBlock, { borderStartColor: theme.colors.accent }]}>
          <AppText variant="caption" tone="accent">
            {notice}
          </AppText>
        </View>
      ) : null}

      {error ? (
        <View style={[styles.ruleBlock, { borderStartColor: theme.colors.danger }]}>
          <AppText variant="caption" tone="danger">
            {error}
          </AppText>
        </View>
      ) : null}

      <View style={styles.wrapRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Create private reading room"
          disabled={!user}
          onPress={() => void handleOpenCreateModal()}
          style={[
            styles.primaryAction,
            {
              backgroundColor: theme.colors.accent,
              borderRadius: theme.radii.md,
              opacity: user ? 1 : 0.5,
            },
          ]}
        >
          <Plus size={16} color={theme.colors.onAccent} strokeWidth={1.75} />
          <AppText variant="label" tone="onAccent">
            Create Room
          </AppText>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Join room using invite code"
          disabled={!user}
          onPress={() => {
            setError(null);
            setJoinOpen(true);
          }}
          style={[
            styles.primaryAction,
            {
              backgroundColor: theme.colors.surfaceSubtle,
              borderWidth: 1,
              borderColor: theme.colors.borderStrong,
              borderRadius: theme.radii.md,
              opacity: user ? 1 : 0.5,
            },
          ]}
        >
          <UserPlus size={16} color={theme.colors.textPrimary} strokeWidth={1.75} />
          <AppText variant="label">Join with Code</AppText>
        </Pressable>
      </View>

      {rooms.length === 0 ? (
        <Surface variant="bordered" padding="xl">
          <View style={{ gap: theme.spacing.xs }}>
            <AppText variant="heading">No reading rooms yet</AppText>
            <AppText variant="bodySmall" tone="secondary">
              {user
                ? 'Create a private room or join one with a hashed invite code. Private books, voice transcripts, and personal notes are never uploaded automatically.'
                : 'Sign in with a Supabase account to create or join collaborative reading rooms. Reading offline always works without signing in.'}
            </AppText>
          </View>
        </Surface>
      ) : (
        <View
          style={{
            flexDirection: isTabletGrid ? 'row' : 'column',
            flexWrap: isTabletGrid ? 'wrap' : 'nowrap',
            gap: theme.spacing.md,
          }}
        >
          {rooms.map((room) => (
            <Pressable
              key={room.id}
              accessibilityRole="button"
              accessibilityLabel={`Open room ${room.name}`}
              onPress={() => router.push(`/rooms/${room.id}` as never)}
              style={{
                width: isTabletGrid ? '48%' : '100%',
              }}
            >
              <Surface variant="bordered" padding="xl">
                <View style={{ gap: theme.spacing.xs }}>
                  <View style={styles.rowBetween}>
                    <Users size={18} color={theme.colors.accent} strokeWidth={1.75} />
                    <AppText variant="caption" tone="muted">
                      v{room.locationVersion}
                    </AppText>
                  </View>
                  <AppText variant="heading">{room.name}</AppText>
                  {room.bookTitle ? (
                    <AppText variant="bodySmall" tone="secondary">
                      {room.bookTitle}
                      {room.sharedChapterLabel ? ` · ${room.sharedChapterLabel}` : ''}
                    </AppText>
                  ) : null}
                  <AppText variant="caption" tone="muted">
                    Shared position: {room.sharedLocatorType === 'pdf_page' || room.sharedLocatorType === 'physical_page' ? `Page ${room.sharedLocatorValue}` : room.sharedLocatorValue}
                  </AppText>
                </View>
              </Surface>
            </Pressable>
          ))}
        </View>
      )}

      {/* Privacy Guarantee Notice */}
      <View style={[styles.ruleBlock, { borderStartColor: theme.colors.highlight }]}>
        <AppText variant="caption" tone="highlight">
          ROOM PRIVACY &amp; SECURITY
        </AppText>
        <AppText variant="caption" tone="secondary">
          Rooms share bibliographic metadata and reading location only. Private PDF/EPUB files,
          voice transcripts, and private notes remain owner-only unless you explicitly share a
          selected item. Invite codes are SHA-256 hashed at rest, expiring, and revocable.
        </AppText>
      </View>

      {/* Sign-in / Sign-up modal */}
      <Modal
        visible={authModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setAuthModalOpen(false)}
      >
        <View style={styles.backdrop}>
          <View
            style={[
              styles.sheet,
              { backgroundColor: theme.colors.surface, borderTopColor: theme.colors.border },
            ]}
          >
            <View style={[styles.modalHeader, { borderBottomColor: theme.colors.border }]}>
              <AppText variant="heading" style={{ flex: 1 }}>
                {authMode === 'signin' ? 'Sign In to Rooms' : 'Create Room Account'}
              </AppText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close sign in modal"
                onPress={() => setAuthModalOpen(false)}
                style={styles.iconBtn}
              >
                <X size={20} color={theme.colors.textPrimary} strokeWidth={1.75} />
              </Pressable>
            </View>
            <View style={{ padding: theme.spacing.lg, gap: theme.spacing.md }}>
              <TextInput
                value={email}
                onChangeText={setEmail}
                placeholder="Email address"
                placeholderTextColor={theme.colors.textMuted}
                autoCapitalize="none"
                keyboardType="email-address"
                style={[styles.input, { borderColor: theme.colors.borderStrong, color: theme.colors.textPrimary, backgroundColor: theme.colors.surfaceElevated, borderRadius: theme.radii.md }]}
              />
              <TextInput
                value={password}
                onChangeText={setPassword}
                placeholder="Password (min 6 characters)"
                placeholderTextColor={theme.colors.textMuted}
                secureTextEntry
                style={[styles.input, { borderColor: theme.colors.borderStrong, color: theme.colors.textPrimary, backgroundColor: theme.colors.surfaceElevated, borderRadius: theme.radii.md }]}
              />
              <AppButton
                label={authMode === 'signin' ? 'Sign In' : 'Create Account'}
                loading={authBusy}
                onPress={() => void handleAuthSubmit()}
              />
              <AppButton
                label={
                  authMode === 'signin'
                    ? 'Need an account? Sign up'
                    : 'Already have an account? Sign in'
                }
                variant="ghost"
                onPress={() => setAuthMode(authMode === 'signin' ? 'signup' : 'signin')}
              />
            </View>
          </View>
        </View>
      </Modal>

      {/* Create Room modal */}
      <Modal
        visible={createOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setCreateOpen(false)}
      >
        <View style={styles.backdrop}>
          <View
            style={[
              styles.sheet,
              { backgroundColor: theme.colors.surface, borderTopColor: theme.colors.border },
            ]}
          >
            <View style={[styles.modalHeader, { borderBottomColor: theme.colors.border }]}>
              <AppText variant="heading" style={{ flex: 1 }}>
                Create Reading Room
              </AppText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close create room modal"
                onPress={() => setCreateOpen(false)}
                style={styles.iconBtn}
              >
                <X size={20} color={theme.colors.textPrimary} strokeWidth={1.75} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={{ padding: theme.spacing.lg, gap: theme.spacing.md }}>
              <TextInput
                value={roomName}
                onChangeText={setRoomName}
                placeholder="Room name (e.g., Seerah Study Circle)"
                placeholderTextColor={theme.colors.textMuted}
                style={[styles.input, { borderColor: theme.colors.borderStrong, color: theme.colors.textPrimary, backgroundColor: theme.colors.surfaceElevated, borderRadius: theme.radii.md }]}
              />
              <TextInput
                value={roomDesc}
                onChangeText={setRoomDesc}
                placeholder="Description (optional)"
                placeholderTextColor={theme.colors.textMuted}
                style={[styles.input, { borderColor: theme.colors.borderStrong, color: theme.colors.textPrimary, backgroundColor: theme.colors.surfaceElevated, borderRadius: theme.radii.md }]}
              />

              <View style={{ gap: 6 }}>
                <AppText variant="label">Required Shared Book (from your library)</AppText>
                <AppText variant="caption" tone="muted">
                  Only bibliographic metadata and file fingerprint are shared. Your PDF/EPUB stays
                  private on your device.
                </AppText>
                {libraryBooks.length === 0 ? (
                  <Surface variant="subtle" padding="md">
                    <View style={{ gap: 8 }}>
                      <AppText variant="bodySmall" tone="warning">
                        No books in your local library yet. Add a PDF, EPUB, or physical book first.
                      </AppText>
                      <AppButton
                        label="Go to Library"
                        variant="secondary"
                        onPress={() => {
                          setCreateOpen(false);
                          router.push('/library' as never);
                        }}
                      />
                    </View>
                  </Surface>
                ) : (
                  libraryBooks.map((b) => {
                    const selected = b.id === selectedBookId;
                    return (
                      <Pressable
                        key={b.id}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: selected }}
                        onPress={() => setSelectedBookId(b.id)}
                        style={{
                          padding: 12,
                          borderWidth: 1,
                          borderRadius: theme.radii.md,
                          borderColor: selected ? theme.colors.accent : theme.colors.border,
                          backgroundColor: selected
                            ? theme.colors.accentSubtle
                            : theme.colors.surfaceSubtle,
                          gap: 2,
                        }}
                      >
                        <AppText variant="label" tone={selected ? 'accent' : 'primary'}>
                          {b.title}
                        </AppText>
                        <AppText variant="caption" tone="muted">
                          {b.format.toUpperCase()}
                          {b.author ? ` · ${b.author}` : ''}
                          {b.edition ? ` · ${b.edition}` : ''}
                        </AppText>
                      </Pressable>
                    );
                  })
                )}
              </View>

              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TextInput
                  value={chapterLabel}
                  onChangeText={setChapterLabel}
                  placeholder="Starting chapter (optional)"
                  placeholderTextColor={theme.colors.textMuted}
                  style={[styles.input, { flex: 1, borderColor: theme.colors.borderStrong, color: theme.colors.textPrimary, backgroundColor: theme.colors.surfaceElevated, borderRadius: theme.radii.md }]}
                />
                <TextInput
                  value={pageValue}
                  onChangeText={setPageValue}
                  placeholder="Page"
                  placeholderTextColor={theme.colors.textMuted}
                  style={[styles.input, { width: 96, borderColor: theme.colors.borderStrong, color: theme.colors.textPrimary, backgroundColor: theme.colors.surfaceElevated, borderRadius: theme.radii.md }]}
                />
              </View>
              <AppButton
                label="Create Private Room"
                loading={creating}
                disabled={!selectedBookId}
                onPress={() => void handleCreateRoom()}
              />
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Join Room modal */}
      <Modal
        visible={joinOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setJoinOpen(false)}
      >
        <View style={styles.backdrop}>
          <View
            style={[
              styles.sheet,
              { backgroundColor: theme.colors.surface, borderTopColor: theme.colors.border },
            ]}
          >
            <View style={[styles.modalHeader, { borderBottomColor: theme.colors.border }]}>
              <AppText variant="heading" style={{ flex: 1 }}>
                Join with Invite Code
              </AppText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close join room modal"
                onPress={() => setJoinOpen(false)}
                style={styles.iconBtn}
              >
                <X size={20} color={theme.colors.textPrimary} strokeWidth={1.75} />
              </Pressable>
            </View>
            <View style={{ padding: theme.spacing.lg, gap: theme.spacing.md }}>
              <TextInput
                value={inviteInput}
                onChangeText={setInviteInput}
                placeholder="XXXX-XXXX-XXXX-XXXX or iqra:// link"
                placeholderTextColor={theme.colors.textMuted}
                autoCapitalize="characters"
                style={[styles.input, { borderColor: theme.colors.borderStrong, color: theme.colors.textPrimary, backgroundColor: theme.colors.surfaceElevated, borderRadius: theme.radii.md }]}
              />
              <TextInput
                value={displayName}
                onChangeText={setDisplayName}
                placeholder="Your display name in this room"
                placeholderTextColor={theme.colors.textMuted}
                style={[styles.input, { borderColor: theme.colors.borderStrong, color: theme.colors.textPrimary, backgroundColor: theme.colors.surfaceElevated, borderRadius: theme.radii.md }]}
              />
              <AppButton
                label="Join Room"
                loading={joining}
                onPress={() => void handleJoinRoom()}
              />
            </View>
          </View>
        </View>
      </Modal>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  wrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  iconBtn: {
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 48,
    paddingHorizontal: 16,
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
    maxHeight: '82%',
    borderTopWidth: 1,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  input: {
    minHeight: 48,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 15,
  },
});
