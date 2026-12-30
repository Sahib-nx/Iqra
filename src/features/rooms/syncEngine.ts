import { computeRetryDelayMs } from '@/data/sync/outbox';
import type { LocatorType } from '@/domain/models';

export interface RoomLocationSnapshot {
  locatorType: LocatorType;
  locatorValue: string;
  chapterLabel: string | null;
  progressPercent: number;
  locationVersion: number;
  updatedAt: string;
}

/**
 * Spec §10.2: Reading location conflict rule -> Last-Write-Wins (LWW)
 * using updatedAt timestamp, tie-broken by locationVersion.
 */
export function resolveLocationConflict(
  local: RoomLocationSnapshot,
  remote: RoomLocationSnapshot
): { winner: 'local' | 'remote'; resolved: RoomLocationSnapshot } {
  const localMs = Date.parse(local.updatedAt) || 0;
  const remoteMs = Date.parse(remote.updatedAt) || 0;

  if (remoteMs > localMs) {
    return { winner: 'remote', resolved: remote };
  }
  if (localMs > remoteMs) {
    return { winner: 'local', resolved: local };
  }
  if (remote.locationVersion >= local.locationVersion) {
    return { winner: 'remote', resolved: remote };
  }
  return { winner: 'local', resolved: local };
}

export interface VersionedSharedText {
  body: string;
  version: number;
  updatedAt: string;
}

/**
 * Spec §10.2: Collaborative text edits NEVER silently overwrite a newer
 * remote edit with an older offline copy. Returns explicit conflict signal.
 */
export function resolveSharedTextConflict(params: {
  baseVersion: number;
  localBody: string;
  remote: VersionedSharedText;
}):
  | { status: 'apply_local' }
  | { status: 'no_change' }
  | { status: 'conflict'; localBody: string; remoteBody: string; remoteVersion: number } {
  if (params.localBody.trim() === params.remote.body.trim()) {
    return { status: 'no_change' };
  }
  if (params.remote.version > params.baseVersion) {
    return {
      status: 'conflict',
      localBody: params.localBody,
      remoteBody: params.remote.body,
      remoteVersion: params.remote.version,
    };
  }
  return { status: 'apply_local' };
}

export interface RoomOutboxItem {
  id: string;
  roomId: string;
  operationType:
    | 'update_location'
    | 'share_item'
    | 'unshare_item'
    | 'create_collection'
    | 'create_recap';
  idempotencyKey: string;
  payloadJson: string;
  baseVersion: number;
  retryCount: number;
  status: 'pending' | 'syncing' | 'failed';
  lastError: string | null;
  createdAt: string;
}

export interface OutboxFlushResult {
  syncedCount: number;
  failedCount: number;
  remainingCount: number;
  nextRetryDelayMs: number | null;
}

/**
 * Pure, testable offline outbox replay runner with idempotency dedup
 * and exponential backoff + jitter (reuses Spec §10.2 helper).
 */
export async function flushRoomOutbox(params: {
  items: readonly RoomOutboxItem[];
  send: (item: RoomOutboxItem) => Promise<{ ok: true } | { ok: false; error: string }>;
  onMarkSynced: (id: string) => Promise<void>;
  onMarkFailed: (id: string, nextRetryCount: number, error: string) => Promise<void>;
  maxRetries?: number;
}): Promise<OutboxFlushResult> {
  const maxRetries = params.maxRetries ?? 5;
  const seenKeys = new Set<string>();
  let syncedCount = 0;
  let failedCount = 0;
  let remainingCount = 0;
  let minBackoff: number | null = null;

  for (const item of params.items) {
    if (seenKeys.has(item.idempotencyKey)) {
      await params.onMarkSynced(item.id);
      syncedCount += 1;
      continue;
    }
    seenKeys.add(item.idempotencyKey);

    if (item.retryCount >= maxRetries) {
      remainingCount += 1;
      continue;
    }

    const res = await params.send(item);
    if (res.ok) {
      await params.onMarkSynced(item.id);
      syncedCount += 1;
    } else {
      const nextRetry = item.retryCount + 1;
      await params.onMarkFailed(item.id, nextRetry, res.error);
      failedCount += 1;
      remainingCount += 1;
      const delay = computeRetryDelayMs(nextRetry);
      if (minBackoff === null || delay < minBackoff) {
        minBackoff = delay;
      }
    }
  }

  return {
    syncedCount,
    failedCount,
    remainingCount,
    nextRetryDelayMs: minBackoff,
  };
}
