// Iqra — Authenticated Server-Side Account Deletion Edge Function (Hardened)
// Deploy via: supabase functions deploy delete-account
// Required server-only env vars (NEVER expose in client code):
//   SUPABASE_URL
//   SUPABASE_ANON_KEY
//   SUPABASE_SERVICE_ROLE_KEY
//
// SECURITY INVARIANTS:
//   1. Verifies caller JWT via userClient.auth.getUser() — rejects missing/invalid JWT (401).
//   2. Requires explicit body confirmation { confirm: "DELETE_MY_ACCOUNT" } (400).
//   3. Deletes ONLY the authenticated caller's user.id — ignores any client-supplied user_id.
//   4. Deletes owned rooms explicitly and fails (500) if deletion fails (never reports fake success).
//   5. Paginates & recurses Storage cleanup under `<user_id>/` prefix.
//   6. Idempotent retry: returns 200 `{ deleted: true, alreadyDeleted: true }` if auth user is already gone.
//   7. Never logs email, JWT, API keys, notes, or book contents.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

export interface StorageBucketApi {
  list(
    prefix: string,
    opts?: { limit?: number; offset?: number }
  ): Promise<{ data: { name: string; id: string | null }[] | null; error: { message: string } | null }>;
  remove(paths: string[]): Promise<{ error: { message: string } | null }>;
}

export interface DeleteAccountDeps {
  getUserFromJwt: (bearer: string) => Promise<{ userId: string } | null>;
  deleteOwnedRooms: (userId: string) => Promise<{ error: string | null }>;
  getStorageBucket: (bucket: string) => StorageBucketApi;
  deleteAuthUser: (
    userId: string
  ) => Promise<{ ok: true; alreadyDeleted?: boolean } | { ok: false; error: string }>;
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/json',
};

const REQUIRED_CONFIRM_PHRASE = 'DELETE_MY_ACCOUNT';
const MANAGED_BUCKETS = ['private-books', 'voice-recordings'] as const;

export async function removeUserStorageRecursively(
  bucketApi: StorageBucketApi,
  prefix: string
): Promise<{ ok: true; removedCount: number } | { ok: false; error: string }> {
  const pageSize = 100;
  let offset = 0;
  let removedCount = 0;

  while (true) {
    const { data, error } = await bucketApi.list(prefix, { limit: pageSize, offset });
    if (error) {
      if (/not found/i.test(error.message)) {
        return { ok: true, removedCount };
      }
      return { ok: false, error: error.message };
    }
    if (!data || data.length === 0) {
      break;
    }

    const filesToDelete: string[] = [];
    for (const item of data) {
      const fullPath = `${prefix}/${item.name}`;
      if (item.id === null) {
        // Folder entry -> recurse
        const nested = await removeUserStorageRecursively(bucketApi, fullPath);
        if (!nested.ok) return nested;
        removedCount += nested.removedCount;
      } else {
        filesToDelete.push(fullPath);
      }
    }

    if (filesToDelete.length > 0) {
      const { error: rmErr } = await bucketApi.remove(filesToDelete);
      if (rmErr) {
        return { ok: false, error: rmErr.message };
      }
      removedCount += filesToDelete.length;
    }

    if (data.length < pageSize) {
      break;
    }
    offset += pageSize;
  }

  return { ok: true, removedCount };
}

