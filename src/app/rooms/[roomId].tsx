import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowLeft,
  ArrowRightLeft,
  BookOpen,
  FileUp,
  KeyRound,
  Link2,
  LogOut,
  RefreshCw,
  Share2,
  Trash2,
  UserX,
  X,
} from 'lucide-react-native';

import { AddBookModal } from '@/components/AddBookModal';
import { AppButton } from '@/components/AppButton';
import { AppText } from '@/components/AppText';
import { Surface } from '@/components/Surface';
import { listBooks, listNotes } from '@/data/sqlite/repositories';
import {
  getCachedRoomDetail,
  getLinkedLocalBookId,
  linkLocalBookToRoom,
  listPendingRoomOutboxOps,
} from '@/data/sqlite/roomRepositories';
import type { BookWithProgress, NoteRecord } from '@/domain/models';
import {
  formatFingerprintShort,
  matchLocalBookForRoom,
  type LocalBookMatch,
} from '@/features/rooms/bookMatching';
import { buildInviteDeepLink } from '@/features/rooms/inviteTokens';
import {
  deriveRoomHeaderStatus,
  type RealtimeConnectionState,
} from '@/features/rooms/roomStatus';
import {
  createRoomInvite,
  createSessionRecapWithOutbox,
  deleteReadingRoom,
  fetchRoomDetail,
  getCurrentAuthUser,
  leaveReadingRoom,
  listRoomInvites,
  replayPendingRoomOutbox,
  revokeRoomInvite,
  revokeRoomMember,
  RoomAccessDeniedError,
  shareItemWithOutbox,
  subscribeToRoomRealtime,
  transferRoomOwnership,
  updateSharedLocationWithOutbox,
} from '@/features/rooms/roomsService';
import {
  clearCachedSharedBook,
  getRoomSharedBook,
  prepareSharedRoomBookForReader,
  removeAllRoomSharedStorageObjects,
  shareBookFileWithRoom,
  unshareBookFromRoom,
  type RoomSharedBookRecord,
} from '@/features/rooms/sharedBookService';
import { SessionRecapComposer } from '@/features/rooms/SessionRecapComposer';
import { RoomKnowledgeTab } from '@/features/rooms/RoomKnowledgeTab';
import type {
  RoomDetailBundle,
  RoomInviteMeta,
  RoomPresencePeer,
} from '@/features/rooms/types';
import { useTheme } from '@/theme/ThemeProvider';

type RoomTab = 'reading' | 'knowledge' | 'members';

