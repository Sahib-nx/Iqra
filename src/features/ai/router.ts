import { logDebug } from '@/core/logger';
import { perf } from '@/core/perf';
import { aiKeyStore } from '@/services/aiKeyStore';
import { generateWithGemini, type ProviderGenerateInput, type ProviderGenerateOutput } from './adapters/geminiAdapter';
import { generateWithNvidia } from './adapters/nvidiaAdapter';
import type { StreamPhase } from './adapters/sseTransport';
import {
  buildExplanationCacheKey,
  canCacheExplanation,
  DEFAULT_CACHE_TTL_MS,
  isCacheEntryFresh,
  type ExplanationCacheStore,
} from './cache';
import { getMaxOutputTokensForTask } from './modelRegistry';
import { buildExplainPrompt, PROMPT_VERSION } from './promptBuilder';
import { parseAndValidateExplanation } from './schemaValidator';
import {
  AiProviderError,
  type AiConversationTurn,
  type AiDetailLevel,
  type AiProviderId,
  type AiResponseResult,
  type AiSourceContext,
  type AiTargetLanguage,
  type AiTaskType,
  type AiUserSettings,
} from './types';

const DEFAULT_TIMEOUT_MS = 18_000;
const DEFAULT_QUOTA_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes
const RETRY_BASE_DELAY_MS = 450;

export interface AiRouterDependencies {
  getKey: (provider: AiProviderId) => Promise<string | null>;
  callGemini: (input: ProviderGenerateInput) => Promise<ProviderGenerateOutput>;
  callNvidia: (input: ProviderGenerateInput) => Promise<ProviderGenerateOutput>;
  cache?: ExplanationCacheStore;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  timeoutMs?: number;
}

