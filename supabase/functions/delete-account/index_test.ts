// Deno tests for supabase/functions/delete-account/index.ts
// Run via: deno test --allow-net --allow-env supabase/functions/delete-account/index_test.ts

import {
  handleDeleteAccountWithDeps,
  type DeleteAccountDeps,
} from './index.ts';

function assertEquals(actual: unknown, expected: unknown, msg?: string): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${msg ?? 'Assertion failed'}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function makeDeps(overrides: Partial<DeleteAccountDeps> = {}): DeleteAccountDeps {
  return {
    getUserFromJwt: async () => ({ userId: 'user-auth-1' }),
    deleteOwnedRooms: async () => ({ error: null }),
    getStorageBucket: () => ({
      list: async () => ({ data: [], error: null }),
      remove: async () => ({ error: null }),
    }),
    deleteAuthUser: async () => ({ ok: true }),
    ...overrides,
  };
}

Deno.test('rejects missing bearer token with 401', async () => {
  const req = new Request('https://example.com/delete-account', {
    method: 'POST',
    body: JSON.stringify({ confirm: 'DELETE_MY_ACCOUNT' }),
  });
  const res = await handleDeleteAccountWithDeps(req, makeDeps());
  assertEquals(res.status, 401);
});

Deno.test('rejects missing confirmation phrase with 400', async () => {
  const req = new Request('https://example.com/delete-account', {
    method: 'POST',
    headers: { Authorization: 'Bearer valid-jwt' },
    body: JSON.stringify({ confirm: 'nope' }),
  });
  const res = await handleDeleteAccountWithDeps(req, makeDeps());
  assertEquals(res.status, 400);
});

Deno.test('ignores spoofed body.user_id and deletes only authenticated user', async () => {
  let deletedId = '';
  const req = new Request('https://example.com/delete-account', {
    method: 'POST',
    headers: { Authorization: 'Bearer valid-jwt' },
    body: JSON.stringify({ confirm: 'DELETE_MY_ACCOUNT', user_id: 'victim-user-999' }),
  });
  const res = await handleDeleteAccountWithDeps(
    req,
    makeDeps({
      deleteAuthUser: async (uid) => {
        deletedId = uid;
        return { ok: true };
      },
    })
  );
  assertEquals(res.status, 200);
  assertEquals(deletedId, 'user-auth-1');
});

Deno.test('returns 500 when owned room deletion fails and does not delete auth user', async () => {
  let authDeleted = false;
  const req = new Request('https://example.com/delete-account', {
    method: 'POST',
    headers: { Authorization: 'Bearer valid-jwt' },
    body: JSON.stringify({ confirm: 'DELETE_MY_ACCOUNT' }),
  });
  const res = await handleDeleteAccountWithDeps(
    req,
    makeDeps({
      deleteOwnedRooms: async () => ({ error: 'db locked' }),
      deleteAuthUser: async () => {
        authDeleted = true;
        return { ok: true };
      },
    })
  );
  assertEquals(res.status, 500);
  assertEquals(authDeleted, false);
});

Deno.test('returns 200 alreadyDeleted on idempotent retry', async () => {
  const req = new Request('https://example.com/delete-account', {
    method: 'POST',
    headers: { Authorization: 'Bearer valid-jwt' },
    body: JSON.stringify({ confirm: 'DELETE_MY_ACCOUNT' }),
  });
  const res = await handleDeleteAccountWithDeps(
    req,
    makeDeps({
      deleteAuthUser: async () => ({ ok: true, alreadyDeleted: true }),
    })
  );
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body, { deleted: true, alreadyDeleted: true });
});