export default function RoomDetailScreen(): React.JSX.Element {
  const params = useLocalSearchParams<{ roomId: string }>();
  const roomId = typeof params.roomId === 'string' ? params.roomId : '';
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme, layout } = useTheme();

  const [tab, setTab] = useState<RoomTab>('reading');
  const [showRecapComposer, setShowRecapComposer] = useState(false);
  // Primitive auth state prevents Realtime effect from tearing down on every fetch
  const [userId, setUserId] = useState<string | null>(null);
  const [userDisplayName, setUserDisplayName] = useState<string>('Member');
  const [bundle, setBundle] = useState<RoomDetailBundle | null>(null);
  const [invites, setInvites] = useState<RoomInviteMeta[]>([]);
  const [peers, setPeers] = useState<RoomPresencePeer[]>([]);
  const [realtimeState, setRealtimeState] = useState<RealtimeConnectionState>('connecting');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [pendingOps, setPendingOps] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Shared book local copy matching + explicit private Storage sharing
  const [localBooks, setLocalBooks] = useState<BookWithProgress[]>([]);
  const [matchedBook, setMatchedBook] = useState<LocalBookMatch | null>(null);
  const [sharedBookRecord, setSharedBookRecord] = useState<RoomSharedBookRecord | null>(null);
  const [openingSharedBook, setOpeningSharedBook] = useState(false);
  const [shareBookModalOpen, setShareBookModalOpen] = useState(false);
  const [selectedShareBookId, setSelectedShareBookId] = useState<string | null>(null);
  const [shareRightsConfirmed, setShareRightsConfirmed] = useState(false);
  const [shareBookBusy, setShareBookBusy] = useState(false);
  const [linkBookOpen, setLinkBookOpen] = useState(false);
  const [importBookOpen, setImportBookOpen] = useState(false);

  // Location editor
  const [locOpen, setLocOpen] = useState(false);
  const [nextChapter, setNextChapter] = useState('');
  const [nextLocator, setNextLocator] = useState('');

  // Share a local note picker
  const [shareNoteOpen, setShareNoteOpen] = useState(false);
  const [localNotes, setLocalNotes] = useState<NoteRecord[]>([]);

  // Invite generation
  const [latestCode, setLatestCode] = useState<string | null>(null);

  const disconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadRoomRef = useRef<() => Promise<void>>(async () => {});

  const isOwner = Boolean(userId && bundle && bundle.room.ownerId === userId);
  const activeMembers = (bundle?.members ?? []).filter((m) => m.status === 'active');
  const otherActiveMembers = activeMembers.filter((m) => m.userId !== userId);
  const isTablet = layout.sizeClass === 'expanded';

  const refreshBookMatch = useCallback(
    async (room: RoomDetailBundle['room']) => {
      const [books, explicitId] = await Promise.all([
        listBooks().catch(() => []),
        getLinkedLocalBookId(room.id).catch(() => null),
      ]);
      setLocalBooks(books);
      const match = matchLocalBookForRoom({
        room,
        localBooks: books,
        explicitBookId: explicitId,
      });
      setMatchedBook(match);
      if (match && match.matchedBy === 'fingerprint' && explicitId !== match.book.id) {
        void linkLocalBookToRoom(room.id, match.book.id, 'fingerprint').catch(() => {});
      }
    },
    []
  );

  const loadRoom = useCallback(async () => {
    if (!roomId) return;
    setIsRefreshing(true);
    setError(null);
    try {
      const pending = await listPendingRoomOutboxOps(roomId);
      setPendingOps(pending.length);

      const authUser = await getCurrentAuthUser();
      const nextUid = authUser?.id ?? null;
      const nextName = authUser?.email.split('@')[0] ?? 'Member';
      setUserId((prev) => (prev === nextUid ? prev : nextUid));
      setUserDisplayName((prev) => (prev === nextName ? prev : nextName));

      if (authUser) {
        await replayPendingRoomOutbox(roomId);
        const [fresh, sharedFile] = await Promise.all([
          fetchRoomDetail(roomId),
          getRoomSharedBook(roomId).catch((err: unknown) => {
            // Never swallow authorization/revocation errors
            if (err instanceof RoomAccessDeniedError) {
              throw err;
            }
            return null;
          }),
        ]);
        setBundle(fresh);
        setSharedBookRecord(sharedFile);
        await refreshBookMatch(fresh.room);
        if (fresh.room.ownerId === authUser.id) {
          const inv = await listRoomInvites(roomId);
          setInvites(inv);
        } else {
          setInvites([]);
        }
        const remaining = await listPendingRoomOutboxOps(roomId);
        setPendingOps(remaining.length);
      } else {
        const cached = await getCachedRoomDetail(roomId);
        setBundle(cached);
        setSharedBookRecord(null);
        if (cached) {
          await refreshBookMatch(cached.room);
        }
      }
    } catch (err: unknown) {
      if (err instanceof RoomAccessDeniedError) {
        clearCachedSharedBook(roomId);
        setBundle(null);
        setSharedBookRecord(null);
        setInvites([]);
        setMatchedBook(null);
        setError(err.message);
        return;
      }
      const cached = await getCachedRoomDetail(roomId).catch(() => null);
      setBundle(cached);
      if (cached) {
        await refreshBookMatch(cached.room);
      }
      setError(err instanceof Error ? err.message : 'Unable to sync room right now.');
    } finally {
      setIsRefreshing(false);
    }
  }, [roomId, refreshBookMatch]);

  useEffect(() => {
    loadRoomRef.current = loadRoom;
  }, [loadRoom]);

  useEffect(() => {
    let active = true;
    const t = setTimeout(() => {
      if (active) void loadRoomRef.current();
    }, 0);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [roomId]);

  // Stable Realtime subscription: NEVER torn down by data refreshes or object-identity changes
  useEffect(() => {
    if (!roomId || !userId) return;

    const applyStableStatus = (next: RealtimeConnectionState): void => {
      if (next === 'live') {
        if (disconnectTimerRef.current) {
          clearTimeout(disconnectTimerRef.current);
          disconnectTimerRef.current = null;
        }
        setRealtimeState('live');
        return;
      }
      // Debounce brief hiccups away from Live so the header never flickers
      setRealtimeState((current) => {
        if (current !== 'live') return next;
        if (!disconnectTimerRef.current) {
          disconnectTimerRef.current = setTimeout(() => {
            disconnectTimerRef.current = null;
            setRealtimeState(next);
          }, 2500);
        }
        return current;
      });
    };

    const unsubscribe = subscribeToRoomRealtime({
      roomId,
      userId,
      displayName: userDisplayName,
      onPresenceChange: setPeers,
      onRemoteUpdate: () => void loadRoomRef.current(),
      onStatusChange: applyStableStatus,
    });

    return () => {
      if (disconnectTimerRef.current) {
        clearTimeout(disconnectTimerRef.current);
        disconnectTimerRef.current = null;
      }
      unsubscribe();
    };
  }, [roomId, userId, userDisplayName]);

  const handleUpdateLocation = async (): Promise<void> => {
    if (!bundle || !nextLocator.trim()) return;
    const res = await updateSharedLocationWithOutbox({
      roomId: bundle.room.id,
      locatorType: bundle.room.sharedLocatorType,
      locatorValue: nextLocator.trim(),
      chapterLabel: nextChapter.trim() || null,
      progressPercent: bundle.room.sharedProgressPercent,
      currentVersion: bundle.room.locationVersion,
    });
    setLocOpen(false);
    setNotice(res.synced ? 'Shared location updated.' : 'Location queued offline for sync.');
    await loadRoom();
  };

  const handleGenerateInvite = async (hours: number): Promise<void> => {
    setError(null);
    try {
      const { inviteCode, meta } = await createRoomInvite({
        roomId,
        expiresInHours: hours,
      });
      setLatestCode(inviteCode);
      setInvites((prev) => [meta, ...prev]);
      setNotice('Invite generated (shown once — only the SHA-256 hash is stored).');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not create invite.');
    }
  };

  const handleConfirmDeleteRoom = (): void => {
    if (!bundle || !isOwner) return;
    Alert.alert(
      'Delete Reading Room?',
      `This permanently deletes “${bundle.room.name}”, its shared items, invites, and session recaps for all members.\n\nYour personal library books, highlights, voice transcripts, and private notes will NOT be deleted.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete Room',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              try {
                await removeAllRoomSharedStorageObjects(roomId);
                await deleteReadingRoom(roomId);
                router.replace('/rooms' as never);
              } catch (err: unknown) {
                setError(err instanceof Error ? err.message : 'Could not delete room.');
              }
            })();
          },
        },
      ]
    );
  };

  const handleConfirmTransferOwnership = (memberUserId: string, name: string): void => {
    Alert.alert(
      'Transfer Ownership?',
      `Make ${name || 'this member'} the owner of this room? They will control invites, member revocations, and room deletion. You will remain an active member and can then leave safely.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Transfer',
          onPress: () => {
            void (async () => {
              try {
                await transferRoomOwnership(roomId, memberUserId);
                setNotice(`Ownership transferred to ${name || 'member'}.`);
                await loadRoom();
              } catch (err: unknown) {
                setError(err instanceof Error ? err.message : 'Could not transfer ownership.');
              }
            })();
          },
        },
      ]
    );
  };

  const handleConfirmLeave = (): void => {
    if (isOwner) {
      Alert.alert(
        'Transfer Ownership First',
        otherActiveMembers.length > 0
          ? 'As the room owner, transfer ownership to another active member before leaving, or delete the room if everyone is finished.'
          : 'You are the only member left. Delete the room to remove it cleanly (your personal books and private notes stay untouched).'
      );
      return;
    }
    Alert.alert('Leave Reading Room?', 'You will lose access to shared items in this room.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Leave Room',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            try {
              clearCachedSharedBook(roomId);
              await leaveReadingRoom(roomId);
              router.back();
            } catch (err: unknown) {
              setError(err instanceof Error ? err.message : 'Could not leave room.');
            }
          })();
        },
      },
    ]);
  };

  const readingSection = bundle ? (
    <View style={{ gap: theme.spacing.md }}>
      {/* Dedicated Shared Book section ABOVE Shared Reading */}
      <Surface variant="bordered" padding="lg">
        <View style={{ gap: theme.spacing.sm }}>
          <View style={styles.rowBetween}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
              <BookOpen size={20} color={theme.colors.accent} strokeWidth={1.75} />
              <View style={{ flex: 1, gap: 2 }}>
                <AppText variant="caption" tone="accent">
                  SHARED BOOK · {bundle.room.bookFormat.toUpperCase()}
                </AppText>
                <AppText variant="heading">
                  {bundle.room.bookTitle || 'Shared Book'}
                </AppText>
                <AppText variant="caption" tone="secondary">
                  {[
                    bundle.room.bookAuthor,
                    bundle.room.bookEdition,
                    bundle.room.bookLanguage.toUpperCase(),
                    formatFingerprintShort(bundle.room.bookFingerprint)
                      ? `ID ${formatFingerprintShort(bundle.room.bookFingerprint)}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </AppText>
              </View>
            </View>
          </View>

          <AppText variant="caption" tone="muted">
            {sharedBookRecord
              ? 'Shared privately with active members (5-min signed access URLs). Membership is checked online on open; your progress & notes stay private.'
              : 'Book files are never uploaded automatically. The room owner may explicitly share one PDF/EPUB with permission.'}
          </AppText>

          {sharedBookRecord || matchedBook ? (
            <View style={{ gap: 8 }}>
              <View style={styles.wrapRow}>
                {matchedBook ? (
                  <AppButton
                    label={sharedBookRecord ? 'Open My Copy' : 'Open Book'}
                    onPress={() => router.push(`/reader/${matchedBook.book.id}` as never)}
                  />
                ) : null}
                {sharedBookRecord ? (
                  <AppButton
                    label={openingSharedBook ? 'Opening…' : 'Open Shared File'}
                    variant={matchedBook ? 'secondary' : 'primary'}
                    loading={openingSharedBook}
                    onPress={() => {
                      setOpeningSharedBook(true);
                      setError(null);
                      void (async () => {
                        try {
                          const prepared = await prepareSharedRoomBookForReader({ roomId });
                          router.push(`/reader/${prepared.readerBookId}` as never);
                        } catch (err: unknown) {
                          setError(
                            err instanceof Error
                              ? err.message
                              : 'Could not open shared book. Check your connection and retry.'
                          );
                        } finally {
                          setOpeningSharedBook(false);
                        }
                      })();
                    }}
                  />
                ) : null}
                {isOwner ? (
                  <AppButton
                    label="Share Book with Room"
                    variant="secondary"
                    onPress={() => {
                      const shareable = localBooks.filter(
                        (b) => b.format === 'pdf' || b.format === 'epub'
                      );
                      setSelectedShareBookId(
                        matchedBook && matchedBook.book.format !== 'physical'
                          ? matchedBook.book.id
                          : shareable[0]?.id ?? null
                      );
                      setShareRightsConfirmed(false);
                      setShareBookModalOpen(true);
                    }}
                  />
                ) : null}
                {isOwner && sharedBookRecord ? (
                  <AppButton
                    label="Unshare File"
                    variant="ghost"
                    onPress={() => {
                      Alert.alert(
                        'Unshare Room Book File?',
                        'Members will immediately lose access to the shared file. Your personal library copy and notes remain untouched.',
                        [
                          { text: 'Cancel', style: 'cancel' },
                          {
                            text: 'Unshare',
                            style: 'destructive',
                            onPress: () => {
                              void (async () => {
                                try {
                                  await unshareBookFromRoom(roomId);
                                  setSharedBookRecord(null);
                                  setNotice('Shared book file removed from this room.');
                                } catch (err: unknown) {
                                  setError(
                                    err instanceof Error ? err.message : 'Could not unshare file.'
                                  );
                                }
                              })();
                            },
                          },
                        ]
                      );
                    }}
                  />
                ) : null}
                {matchedBook ? (
                  <AppButton
                    label={
                      matchedBook.matchedBy === 'fingerprint'
                        ? 'Matched by file ID'
                        : matchedBook.matchedBy === 'explicit_link'
                          ? 'Change linked copy'
                          : 'Confirm local copy'
                    }
                    variant="ghost"
                    onPress={() => setLinkBookOpen(true)}
                  />
                ) : null}
              </View>
              {sharedBookRecord ? (
                <AppText variant="caption" tone="accent">
                  Shared file ready: {sharedBookRecord.fileName} (
                  {(sharedBookRecord.sizeBytes / (1024 * 1024)).toFixed(1)} MB)
                </AppText>
              ) : null}
            </View>
          ) : (
            <View style={{ gap: 8 }}>
              <AppText variant="caption" tone="warning">
                No shared file yet and no matching copy found on this device.
              </AppText>
              <View style={styles.wrapRow}>
                {isOwner ? (
                  <AppButton
                    label="Share Book with Room"
                    onPress={() => {
                      const shareable = localBooks.filter(
                        (b) => b.format === 'pdf' || b.format === 'epub'
                      );
                      setSelectedShareBookId(shareable[0]?.id ?? null);
                      setShareRightsConfirmed(false);
                      setShareBookModalOpen(true);
                    }}
                  />
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setImportBookOpen(true)}
                  style={[
                    styles.chipBtn,
                    {
                      backgroundColor: isOwner ? theme.colors.surfaceSubtle : theme.colors.accent,
                      borderWidth: isOwner ? 1 : 0,
                      borderColor: theme.colors.borderStrong,
                      borderRadius: theme.radii.md,
                    },
                  ]}
                >
                  <FileUp
                    size={15}
                    color={isOwner ? theme.colors.textPrimary : theme.colors.onAccent}
                    strokeWidth={1.75}
                  />
                  <AppText variant="caption" tone={isOwner ? 'primary' : 'onAccent'}>
                    Import Copy
                  </AppText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setLinkBookOpen(true)}
                  style={[
                    styles.chipBtn,
                    {
                      backgroundColor: theme.colors.surfaceSubtle,
                      borderWidth: 1,
                      borderColor: theme.colors.borderStrong,
                      borderRadius: theme.radii.md,
                    },
                  ]}
                >
                  <Link2 size={15} color={theme.colors.textPrimary} strokeWidth={1.75} />
                  <AppText variant="caption">Link Existing</AppText>
                </Pressable>
              </View>
            </View>
          )}
        </View>
      </Surface>

      {/* Shared Reading Position */}
      <Surface variant="subtle" padding="lg">
        <View style={styles.rowBetween}>
          <View style={{ flex: 1 }}>
            <AppText variant="caption" tone="highlight">
              SHARED READING
            </AppText>
            <AppText variant="label">
              {bundle.room.sharedChapterLabel ? `${bundle.room.sharedChapterLabel} · ` : ''}
              {bundle.room.sharedLocatorType === 'pdf_page' ||
              bundle.room.sharedLocatorType === 'physical_page'
                ? `Page ${bundle.room.sharedLocatorValue}`
                : bundle.room.sharedLocatorValue}{' '}
              (v{bundle.room.locationVersion})
            </AppText>
          </View>
          <AppButton
            label="Update"
            variant="secondary"
            onPress={() => {
              setNextChapter(bundle.room.sharedChapterLabel ?? '');
              setNextLocator(bundle.room.sharedLocatorValue);
              setLocOpen(true);
            }}
          />
        </View>
      </Surface>

      {/* Active Reading Session & Recap composer */}
      <Surface variant="bordered" padding="lg">
        <View style={{ gap: theme.spacing.sm }}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1 }}>
              <AppText variant="caption" tone="accent">
                ACTIVE SESSION
              </AppText>
              <AppText variant="bodySmall" tone="secondary">
                {peers.length > 0
                  ? `${peers.length} member(s) present live`
                  : `${activeMembers.length} active member(s) · offline reading ready`}
              </AppText>
            </View>
            <AppButton
              label={showRecapComposer ? 'Close Recap' : 'Session Recap'}
              variant="secondary"
              onPress={() => setShowRecapComposer((v) => !v)}
            />
          </View>

          {showRecapComposer ? (
            <SessionRecapComposer
              room={bundle.room}
              sharedItems={bundle.sharedItems}
              onPublish={async (input) => {
                const res = await createSessionRecapWithOutbox({
                  roomId,
                  readingRange: input.readingRange,
                  summary: input.summary,
                  keyTakeaways: input.keyTakeaways,
                  sharedQuestions: input.sharedQuestions,
                  nextReadingPoint: input.nextReadingPoint,
                  approvedVoiceTranscript: input.approvedVoiceTranscript,
                  rawVoiceTranscript: input.rawVoiceTranscript,
                  aiGenerated: input.aiGenerated,
                  aiModel: input.aiModel,
                  aiWarnings: input.aiWarnings,
                });
                setShowRecapComposer(false);
                setNotice(
                  res.synced
                    ? 'Session recap published to Knowledge → What We Learned.'
                    : 'Recap queued offline for sync.'
                );
                setTab('knowledge');
                await loadRoom();
              }}
            />
          ) : null}
        </View>
      </Surface>

      {/* Bounded Recent Contributions (NOT an infinite feed) */}
      <View style={{ gap: theme.spacing.sm }}>
        <View style={styles.rowBetween}>
          <AppText variant="heading">Recent Contributions</AppText>
          <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Share a local note with this room"
              onPress={async () => {
                const notes = await listNotes();
                setLocalNotes(notes);
                setShareNoteOpen(true);
              }}
              style={[
                styles.chipBtn,
                {
                  backgroundColor: theme.colors.accentSubtle,
                  borderRadius: theme.radii.sm,
                },
              ]}
            >
              <Share2 size={14} color={theme.colors.accent} strokeWidth={1.75} />
              <AppText variant="caption" tone="accent">
                Share Note
              </AppText>
            </Pressable>
            <AppButton
              label="See All"
              variant="ghost"
              onPress={() => setTab('knowledge')}
            />
          </View>
        </View>

        {bundle.sharedItems.length === 0 ? (
          <AppText variant="bodySmall" tone="muted">
            Nothing shared yet. Private notes, voice recordings, and reflections remain private
            until you explicitly choose Share with Room.
          </AppText>
        ) : (
          bundle.sharedItems.slice(0, 3).map((item) => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              onPress={() => setTab('knowledge')}
              style={[
                styles.memberRow,
                { borderBottomColor: theme.colors.border },
              ]}
            >
              <View style={[styles.ruleBlock, { borderStartColor: theme.colors.accent, flex: 1 }]}>
                <AppText variant="caption" tone="accent">
                  {item.provenanceLabel} · {item.authorName || 'Member'}
                </AppText>
                <AppText variant="label" numberOfLines={1}>
                  {item.title || item.body}
                </AppText>
              </View>
            </Pressable>
          ))
        )}
      </View>
    </View>
  ) : null;

  const knowledgeSection = bundle ? (
    <RoomKnowledgeTab
      room={bundle.room}
      currentUserId={userId}
      collections={bundle.collections}
      sharedItems={bundle.sharedItems}
      recaps={bundle.recaps}
      onRefresh={loadRoom}
      onNotice={(msg) => setNotice(msg)}
      onError={(msg) => setError(msg)}
    />
  ) : null;

  const membersSection = (
    <View style={{ gap: theme.spacing.lg }}>
      <View style={{ gap: theme.spacing.sm }}>
        <AppText variant="heading">Active Members ({activeMembers.length})</AppText>
        {activeMembers.map((member) => (
          <View
            key={member.id}
            style={[
              styles.memberRow,
              { borderBottomColor: theme.colors.border },
            ]}
          >
            <View style={{ flex: 1 }}>
              <AppText variant="label">{member.displayName || 'Member'}</AppText>
              <AppText variant="caption" tone="muted">
                {member.role === 'owner' ? 'Room owner' : 'Member'}
              </AppText>
            </View>
            {isOwner && member.userId !== userId ? (
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Transfer ownership to ${member.displayName}`}
                  onPress={() =>
                    handleConfirmTransferOwnership(member.userId, member.displayName)
                  }
                  style={styles.iconBtn}
                >
                  <ArrowRightLeft size={17} color={theme.colors.accent} strokeWidth={1.75} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Revoke ${member.displayName}`}
                  onPress={async () => {
                    try {
                      await revokeRoomMember(roomId, member.userId);
                      setNotice('Member revoked — access removed immediately.');
                      await loadRoom();
                    } catch (err: unknown) {
                      setError(err instanceof Error ? err.message : 'Could not revoke member.');
                    }
                  }}
                  style={styles.iconBtn}
                >
                  <UserX size={18} color={theme.colors.danger} strokeWidth={1.75} />
                </Pressable>
              </View>
            ) : null}
          </View>
        ))}
      </View>

      {isOwner ? (
        <View style={{ gap: theme.spacing.sm }}>
          <AppText variant="heading">Secure Invites (Hashed)</AppText>
          <View style={styles.wrapRow}>
            {[
              { label: '1 hour', hours: 1 },
              { label: '24 hours', hours: 24 },
              { label: '7 days', hours: 168 },
            ].map((opt) => (
              <AppButton
                key={opt.hours}
                label={`Invite (${opt.label})`}
                variant="secondary"
                onPress={() => void handleGenerateInvite(opt.hours)}
              />
            ))}
          </View>

          {latestCode ? (
            <Surface variant="subtle" padding="lg">
              <View style={{ gap: 4 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <KeyRound size={15} color={theme.colors.highlight} strokeWidth={1.75} />
                  <AppText variant="caption" tone="highlight">
                    ONE-TIME INVITE CODE (ONLY HASH STORED ON SERVER)
                  </AppText>
                </View>
                <AppText variant="heading" selectable>
                  {latestCode}
                </AppText>
                <AppText variant="caption" tone="muted" selectable>
                  {buildInviteDeepLink(latestCode)}
                </AppText>
              </View>
            </Surface>
          ) : null}

          {invites.map((inv) => (
            <View
              key={inv.id}
              style={[styles.memberRow, { borderBottomColor: theme.colors.border }]}
            >
              <View style={{ flex: 1 }}>
                <AppText variant="caption">
                  Uses: {inv.useCount}/{inv.maxUses} · Expires{' '}
                  {new Date(inv.expiresAt).toLocaleString()}
                </AppText>
                <AppText variant="caption" tone={inv.revokedAt ? 'danger' : 'muted'}>
                  {inv.revokedAt ? 'Revoked' : 'Active (SHA-256 hash stored)'}
                </AppText>
              </View>
              {!inv.revokedAt ? (
                <AppButton
                  label="Revoke"
                  variant="ghost"
                  onPress={async () => {
                    await revokeRoomInvite(inv.id);
                    setNotice('Invite revoked.');
                    await loadRoom();
                  }}
                />
              ) : null}
            </View>
          ))}
        </View>
      ) : null}

      {bundle ? (
        <View style={{ gap: theme.spacing.sm }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Leave reading room"
            onPress={handleConfirmLeave}
            style={[
              styles.chipBtn,
              {
                backgroundColor: theme.colors.surfaceSubtle,
                borderRadius: theme.radii.md,
                alignSelf: 'flex-start',
              },
            ]}
          >
            <LogOut size={16} color={isOwner ? theme.colors.textSecondary : theme.colors.danger} strokeWidth={1.75} />
            <AppText variant="label" tone={isOwner ? 'secondary' : 'danger'}>
              Leave Room
            </AppText>
          </Pressable>

          {isOwner ? (
            <View style={{ gap: 6, marginTop: 4 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Delete reading room permanently"
                onPress={handleConfirmDeleteRoom}
                style={[
                  styles.chipBtn,
                  {
                    backgroundColor: theme.colors.surfaceSubtle,
                    borderWidth: 1,
                    borderColor: theme.colors.danger,
                    borderRadius: theme.radii.md,
                    alignSelf: 'flex-start',
                  },
                ]}
              >
                <Trash2 size={16} color={theme.colors.danger} strokeWidth={1.75} />
                <AppText variant="label" tone="danger">
                  Delete Room
                </AppText>
              </Pressable>
              <AppText variant="caption" tone="muted">
                Creator-only. Deleting removes shared room data only — your personal books and
                private notes are never deleted.
              </AppText>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );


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
          accessibilityLabel="Back to rooms"
          onPress={() => router.back()}
          style={styles.iconBtn}
        >
          <ArrowLeft size={20} color={theme.colors.textPrimary} strokeWidth={1.75} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <AppText variant="label" numberOfLines={1}>
            {bundle?.room.name ?? 'Reading Room'}
          </AppText>
          <AppText variant="caption" tone="muted">
            {deriveRoomHeaderStatus({
              realtimeState,
              onlineCount: peers.length,
              isRefreshing,
              pendingOps,
              hasAuthenticatedUser: Boolean(userId),
            })}
          </AppText>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh room"
          onPress={() => void loadRoom()}
          style={styles.iconBtn}
        >
          <RefreshCw size={18} color={theme.colors.accent} strokeWidth={1.75} />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={{
          padding: theme.spacing.lg,
          gap: theme.spacing.lg,
          paddingBottom: Math.max(insets.bottom, theme.spacing['2xl']),
        }}
      >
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

        {/* ONLY 3 calm Room tabs: Reading · Knowledge · Members */}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {(
            [
              { key: 'reading', label: 'Reading' },
              { key: 'knowledge', label: 'Knowledge' },
              { key: 'members', label: 'Members' },
            ] as { key: RoomTab; label: string }[]
          ).map((t) => (
            <AppButton
              key={t.key}
              label={t.label}
              variant={tab === t.key ? 'primary' : 'secondary'}
              onPress={() => setTab(t.key)}
              style={{ flex: 1 }}
            />
          ))}
        </View>

        {isTablet ? (
          <View style={{ flexDirection: 'row', gap: theme.spacing.xl, alignItems: 'flex-start' }}>
            <View style={{ flex: 1 }}>{readingSection}</View>
            <View style={{ flex: 1.35 }}>
              {tab === 'members' ? membersSection : knowledgeSection}
            </View>
          </View>
        ) : tab === 'reading' ? (
          readingSection
        ) : tab === 'knowledge' ? (
          knowledgeSection
        ) : (
          membersSection
        )}
      </ScrollView>

      {/* Update location modal */}
      <Modal visible={locOpen} transparent animationType="slide" onRequestClose={() => setLocOpen(false)}>
        <View style={styles.backdrop}>
          <View style={[styles.sheet, { backgroundColor: theme.colors.surface, borderTopColor: theme.colors.border }]}>
            <View style={[styles.header, { borderBottomColor: theme.colors.border }]}>
              <AppText variant="heading" style={{ flex: 1 }}>
                Update Shared Location
              </AppText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close location modal"
                onPress={() => setLocOpen(false)}
                style={styles.iconBtn}
              >
                <X size={20} color={theme.colors.textPrimary} strokeWidth={1.75} />
              </Pressable>
            </View>
            <View style={{ padding: theme.spacing.lg, gap: theme.spacing.md }}>
              <TextInput
                value={nextChapter}
                onChangeText={setNextChapter}
                placeholder="Chapter label"
                placeholderTextColor={theme.colors.textMuted}
                style={[styles.input, { borderColor: theme.colors.borderStrong, color: theme.colors.textPrimary, backgroundColor: theme.colors.surfaceElevated, borderRadius: theme.radii.md }]}
              />
              <TextInput
                value={nextLocator}
                onChangeText={setNextLocator}
                placeholder="Page or CFI"
                placeholderTextColor={theme.colors.textMuted}
                style={[styles.input, { borderColor: theme.colors.borderStrong, color: theme.colors.textPrimary, backgroundColor: theme.colors.surfaceElevated, borderRadius: theme.radii.md }]}
              />
              <AppButton label="Save Shared Position" onPress={() => void handleUpdateLocation()} />
            </View>
          </View>
        </View>
      </Modal>

      {/* Share a private local note picker */}
      <Modal
        visible={shareNoteOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setShareNoteOpen(false)}
      >
        <View style={styles.backdrop}>
          <View style={[styles.sheet, { backgroundColor: theme.colors.surface, borderTopColor: theme.colors.border }]}>
            <View style={[styles.header, { borderBottomColor: theme.colors.border }]}>
              <View style={{ flex: 1 }}>
                <AppText variant="heading">Share a Local Note</AppText>
                <AppText variant="caption" tone="muted">
                  Only the note you choose is copied into this room
                </AppText>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close share note modal"
                onPress={() => setShareNoteOpen(false)}
                style={styles.iconBtn}
              >
                <X size={20} color={theme.colors.textPrimary} strokeWidth={1.75} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={{ padding: theme.spacing.lg, gap: theme.spacing.sm }}>
              {localNotes.length === 0 ? (
                <AppText variant="bodySmall" tone="muted">
                  No local notes saved yet.
                </AppText>
              ) : (
                localNotes.map((n) => (
                  <Pressable
                    key={n.id}
                    accessibilityRole="button"
                    onPress={async () => {
                      const res = await shareItemWithOutbox({
                        roomId,
                        itemType: 'note',
                        title: n.title,
                        body: n.body,
                        bookTitle: bundle?.room.bookTitle ?? null,
                        chapterLabel: n.chapterLabel,
                        locatorType: n.locatorType,
                        locatorValue: n.locatorValue,
                        language: bundle?.room.bookLanguage ?? 'en',
                        provenanceLabel: 'SHARED NOTE',
                      });
                      setShareNoteOpen(false);
                      setNotice(
                        res.duplicate
                          ? 'Already shared in this room.'
                          : res.synced
                            ? 'Note shared with room.'
                            : 'Queued offline to share.'
                      );
                      await loadRoom();
                    }}
                    style={[
                      styles.notePick,
                      {
                        backgroundColor: theme.colors.surfaceSubtle,
                        borderColor: theme.colors.border,
                        borderRadius: theme.radii.md,
                      },
                    ]}
                  >
                    <AppText variant="label">{n.title || 'Untitled note'}</AppText>
                    <AppText variant="caption" tone="muted" numberOfLines={2}>
                      {n.body}
                    </AppText>
                  </Pressable>
                ))
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Import & automatically link personal copy of the shared book */}
      <AddBookModal
        visible={importBookOpen}
        onClose={() => setImportBookOpen(false)}
        onBookCreated={(created) => {
          setImportBookOpen(false);
          if (!bundle) return;
          void (async () => {
            const fpMatches =
              Boolean(bundle.room.bookFingerprint) &&
              created.checksum?.toLowerCase() === bundle.room.bookFingerprint?.toLowerCase();
            await linkLocalBookToRoom(
              bundle.room.id,
              created.id,
              fpMatches ? 'fingerprint' : 'manual'
            );
            setNotice(
              fpMatches
                ? 'Imported & matched by file fingerprint.'
                : 'Imported & linked locally (note: edition/file fingerprint differs).'
            );
            await refreshBookMatch(bundle.room);
          })();
        }}
      />

      {/* Explicit owner-only Share Book with Room modal (private Storage + permission confirmation) */}
      <Modal
        visible={shareBookModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setShareBookModalOpen(false)}
      >
        <View style={styles.backdrop}>
          <View
            style={[
              styles.sheet,
              { backgroundColor: theme.colors.surface, borderTopColor: theme.colors.border },
            ]}
          >
            <View style={[styles.header, { borderBottomColor: theme.colors.border }]}>
              <AppText variant="heading" style={{ flex: 1 }}>
                Share Book with Room
              </AppText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close share book modal"
                onPress={() => setShareBookModalOpen(false)}
                style={styles.iconBtn}
              >
                <X size={20} color={theme.colors.textPrimary} strokeWidth={1.75} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={{ padding: theme.spacing.lg, gap: theme.spacing.md }}>
              <AppText variant="caption" tone="secondary">
                Select ONE PDF or EPUB from your library to upload to this room&apos;s private
                encrypted storage. Only active room members can read it via short-lived access
                links. Up to 100 MB per shared room file.
              </AppText>

              {localBooks.filter((b) => b.format === 'pdf' || b.format === 'epub').length === 0 ? (
                <AppText variant="bodySmall" tone="muted">
                  No PDF or EPUB books in your local library yet. Import one first.
                </AppText>
              ) : (
                localBooks
                  .filter((b) => b.format === 'pdf' || b.format === 'epub')
                  .map((b) => (
                    <Pressable
                      key={b.id}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: selectedShareBookId === b.id }}
                      onPress={() => setSelectedShareBookId(b.id)}
                      style={[
                        styles.notePick,
                        {
                          backgroundColor: theme.colors.surfaceSubtle,
                          borderColor:
                            selectedShareBookId === b.id
                              ? theme.colors.accent
                              : theme.colors.border,
                          borderRadius: theme.radii.md,
                        },
                      ]}
                    >
                      <AppText variant="label">{b.title}</AppText>
                      <AppText variant="caption" tone="muted">
                        {b.format.toUpperCase()}
                        {b.sizeBytes
                          ? ` · ${(b.sizeBytes / (1024 * 1024)).toFixed(1)} MB`
                          : ''}
                        {b.author ? ` · ${b.author}` : ''}
                      </AppText>
                    </Pressable>
                  ))
              )}

              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: shareRightsConfirmed }}
                onPress={() => setShareRightsConfirmed((v) => !v)}
                style={[
                  styles.notePick,
                  {
                    borderColor: shareRightsConfirmed
                      ? theme.colors.accent
                      : theme.colors.borderStrong,
                    backgroundColor: shareRightsConfirmed
                      ? theme.colors.accentSubtle
                      : theme.colors.surfaceSubtle,
                    borderRadius: theme.radii.sm,
                  },
                ]}
              >
                <AppText variant="caption" tone={shareRightsConfirmed ? 'accent' : 'secondary'}>
                  {shareRightsConfirmed ? '✓ ' : '○ '}I confirm I have permission or rights to share
                  this selected file with active members of this private room.
                </AppText>
              </Pressable>

              <AppButton
                label={shareBookBusy ? 'Uploading privately…' : 'Upload & Share File'}
                loading={shareBookBusy}
                disabled={!selectedShareBookId || !shareRightsConfirmed || shareBookBusy}
                onPress={() => {
                  const chosen = localBooks.find((b) => b.id === selectedShareBookId);
                  if (!chosen) return;
                  setShareBookBusy(true);
                  setError(null);
                  void (async () => {
                    try {
                      const res = await shareBookFileWithRoom({
                        roomId,
                        book: chosen,
                        rightsConfirmed: shareRightsConfirmed,
                      });
                      setSharedBookRecord(res.sharedBook);
                      setShareBookModalOpen(false);
                      setNotice(
                        res.deduplicated
                          ? 'This exact file is already shared with the room.'
                          : 'Shared book file uploaded privately for active members.'
                      );
                    } catch (err: unknown) {
                      setError(
                        err instanceof Error
                          ? err.message
                          : 'Upload failed. Check your connection and retry.'
                      );
                    } finally {
                      setShareBookBusy(false);
                    }
                  })();
                }}
              />
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Link existing local library book modal */}
      <Modal
        visible={linkBookOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setLinkBookOpen(false)}
      >
        <View style={styles.backdrop}>
          <View style={[styles.sheet, { backgroundColor: theme.colors.surface, borderTopColor: theme.colors.border }]}>
            <View style={[styles.header, { borderBottomColor: theme.colors.border }]}>
              <AppText variant="heading" style={{ flex: 1 }}>
                Link Your Local Copy
              </AppText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close link local copy modal"
                onPress={() => setLinkBookOpen(false)}
                style={styles.iconBtn}
              >
                <X size={20} color={theme.colors.textPrimary} strokeWidth={1.75} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={{ padding: theme.spacing.lg, gap: theme.spacing.sm }}>
              {localBooks.length === 0 ? (
                <AppText variant="bodySmall" tone="muted">
                  No local books found. Use Import Copy first.
                </AppText>
              ) : (
                localBooks.map((b) => (
                  <Pressable
                    key={b.id}
                    accessibilityRole="button"
                    onPress={async () => {
                      if (!bundle) return;
                      await linkLocalBookToRoom(bundle.room.id, b.id, 'manual');
                      setLinkBookOpen(false);
                      setNotice(`Linked “${b.title}” locally.`);
                      await refreshBookMatch(bundle.room);
                    }}
                    style={[
                      styles.notePick,
                      {
                        backgroundColor: theme.colors.surfaceSubtle,
                        borderColor:
                          matchedBook?.book.id === b.id
                            ? theme.colors.accent
                            : theme.colors.border,
                        borderRadius: theme.radii.md,
                      },
                    ]}
                  >
                    <AppText variant="label">{b.title}</AppText>
                    <AppText variant="caption" tone="muted">
                      {b.format.toUpperCase()}
                      {b.author ? ` · ${b.author}` : ''}
                      {b.edition ? ` · ${b.edition}` : ''}
                    </AppText>
                  </Pressable>
                ))
              )}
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
    minWidth: 48,
    minHeight: 48,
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
  },
  chipBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 12,
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    paddingVertical: 10,
    gap: 8,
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
    maxHeight: '80%',
    borderTopWidth: 1,
  },
  input: {
    minHeight: 48,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 15,
  },
  notePick: {
    borderWidth: 1,
    padding: 12,
    gap: 4,
  },
});
