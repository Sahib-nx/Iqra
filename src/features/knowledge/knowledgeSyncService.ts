import {
  listPendingVaultOutboxOps,
  markVaultOutboxFailed,
  markVaultOutboxSynced,
} from '@/data/sqlite/knowledgeRepositories';
import { getSupabaseClient } from '@/data/supabase/client';
import { getCurrentAuthUser } from '@/features/rooms/roomsService';

export interface VaultSyncResult {
  mode: 'guest_local' | 'offline' | 'synced' | 'partial';
  pushedCount: number;
  failedCount: number;
  remainingCount: number;
}

/**
 * Syncs queued Knowledge Vault, What We Learned, and Flashcard mutations to Supabase
 * when authenticated and online. Never modifies or removes guest-mode local records.
 */
export async function syncVaultOutbox(): Promise<VaultSyncResult> {
  const client = getSupabaseClient();
  const pending = await listPendingVaultOutboxOps();
  if (!client) {
    return {
      mode: 'guest_local',
      pushedCount: 0,
      failedCount: 0,
      remainingCount: pending.length,
    };
  }

  const user = await getCurrentAuthUser();
  if (!user) {
    return {
      mode: 'guest_local',
      pushedCount: 0,
      failedCount: 0,
      remainingCount: pending.length,
    };
  }

  let pushed = 0;
  let failed = 0;

  for (const op of pending) {
    try {
      const table =
        op.entityType === 'knowledge_item'
          ? 'knowledge_items'
          : op.entityType === 'learning_recap'
            ? 'learning_recaps'
            : 'flashcards';

      if (op.operation === 'delete') {
        const { error } = await client
          .from(table)
          .delete()
          .eq('id', op.entityId)
          .eq('owner_id', user.id);
        if (error) throw new Error(error.message);
      } else {
        const payload = JSON.parse(op.payloadJson) as Record<string, unknown>;
        const { error } = await client.from(table).upsert({
          ...payload,
          owner_id: user.id,
        });
        if (error) throw new Error(error.message);
      }

      await markVaultOutboxSynced(op.id);
      pushed += 1;
    } catch (err: unknown) {
      failed += 1;
      await markVaultOutboxFailed(
        op.id,
        op.retryCount + 1,
        err instanceof Error ? err.message : 'Sync failed'
      );
    }
  }

  return {
    mode: failed === 0 ? 'synced' : pushed > 0 ? 'partial' : 'offline',
    pushedCount: pushed,
    failedCount: failed,
    remainingCount: failed,
  };
}
