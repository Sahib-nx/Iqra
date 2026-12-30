import * as Crypto from 'expo-crypto';

/**
 * Generates an unguessable, URL-safe invite code and hashes it via SHA-256.
 * SECURITY INVARIANT: Plaintext invite codes are shown ONCE to the room owner
 * and NEVER persisted to Postgres (only `token_hash` is sent/stored).
 */

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // omits 0/O/1/I for readability

export function normalizeInviteCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').trim();
}

export function formatInviteCode(raw: string): string {
  const clean = normalizeInviteCode(raw);
  const groups: string[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    groups.push(clean.slice(i, i + 4));
  }
  return groups.join('-');
}

export async function generateInviteCodeAndHash(): Promise<{
  code: string;
  tokenHash: string;
}> {
  const bytes = await Crypto.getRandomBytesAsync(16); // 128-bit entropy (formatted as 16 chars / 4 groups)
  let raw = '';
  for (let i = 0; i < bytes.length; i += 1) {
    raw += ALPHABET[bytes[i]! % ALPHABET.length];
  }
  const code = formatInviteCode(raw);
  const tokenHash = await hashInviteCode(code);
  return { code, tokenHash };
}

export async function hashInviteCode(rawCode: string): Promise<string> {
  const normalized = normalizeInviteCode(rawCode);
  if (normalized.length < 8) {
    throw new Error('Invite code is too short.');
  }
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, normalized);
}

export function buildInviteDeepLink(code: string): string {
  return `iqra://rooms?code=${encodeURIComponent(formatInviteCode(code))}`;
}

export function extractInviteCodeFromInput(input: string): string {
  const trimmed = input.trim();
  const match = trimmed.match(/[?&]code=([^&]+)/i);
  if (match?.[1]) {
    try {
      return normalizeInviteCode(decodeURIComponent(match[1]));
    } catch {
      return normalizeInviteCode(match[1]);
    }
  }
  return normalizeInviteCode(trimmed);
}

export function isInviteActive(params: {
  expiresAt: string;
  revokedAt: string | null;
  useCount: number;
  maxUses: number;
  nowMs?: number;
}): boolean {
  if (params.revokedAt) return false;
  if (params.useCount >= params.maxUses) return false;
  const expMs = Date.parse(params.expiresAt);
  if (!Number.isFinite(expMs)) return false;
  return expMs > (params.nowMs ?? Date.now());
}