export interface ExplainRequest {
  requestId: string;
  task: AiTaskType;
  context: AiSourceContext;
  language: AiTargetLanguage;
  detail: AiDetailLevel;
  settings: AiUserSettings;
  followUpQuestion?: string;
  history?: readonly AiConversationTurn[];
  /** Optional explicit provider override (e.g., user tapped "Switch provider") */
  preferredProvider?: AiProviderId;
  /** Skip reading cache when user explicitly asks to retry / regenerate */
  bypassCache?: boolean;
  signal?: AbortSignal;
  onPhase?: (phase: StreamPhase, provider: AiProviderId) => void;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(
        new AiProviderError({
          kind: 'cancelled',
          provider: 'gemini',
          message: 'Request cancelled.',
        })
      );
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(
        new AiProviderError({
          kind: 'cancelled',
          provider: 'gemini',
          message: 'Request cancelled.',
        })
      );
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function backoffWithJitter(attempt: number): number {
  const base = RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
  const jitter = Math.floor(Math.random() * 200);
  return base + jitter;
}

function isRetryableTransientError(err: AiProviderError): boolean {
  return err.kind === 'server_error' || err.kind === 'timeout';
}

export interface AiRouter {
  explain(req: ExplainRequest): Promise<AiResponseResult>;
  isProviderCoolingDown(provider: AiProviderId): boolean;
  getCooldownRemainingMs(provider: AiProviderId): number;
  clearCooldowns(): void;
  invalidateActiveRequest(requestId: string): boolean;
}

/**
 * Rule-based AI router implementing Spec §7.2 failover matrix:
 * - Gemini is primary; NVIDIA is strictly optional (Gemini alone MUST work).
 * - no_key: explain setup clearly; never block reading/notes.
 * - 429 / quota: temporary cooldown window; fallback to NVIDIA if configured & enabled.
 * - 401 / invalid_key: NO silent fallback unless `settings.allowFallbackOnInvalidKey === true`.
 * - 400 / invalid_request: NEVER blindly retry on another provider.
 * - 5xx / timeout: 1 bounded retry with exponential backoff + jitter, then fallback if eligible.
 * - Cancellation & request ID superseding: late stale responses are discarded cleanly.
 * - Cache: stores ONLY complete, schema-validated responses (never partial/malformed/failed).
 */
export function createAiRouter(overrides?: Partial<AiRouterDependencies>): AiRouter {
  const deps: AiRouterDependencies = {
    getKey: overrides?.getKey ?? ((provider) => aiKeyStore.getKey(provider)),
    callGemini: overrides?.callGemini ?? generateWithGemini,
    callNvidia: overrides?.callNvidia ?? generateWithNvidia,
    cache: overrides?.cache,
    now: overrides?.now ?? (() => Date.now()),
    sleep: overrides?.sleep ?? defaultSleep,
    timeoutMs: overrides?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  };

  const cooldownUntil = new Map<AiProviderId, number>();
  let latestRequestId: string | null = null;

  function isCoolingDown(provider: AiProviderId): boolean {
    const until = cooldownUntil.get(provider);
    if (!until) return false;
    if (deps.now!() >= until) {
      cooldownUntil.delete(provider);
      return false;
    }
    return true;
  }

  function markCooldown(provider: AiProviderId, retryAfterMs: number | null): void {
    const duration =
      retryAfterMs && retryAfterMs > 0 ? retryAfterMs : DEFAULT_QUOTA_COOLDOWN_MS;
    cooldownUntil.set(provider, deps.now!() + duration);
  }

  function ensureNotStaleOrAborted(
    requestId: string,
    provider: AiProviderId,
    signal?: AbortSignal
  ): void {
    if (signal?.aborted || latestRequestId !== requestId) {
      throw new AiProviderError({
        kind: 'cancelled',
        provider,
        message: 'Request superseded or cancelled.',
      });
    }
  }

  async function invokeProviderWithBoundedRetry(params: {
    requestId: string;
    provider: AiProviderId;
    apiKey: string;
    model: string;
    prompt: ReturnType<typeof buildExplainPrompt>;
    maxOutputTokens: number;
    signal?: AbortSignal;
    onPhase?: (phase: StreamPhase, provider: AiProviderId) => void;
    allowSingleRetry: boolean;
  }): Promise<ProviderGenerateOutput> {
    const callFn = params.provider === 'gemini' ? deps.callGemini : deps.callNvidia;
    const maxAttempts = params.allowSingleRetry ? 2 : 1;
    let lastError: AiProviderError | null = null;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      ensureNotStaleOrAborted(params.requestId, params.provider, params.signal);
      try {
        const output = await callFn({
          apiKey: params.apiKey,
          model: params.model,
          prompt: params.prompt,
          maxOutputTokens: params.maxOutputTokens,
          timeoutMs: deps.timeoutMs!,
          signal: params.signal,
          onPhase: (phase) => {
            if (latestRequestId === params.requestId) {
              params.onPhase?.(phase, params.provider);
            }
          },
          onFirstToken: (ttftMs) => {
            if (latestRequestId === params.requestId) {
              perf.recordDuration('ai_ttft', ttftMs, params.provider);
            }
          },
        });
        ensureNotStaleOrAborted(params.requestId, params.provider, params.signal);
        return output;
      } catch (err: unknown) {
        const providerErr =
          err instanceof AiProviderError
            ? err
            : new AiProviderError({
                kind: 'network_error',
                provider: params.provider,
                message: 'Network request failed.',
              });

        if (providerErr.kind === 'cancelled' || params.signal?.aborted) {
          throw providerErr;
        }

        lastError = providerErr;
        if (attempt === 0 && params.allowSingleRetry && isRetryableTransientError(providerErr)) {
          await deps.sleep!(backoffWithJitter(attempt), params.signal);
          continue;
        }
        throw providerErr;
      }
    }

    throw (
      lastError ??
      new AiProviderError({
        kind: 'provider_unavailable',
        provider: params.provider,
        message: 'Provider unavailable.',
      })
    );
  }