export async function handleDeleteAccountWithDeps(
  req: Request,
  deps: DeleteAccountDeps
): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed.' }), {
      status: 405,
      headers: CORS_HEADERS,
    });
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ') || authHeader.length <= 7) {
    return new Response(
      JSON.stringify({ error: 'Missing or invalid authorization bearer token.' }),
      { status: 401, headers: CORS_HEADERS }
    );
  }

  let body: { confirm?: unknown; user_id?: unknown } = {};
  try {
    body = (await req.json()) as { confirm?: unknown; user_id?: unknown };
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON request body.' }), {
      status: 400,
      headers: CORS_HEADERS,
    });
  }

  if (body.confirm !== REQUIRED_CONFIRM_PHRASE) {
    return new Response(
      JSON.stringify({
        error: `Explicit confirmation required: pass { "confirm": "${REQUIRED_CONFIRM_PHRASE}" }.`,
      }),
      { status: 400, headers: CORS_HEADERS }
    );
  }

  const identity = await deps.getUserFromJwt(authHeader);
  if (!identity?.userId) {
    return new Response(
      JSON.stringify({ error: 'Authentication failed or token expired.' }),
      { status: 401, headers: CORS_HEADERS }
    );
  }

  // Strictly ignore any client-supplied body.user_id to prevent cross-account deletion
  const targetUserId = identity.userId;

  // 1. Delete owned rooms explicitly — abort on error (never report fake success)
  const roomsRes = await deps.deleteOwnedRooms(targetUserId);
  if (roomsRes.error) {
    return new Response(
      JSON.stringify({ error: 'Failed to remove owned reading rooms. Retry safely.' }),
      { status: 500, headers: CORS_HEADERS }
    );
  }

  // 2. Recursively clean paginated Storage objects under `<user_id>/`
  for (const bucket of MANAGED_BUCKETS) {
    const storageRes = await removeUserStorageRecursively(
      deps.getStorageBucket(bucket),
      targetUserId
    );
    if (!storageRes.ok) {
      return new Response(
        JSON.stringify({
          error: `Failed to clean private storage (${bucket}). Retry safely.`,
        }),
        { status: 500, headers: CORS_HEADERS }
      );
    }
  }

  // 3. Delete auth.users record (cascades owned tables via ON DELETE CASCADE; idempotent on 404)
  const authRes = await deps.deleteAuthUser(targetUserId);
  if (!authRes.ok) {
    return new Response(
      JSON.stringify({ error: 'Could not delete account record on server. Retry safely.' }),
      { status: 500, headers: CORS_HEADERS }
    );
  }

  return new Response(
    JSON.stringify({ deleted: true, alreadyDeleted: Boolean(authRes.alreadyDeleted) }),
    { status: 200, headers: CORS_HEADERS }
  );
}

export async function handleDeleteAccountRequest(
  req: Request,
  env: {
    supabaseUrl: string;
    supabaseAnonKey: string;
    supabaseServiceRoleKey: string;
  }
): Promise<Response> {
  if (!env.supabaseUrl || !env.supabaseAnonKey || !env.supabaseServiceRoleKey) {
    return new Response(
      JSON.stringify({ error: 'Server deletion service is not configured.' }),
      { status: 500, headers: CORS_HEADERS }
    );
  }

  const adminClient = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return handleDeleteAccountWithDeps(req, {
    async getUserFromJwt(authHeader) {
      const userClient = createClient(env.supabaseUrl, env.supabaseAnonKey, {
        global: { headers: { Authorization: authHeader } },
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data, error } = await userClient.auth.getUser();
      if (error || !data?.user?.id) return null;
      return { userId: data.user.id };
    },
    async deleteOwnedRooms(userId) {
      const { error } = await adminClient
        .from('reading_rooms')
        .delete()
        .eq('owner_id', userId);
      return { error: error?.message ?? null };
    },
    getStorageBucket(bucket) {
      return adminClient.storage.from(bucket) as unknown as StorageBucketApi;
    },
    async deleteAuthUser(userId) {
      const { error } = await adminClient.auth.admin.deleteUser(userId);
      if (error) {
        if (/not found/i.test(error.message) || (error as { status?: number }).status === 404) {
          return { ok: true, alreadyDeleted: true };
        }
        return { ok: false, error: error.message };
      }
      return { ok: true };
    },
  });
}

if (import.meta.main && typeof Deno !== 'undefined' && typeof Deno.serve === 'function') {
  Deno.serve((req: Request) =>
    handleDeleteAccountRequest(req, {
      supabaseUrl: Deno.env.get('SUPABASE_URL') ?? '',
      supabaseAnonKey: Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      supabaseServiceRoleKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    })
  );
}
