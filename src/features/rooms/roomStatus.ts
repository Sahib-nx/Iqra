import type { RoomPresencePeer } from './types';

export type RealtimeConnectionState = 'connecting' | 'live' | 'reconnecting' | 'offline';

/**
 * Deduplicates Realtime presence entries by userId so reconnects or
 * multi-tab sessions never inflate or flicker the online member count.
 */
export function deduplicatePresencePeers(
  peers: readonly RoomPresencePeer[]
): RoomPresencePeer[] {
  const byUser = new Map<string, RoomPresencePeer>();
  for (const peer of peers) {
    if (!peer.userId) continue;
    const prev = byUser.get(peer.userId);
    if (!prev || peer.onlineAt >= prev.onlineAt) {
      byUser.set(peer.userId, peer);
    }
  }
  return Array.from(byUser.values());
}

/**
 * Formats a calm, stable room header status label.
 * Separates Realtime connection health from background data refreshes.
 */
export function deriveRoomHeaderStatus(params: {
  realtimeState: RealtimeConnectionState;
  onlineCount: number;
  isRefreshing: boolean;
  pendingOps: number;
  hasAuthenticatedUser: boolean;
}): string {
  const parts: string[] = [];

  if (!params.hasAuthenticatedUser) {
    parts.push('Cached / local');
  } else if (params.realtimeState === 'live') {
    const stableCount = Math.max(1, params.onlineCount);
    parts.push(`Live · ${stableCount} online`);
  } else if (params.realtimeState === 'reconnecting') {
    parts.push('Reconnecting…');
  } else if (params.realtimeState === 'connecting') {
    parts.push('Connecting…');
  } else {
    parts.push('Offline · cached');
  }

  if (params.isRefreshing) {
    parts.push('syncing');
  }
  if (params.pendingOps > 0) {
    parts.push(`${params.pendingOps} queued`);
  }

  return parts.join(' · ');
}