  return {
    isProviderCoolingDown: isCoolingDown,

    getCooldownRemainingMs(provider: AiProviderId): number {
      const until = cooldownUntil.get(provider);
      if (!until) return 0;
      const remaining = until - deps.now!();
      return remaining > 0 ? remaining : 0;
    },

    clearCooldowns(): void {
      cooldownUntil.clear();
    },

    invalidateActiveRequest(requestId: string): boolean {
      if (latestRequestId === requestId) {
        latestRequestId = null;
        return true;
      }
      return false;
    },

    async explain(req: ExplainRequest): Promise<AiResponseResult> {
      const startedAt = deps.now!();
      latestRequestId = req.requestId;

      const primary: AiProviderId = req.preferredProvider ?? 'gemini';
      const secondary: AiProviderId = primary === 'gemini' ? 'nvidia' : 'gemini';

      const modelFor = (p: AiProviderId): string =>
        p === 'gemini' ? req.settings.geminiModel : req.settings.nvidiaModel;
      const enabledFor = (p: AiProviderId): boolean =>
        p === 'gemini' ? req.settings.geminiEnabled : req.settings.nvidiaEnabled;

      const primaryKey = enabledFor(primary) ? await deps.getKey(primary) : null;
      const secondaryKey = enabledFor(secondary) ? await deps.getKey(secondary) : null;

      // Spec §7.2: no key configured at all
      if (!primaryKey && !secondaryKey) {
        throw new AiProviderError({
          kind: 'no_key',
          provider: primary,
          message:
            'No AI API key is configured. Add your Gemini API key (and optional NVIDIA key) in Settings. Reading and notes continue to work offline.',
        });
      }

      // Check local cache ONLY for standalone passage explanations (not follow-ups)
      const shouldUseCache =
        req.task === 'explain_selection' && !req.bypassCache && Boolean(deps.cache);
      const cacheKeyFor = (p: AiProviderId): string =>
        buildExplanationCacheKey({
          context: req.context,
          language: req.language,
          detail: req.detail,
          model: modelFor(p),
          promptVersion: PROMPT_VERSION,
        });

      if (shouldUseCache && deps.cache) {
        for (const candidate of [primary, secondary]) {
          if (!enabledFor(candidate)) continue;
          const cached = await deps.cache.get(cacheKeyFor(candidate));
          if (cached && isCacheEntryFresh(cached, deps.now!()) && canCacheExplanation(cached.explanation)) {
            ensureNotStaleOrAborted(req.requestId, candidate, req.signal);
            return {
              data: cached.explanation,
              provider: cached.provider,
              model: cached.model,
              promptVersion: cached.promptVersion,
              fromCache: true,
              usedFallback: false,
              fallbackReason: null,
              latencyMs: Math.max(0, deps.now!() - startedAt),
              timeToFirstTokenMs: null,
            };
          }
        }
      }

      const prompt = buildExplainPrompt({
        task: req.task,
        context: req.context,
        language: req.language,
        detail: req.detail,
        followUpQuestion: req.followUpQuestion,
        history: req.history,
      });
      const maxOutputTokens = getMaxOutputTokensForTask(req.task, req.detail);

      const attemptProvider = async (
        provider: AiProviderId,
        apiKey: string,
        allowSingleRetry: boolean,
        usedFallback: boolean,
        fallbackReason: string | null
      ): Promise<AiResponseResult> => {
        const model = modelFor(provider);
        const rawOutput = await invokeProviderWithBoundedRetry({
          requestId: req.requestId,
          provider,
          apiKey,
          model,
          prompt,
          maxOutputTokens,
          signal: req.signal,
          onPhase: req.onPhase,
          allowSingleRetry,
        });

        // Parse & strictly validate — also enforces downgrading AI "verified" -> "unverified"
        const validated = parseAndValidateExplanation(rawOutput.rawText, provider);
        ensureNotStaleOrAborted(req.requestId, provider, req.signal);

        const totalLatencyMs = Math.max(0, deps.now!() - startedAt);
        perf.recordDuration('ai_total_latency', totalLatencyMs, provider);
        logDebug('AI', 'Explanation completed', {
          provider,
          model: rawOutput.model,
          latencyMs: totalLatencyMs,
          usedFallback,
        });

        // Cache ONLY complete, validated explanations (never partial/failed/malformed)
        if (
          req.task === 'explain_selection' &&
          deps.cache &&
          canCacheExplanation(validated.data)
        ) {
          const nowMs = deps.now!();
          await deps.cache.set({
            cacheKey: cacheKeyFor(provider),
            provider,
            model: rawOutput.model,
            promptVersion: prompt.promptVersion,
            language: req.language,
            detail: req.detail,
            explanation: validated.data,
            createdAt: new Date(nowMs).toISOString(),
            expiresAt: new Date(nowMs + DEFAULT_CACHE_TTL_MS).toISOString(),
          });
        }

        return {
          data: validated.data,
          provider,
          model: rawOutput.model,
          promptVersion: prompt.promptVersion,
          fromCache: false,
          usedFallback,
          fallbackReason,
          latencyMs: totalLatencyMs,
          timeToFirstTokenMs: rawOutput.timeToFirstTokenMs,
        };
      };

      // If primary key is missing OR primary is in quota cooldown, jump straight to secondary when eligible
      if (!primaryKey || isCoolingDown(primary)) {
        if (secondaryKey && !isCoolingDown(secondary)) {
          const reason = !primaryKey
            ? `${primary === 'gemini' ? 'Gemini' : 'NVIDIA'} is not configured`
            : `${primary === 'gemini' ? 'Gemini' : 'NVIDIA'} is temporarily rate-limited`;
          return attemptProvider(secondary, secondaryKey, true, true, reason);
        }
        throw new AiProviderError({
          kind: !primaryKey ? 'no_key' : 'quota_exhausted',
          provider: primary,
          message: !primaryKey
            ? `No API key configured for ${primary === 'gemini' ? 'Gemini' : 'NVIDIA'}.`
            : `${primary === 'gemini' ? 'Gemini' : 'NVIDIA'} quota is temporarily paused. Please wait a moment and retry.`,
        });
      }

      try {
        return await attemptProvider(primary, primaryKey, true, false, null);
      } catch (err: unknown) {
        const primaryErr =
          err instanceof AiProviderError
            ? err
            : new AiProviderError({
                kind: 'network_error',
                provider: primary,
                message: 'Request failed.',
              });

        if (primaryErr.kind === 'cancelled') {
          throw primaryErr;
        }

        logDebug('AI', 'Primary provider error', {
          provider: primary,
          model: modelFor(primary),
          kind: primaryErr.kind,
          statusCode: primaryErr.statusCode,
        });

        // Spec §7.2: 400 invalid_request -> NEVER blindly retry another provider
        if (primaryErr.kind === 'invalid_request') {
          throw primaryErr;
        }

        // Spec §7.2: 429 quota_exhausted -> mark temporary cooldown window
        if (primaryErr.kind === 'quota_exhausted') {
          markCooldown(primary, primaryErr.retryAfterMs);
        }

        // Spec §7.2: 401 invalid_key -> NO silent fallback unless user explicitly opted in
        const canFallbackOnAuth =
          primaryErr.kind !== 'invalid_key' || req.settings.allowFallbackOnInvalidKey;

        const eligibleFallback =
          canFallbackOnAuth &&
          Boolean(secondaryKey) &&
          !isCoolingDown(secondary) &&
          (primaryErr.kind === 'quota_exhausted' ||
            primaryErr.kind === 'server_error' ||
            primaryErr.kind === 'timeout' ||
            primaryErr.kind === 'malformed_output' ||
            (primaryErr.kind === 'invalid_key' && req.settings.allowFallbackOnInvalidKey));

        if (eligibleFallback && secondaryKey) {
          const primaryLabel = primary === 'gemini' ? 'Gemini' : 'NVIDIA';
          const secondaryLabel = secondary === 'gemini' ? 'Gemini' : 'NVIDIA';
          const reasonMap: Record<string, string> = {
            quota_exhausted: `${primaryLabel} quota reached — answered via ${secondaryLabel}`,
            server_error: `${primaryLabel} unavailable — answered via ${secondaryLabel}`,
            timeout: `${primaryLabel} timed out — answered via ${secondaryLabel}`,
            malformed_output: `${primaryLabel} response was incomplete — answered via ${secondaryLabel}`,
            invalid_key: `${primaryLabel} key rejected (fallback opt-in enabled) — answered via ${secondaryLabel}`,
          };
          const reason = reasonMap[primaryErr.kind] ?? `Answered via ${secondaryLabel}`;
          return attemptProvider(secondary, secondaryKey, false, true, reason);
        }

        throw primaryErr;
      }
    },
  };
}
