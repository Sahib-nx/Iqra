import {
  buildInviteDeepLink,
  extractInviteCodeFromInput,
  formatInviteCode,
  isInviteActive,
  normalizeInviteCode,
} from '@/features/rooms/inviteTokens';
import {
  flushRoomOutbox,
  resolveLocationConflict,
  resolveSharedTextConflict,
  type RoomOutboxItem,
} from '@/features/rooms/syncEngine';

describe('Phase 4 room invite token helpers', () => {
  it('normalizes, formats, builds deep links, and extracts invite codes cleanly', () => {
    expect(normalizeInviteCode('ab12-cd34-ef56')).toBe('AB12CD34EF56');
    expect(formatInviteCode('ab12cd34ef56')).toBe('AB12-CD34-EF56');

    const link = buildInviteDeepLink('AB12CD34EF56GH78');
    expect(link).toContain('iqra://rooms?code=AB12-CD34-EF56-GH78');
    expect(extractInviteCodeFromInput(link)).toBe('AB12CD34EF56GH78');
    expect(extractInviteCodeFromInput('  ab12 cd34 ef56  ')).toBe('AB12CD34EF56');
  });

  it('rejects expired, revoked, and exhausted invites', () => {
    const now = Date.parse('2026-12-30T12:00:00Z');
    expect(
      isInviteActive({
        expiresAt: '2026-12-31T12:00:00Z',
        revokedAt: null,
        useCount: 2,
        maxUses: 5,
        nowMs: now,
      })
    ).toBe(true);

    // Expired
    expect(
      isInviteActive({
        expiresAt: '2026-12-30T11:59:59Z',
        revokedAt: null,
        useCount: 0,
        maxUses: 5,
        nowMs: now,
      })
    ).toBe(false);

    // Revoked
    expect(
      isInviteActive({
        expiresAt: '2026-12-31T12:00:00Z',
        revokedAt: '2026-12-30T11:00:00Z',
        useCount: 0,
        maxUses: 5,
        nowMs: now,
      })
    ).toBe(false);

    // Max uses reached
    expect(
      isInviteActive({
        expiresAt: '2026-12-31T12:00:00Z',
        revokedAt: null,
        useCount: 5,
        maxUses: 5,
        nowMs: now,
      })
    ).toBe(false);
  });
});

describe('Phase 4 §10.2 offline sync & conflict resolution', () => {
  it('uses last-write-wins for reading locations with version tie-break', () => {
    const older = {
      locatorType: 'pdf_page' as const,
      locatorValue: '12',
      chapterLabel: 'Ch. 1',
      progressPercent: 10,
      locationVersion: 2,
      updatedAt: '2026-12-30T10:00:00Z',
    };
    const newer = {
      ...older,
      locatorValue: '18',
      locationVersion: 3,
      updatedAt: '2026-12-30T10:05:00Z',
    };
    expect(resolveLocationConflict(older, newer).winner).toBe('remote');
    expect(resolveLocationConflict(newer, older).winner).toBe('local');

    // Same timestamp -> higher locationVersion wins
    const sameTsHigherVer = { ...older, locationVersion: 5 };
    expect(resolveLocationConflict(older, sameTsHigherVer).winner).toBe('remote');
  });

  it('never silently overwrites newer shared notes with older offline edits', () => {
    const conflict = resolveSharedTextConflict({
      baseVersion: 1,
      localBody: 'My offline edit',
      remote: {
        body: 'Remote edit by another member',
        version: 2,
        updatedAt: '2026-12-30T12:00:00Z',
      },
    });
    expect(conflict.status).toBe('conflict');

    const safe = resolveSharedTextConflict({
      baseVersion: 2,
      localBody: 'My newer edit',
      remote: {
        body: 'Previous body',
        version: 2,
        updatedAt: '2026-12-30T12:00:00Z',
      },
    });
    expect(safe.status).toBe('apply_local');
  });

  it('deduplicates idempotency keys and computes retry backoff during outbox replay', async () => {
    const items: RoomOutboxItem[] = [
      {
        id: 'op-1',
        roomId: 'r1',
        operationType: 'share_item',
        idempotencyKey: 'dup-key',
        payloadJson: '{}',
        baseVersion: 1,
        retryCount: 0,
        status: 'pending',
        lastError: null,
        createdAt: '2026-12-30T12:00:00Z',
      },
      {
        id: 'op-2',
        roomId: 'r1',
        operationType: 'share_item',
        idempotencyKey: 'dup-key', // duplicate!
        payloadJson: '{}',
        baseVersion: 1,
        retryCount: 0,
        status: 'pending',
        lastError: null,
        createdAt: '2026-12-30T12:00:01Z',
      },
      {
        id: 'op-3',
        roomId: 'r1',
        operationType: 'update_location',
        idempotencyKey: 'fail-key',
        payloadJson: '{}',
        baseVersion: 1,
        retryCount: 1,
        status: 'failed',
        lastError: 'offline',
        createdAt: '2026-12-30T12:00:02Z',
      },
    ];

    const synced: string[] = [];
    const failed: { id: string; count: number }[] = [];

    const result = await flushRoomOutbox({
      items,
      send: async (item) =>
        item.id === 'op-3'
          ? { ok: false, error: 'Network down' }
          : { ok: true },
      onMarkSynced: async (id) => {
        synced.push(id);
      },
      onMarkFailed: async (id, count) => {
        failed.push({ id, count });
      },
    });

    expect(synced).toEqual(['op-1', 'op-2']);
    expect(failed).toEqual([{ id: 'op-3', count: 2 }]);
    expect(result.syncedCount).toBe(2);
    expect(result.failedCount).toBe(1);
    expect(result.remainingCount).toBe(1);
    expect(result.nextRetryDelayMs).toBeGreaterThanOrEqual(4000);
  });
});
