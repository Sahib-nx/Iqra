export type SyncState = 'local_only' | 'offline' | 'syncing' | 'synced' | 'failed';

export interface OutboxEntry {
  id: string;
  userId: string;
  entityType: 'book' | 'progress' | 'bookmark' | 'highlight' | 'note';
  entityId: string;
  operation: 'upsert' | 'delete';
  payload: string;
  localVersion: number;
  retryCount: number;
  lastError: string | null;
  createdAt: string;
}

const BASE_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 5 * 60 * 1000;

/**
 * Exponential backoff with bounded jitter for future remote sync retries.
 */
export function computeRetryDelayMs(retryCount: number, randomFraction = Math.random()): number {
  const safeRetries = Math.max(0, Math.min(12, Math.floor(retryCount)));
  const exp = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, safeRetries));
  const jitter = Math.floor(exp * 0.25 * Math.max(0, Math.min(1, randomFraction)));
  return Math.min(MAX_BACKOFF_MS, exp + jitter);
}

export function describeSyncState(state: SyncState): string {
  switch (state) {
    case 'local_only':
      return 'Local guest mode';
    case 'offline':
      return 'Offline — saved locally';
    case 'syncing':
      return 'Syncing…';
    case 'synced':
      return 'Synced';
    case 'failed':
      return 'Sync pending retry';
  }
}
