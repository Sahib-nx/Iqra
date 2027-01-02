import { logDebug } from '@/core/logger';
import { perf } from '@/core/perf';
import { aiKeyStore } from '@/services/aiKeyStore';
import {
  generateWithGemini,
  type InlineMediaPart,
  type ProviderGenerateInput,
  type ProviderGenerateOutput,
} from './adapters/geminiAdapter';
import { generateWithNvidia, NVIDIA_TOTAL_TIMEOUT_MS } from './adapters/nvidiaAdapter';
import type { StreamPhase } from './adapters/sseTransport';
import {
  buildExplanationCacheKey,
  canCacheExplanation,
  DEFAULT_CACHE_OWNER_ID,
  DEFAULT_CACHE_TTL_MS,
  isCacheEntryFresh,
  type ExplanationCacheStore,
} from './cache';
import {
  getMaxOutputTokensForTask,
  modelSupportsModality,
  type AiModality,
} from './modelRegistry';
import {
  buildExplainPrompt,
  buildReadingQuestionPrompt,
  PROMPT_VERSION,
} from './promptBuilder';
import {
  parseAndValidateExplanation,
  parseAndValidateReadingQuestion,
} from './schemaValidator';
import {
  AiProviderError,
  type AiConversationTurn,
  type AiDetailLevel,
  type AiProviderId,
  type AiQuestionContext,
  type AiQuestionResponseResult,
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
  /** Resolves the active user/guest ID to isolate cached explanations across accounts. */
  getOwnerId?: () => Promise<string>;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  timeoutMs?: number;
}

export interface ExplainRequest {
  requestId: string;
  /** Optional superseding scope key (defaults to 'explain'). Unrelated scopes never cancel each other. */
  scopeKey?: string;
  /** Optional explicit cache owner ID (overrides deps.getOwnerId). */
  ownerId?: string;
  task: AiTaskType;
  context: AiSourceContext;
  language: AiTargetLanguage;
  detail: AiDetailLevel;
  settings: AiUserSettings;
  followUpQuestion?: string;
  history?: readonly AiConversationTurn[];
  contextSummary?: string;
  /** Optional explicit provider override (e.g., user tapped "Switch provider") */
  preferredProvider?: AiProviderId;
  /** Skip reading cache when user explicitly asks to retry / regenerate */
  bypassCache?: boolean;
  /** Enable progressive SSE streaming where supported (explanations & follow-ups) */
  enableStreaming?: boolean;
  signal?: AbortSignal;
  onPhase?: (phase: StreamPhase, provider: AiProviderId) => void;
  onStreamDelta?: (deltaText: string, totalChars: number, provider: AiProviderId) => void;
}

export interface AiTaskRequest {
  requestId: string;
  /** Optional superseding scope key (defaults to taskName). Unrelated scopes never cancel each other. */
  scopeKey?: string;
  taskName: string;
  modality: AiModality;
  systemPrompt: string;
  userPrompt: string;
  inlineMedia?: InlineMediaPart;
  maxOutputTokens: number;
  timeoutMs?: number;
  /** Default true for structured JSON tasks; set false for plain-text chat responses */
  expectJson?: boolean;
  settings: AiUserSettings;
  preferredProvider?: AiProviderId;
  enableStreaming?: boolean;
  signal?: AbortSignal;
  onPhase?: (phase: StreamPhase, provider: AiProviderId) => void;
  onStreamDelta?: (deltaText: string, totalChars: number, provider: AiProviderId) => void;
}

export interface AiTaskResult {
  rawText: string;
  provider: AiProviderId;
  model: string;
  usedFallback: boolean;
  fallbackReason: string | null;
  latencyMs: number;
  timeToFirstTokenMs: number | null;
  streamed: boolean;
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
  return (
    err.kind === 'server_error' ||
    err.kind === 'timeout' ||
    err.kind === 'network_error'
  );
}

export interface ReadingQuestionRequest {
  requestId: string;
  scopeKey?: string;
  question: string;
  context: AiQuestionContext;
  language: AiTargetLanguage;
  detail: AiDetailLevel;
  settings: AiUserSettings;
  history?: readonly AiConversationTurn[];
  contextSummary?: string;
  preferredProvider?: AiProviderId;
  enableStreaming?: boolean;
  signal?: AbortSignal;
  onPhase?: (phase: StreamPhase, provider: AiProviderId) => void;
  onStreamDelta?: (deltaText: string, totalChars: number, provider: AiProviderId) => void;
}

export interface AiRouter {
  explain(req: ExplainRequest): Promise<AiResponseResult>;
  answerReadingQuestion(req: ReadingQuestionRequest): Promise<AiQuestionResponseResult>;
  executeTask(req: AiTaskRequest): Promise<AiTaskResult>;
  isProviderCoolingDown(provider: AiProviderId): boolean;
  getCooldownRemainingMs(provider: AiProviderId): number;
  clearCooldowns(): void;
  invalidateActiveRequest(requestId: string, scopeKey?: string): boolean;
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
    getOwnerId: overrides?.getOwnerId ?? (async () => DEFAULT_CACHE_OWNER_ID),
    now: overrides?.now ?? (() => Date.now()),
    sleep: overrides?.sleep ?? defaultSleep,
    timeoutMs: overrides?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  };

  const cooldownUntil = new Map<AiProviderId, number>();
  // Track latest request ID per logical scope so unrelated features (e.g. OCR vs ExplainSheet vs Voice)
  // never falsely cancel or supersede each other on the shared singleton router.
  const latestRequestIdByScope = new Map<string, string>();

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
    scopeKey: string,
    requestId: string,
    provider: AiProviderId,
    signal?: AbortSignal
  ): void {
    if (signal?.aborted || latestRequestIdByScope.get(scopeKey) !== requestId) {
      throw new AiProviderError({
        kind: 'cancelled',
        provider,
        message: 'Request superseded or cancelled.',
      });
    }
  }

  async function invokeProviderWithBoundedRetry(params: {
    scopeKey: string;
    requestId: string;
    provider: AiProviderId;
    apiKey: string;
    model: string;
    prompt: ReturnType<typeof buildExplainPrompt>;
    maxOutputTokens: number;
    timeoutMs?: number;
    inlineMedia?: InlineMediaPart;
    enableStreaming?: boolean;
    expectJson?: boolean;
    signal?: AbortSignal;
    onPhase?: (phase: StreamPhase, provider: AiProviderId) => void;
    onStreamDelta?: (deltaText: string, totalChars: number, provider: AiProviderId) => void;
    allowSingleRetry: boolean;
  }): Promise<{ output: ProviderGenerateOutput; receivedStreamChunk: boolean }> {
    const callFn = params.provider === 'gemini' ? deps.callGemini : deps.callNvidia;
    const maxAttempts = params.allowSingleRetry ? 2 : 1;
    let lastError: AiProviderError | null = null;
    let receivedStreamChunk = false;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      ensureNotStaleOrAborted(params.scopeKey, params.requestId, params.provider, params.signal);
      const effectiveTimeoutMs =
        params.timeoutMs ??
        (params.provider === 'nvidia'
          ? Math.max(deps.timeoutMs!, NVIDIA_TOTAL_TIMEOUT_MS)
          : deps.timeoutMs!);
      try {
        const output = await callFn({
          apiKey: params.apiKey,
          model: params.model,
          prompt: params.prompt,
          maxOutputTokens: params.maxOutputTokens,
          timeoutMs: effectiveTimeoutMs,
          inlineMedia: params.inlineMedia,
          enableStreaming: params.enableStreaming,
          expectJson: params.expectJson,
          signal: params.signal,
          onPhase: (phase) => {
            if (phase === 'receiving') {
              receivedStreamChunk = true;
            }
            if (latestRequestIdByScope.get(params.scopeKey) === params.requestId) {
              params.onPhase?.(phase, params.provider);
            }
          },
          onFirstToken: (ttftMs) => {
            if (latestRequestIdByScope.get(params.scopeKey) === params.requestId) {
              perf.recordDuration('ai_ttft', ttftMs, params.provider);
            }
          },
          onStreamDelta: (delta, total) => {
            receivedStreamChunk = true;
            if (latestRequestIdByScope.get(params.scopeKey) === params.requestId) {
              params.onStreamDelta?.(delta, total, params.provider);
            }
          },
        });
        ensureNotStaleOrAborted(params.scopeKey, params.requestId, params.provider, params.signal);
        return { output, receivedStreamChunk };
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
        // Never duplicate/retry automatically if streaming already started delivering tokens.
        // Also avoid waiting through a second 18s+ timeout when NVIDIA already stalled on
        // first content / reasoning-only so failover to Gemini stays responsive.
        const skipSlowNvidiaTimeoutRetry =
          params.provider === 'nvidia' && providerErr.kind === 'timeout';
        if (
          !receivedStreamChunk &&
          !skipSlowNvidiaTimeoutRetry &&
          attempt === 0 &&
          params.allowSingleRetry &&
          isRetryableTransientError(providerErr)
        ) {
          await deps.sleep!(backoffWithJitter(attempt), params.signal);
          continue;
        }
        if (receivedStreamChunk) {
          const tagged = Object.assign(providerErr, { streamedPartial: true });
          throw tagged;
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

    invalidateActiveRequest(requestId: string, scopeKey?: string): boolean {
      if (scopeKey) {
        if (latestRequestIdByScope.get(scopeKey) === requestId) {
          latestRequestIdByScope.delete(scopeKey);
          return true;
        }
        return false;
      }
      let removed = false;
      for (const [key, val] of latestRequestIdByScope.entries()) {
        if (val === requestId) {
          latestRequestIdByScope.delete(key);
          removed = true;
        }
      }
      return removed;
    },

    async executeTask(req: AiTaskRequest): Promise<AiTaskResult> {
      const startedAt = deps.now!();
      const scopeKey = req.scopeKey ?? req.taskName;
      latestRequestIdByScope.set(scopeKey, req.requestId);

      const primary: AiProviderId = req.preferredProvider ?? 'gemini';
      const secondary: AiProviderId = primary === 'gemini' ? 'nvidia' : 'gemini';

      const modelFor = (p: AiProviderId): string =>
        p === 'gemini' ? req.settings.geminiModel : req.settings.nvidiaModel;
      const enabledFor = (p: AiProviderId): boolean =>
        p === 'gemini' ? req.settings.geminiEnabled : req.settings.nvidiaEnabled;

      const primaryCompatible = modelSupportsModality(modelFor(primary), req.modality, primary);
      const secondaryCompatible = modelSupportsModality(
        modelFor(secondary),
        req.modality,
        secondary
      );

      const primaryKey =
        enabledFor(primary) && primaryCompatible ? await deps.getKey(primary) : null;
      const secondaryKey =
        enabledFor(secondary) && secondaryCompatible ? await deps.getKey(secondary) : null;

      if (!primaryKey && !secondaryKey) {
        if (!primaryCompatible && req.modality !== 'text') {
          throw new AiProviderError({
            kind: 'provider_unavailable',
            provider: primary,
            message: `No compatible ${req.modality} model is configured. Your input has been preserved — check Settings and retry.`,
          });
        }
        throw new AiProviderError({
          kind: 'no_key',
          provider: primary,
          message:
            req.modality === 'audio'
              ? 'Add your Gemini API key in Settings for voice transcription. NVIDIA fallback does not support Urdu audio.'
              : 'No compatible AI API key is configured. Add your Gemini API key (and optional NVIDIA key) in Settings. Reading and notes continue offline.',
        });
      }

      const prompt = {
        promptVersion: req.taskName,
        systemPrompt: req.systemPrompt,
        userPrompt: req.userPrompt,
      };

      const runOn = async (
        provider: AiProviderId,
        apiKey: string,
        allowSingleRetry: boolean,
        usedFallback: boolean,
        fallbackReason: string | null
      ): Promise<AiTaskResult> => {
        const { output: out } = await invokeProviderWithBoundedRetry({
          scopeKey,
          requestId: req.requestId,
          provider,
          apiKey,
          model: modelFor(provider),
          prompt,
          maxOutputTokens: req.maxOutputTokens,
          timeoutMs: req.timeoutMs,
          inlineMedia: req.inlineMedia,
          enableStreaming: req.enableStreaming,
          expectJson: req.expectJson,
          signal: req.signal,
          onPhase: req.onPhase,
          onStreamDelta: req.onStreamDelta,
          allowSingleRetry,
        });
        const latencyMs = Math.max(0, deps.now!() - startedAt);
        logDebug('AI', `${req.taskName} completed`, {
          provider,
          model: out.model,
          modality: req.modality,
          latencyMs,
          usedFallback,
        });
        return {
          rawText: out.rawText,
          provider,
          model: out.model,
          usedFallback,
          fallbackReason,
          latencyMs,
          timeToFirstTokenMs: out.timeToFirstTokenMs,
          streamed: out.streamed,
        };
      };

      if (!primaryKey || isCoolingDown(primary)) {
        if (secondaryKey && !isCoolingDown(secondary)) {
          const reason = !primaryKey
            ? `${primary === 'gemini' ? 'Gemini' : 'NVIDIA'} unavailable for ${req.modality}`
            : `${primary === 'gemini' ? 'Gemini' : 'NVIDIA'} quota paused`;
          return runOn(secondary, secondaryKey, true, true, reason);
        }
        throw new AiProviderError({
          kind: !primaryKey ? 'no_key' : 'quota_exhausted',
          provider: primary,
          message:
            req.modality === 'audio'
              ? 'Gemini quota is temporarily paused for audio transcription. Your recording/text is preserved — please wait and retry.'
              : 'All compatible AI providers are temporarily unavailable or quota-limited. Your input is preserved — please retry shortly.',
        });
      }

      try {
        return await runOn(primary, primaryKey, true, false, null);
      } catch (err: unknown) {
        const primaryErr =
          err instanceof AiProviderError
            ? err
            : new AiProviderError({
                kind: 'network_error',
                provider: primary,
                message: 'Request failed.',
              });

        if (primaryErr.kind === 'cancelled' || primaryErr.kind === 'invalid_request') {
          throw primaryErr;
        }

        // Spec §7.2: if the primary stream already started delivering partial output before
        // dropping, do NOT silently start a duplicate secondary request — surface retry/switch.
        if ((primaryErr as { streamedPartial?: boolean }).streamedPartial) {
          throw new AiProviderError({
            kind: primaryErr.kind,
            provider: primary,
            statusCode: primaryErr.statusCode,
            message: `${primary === 'gemini' ? 'Gemini' : 'NVIDIA'} stopped mid-stream (${primaryErr.kind.replace('_', ' ')}). Your state is preserved — tap Retry or Switch provider.`,
          });
        }

        if (primaryErr.kind === 'quota_exhausted') {
          markCooldown(primary, primaryErr.retryAfterMs);
        }

        logDebug('AI', `${req.taskName} primary error`, {
          provider: primary,
          model: modelFor(primary),
          modality: req.modality,
          kind: primaryErr.kind,
          statusCode: primaryErr.statusCode,
        });

        const canFallbackOnAuth =
          primaryErr.kind !== 'invalid_key' || req.settings.allowFallbackOnInvalidKey;

        const eligibleFallback =
          canFallbackOnAuth &&
          Boolean(secondaryKey) &&
          !isCoolingDown(secondary) &&
          (primaryErr.kind === 'quota_exhausted' ||
            primaryErr.kind === 'provider_unavailable' ||
            primaryErr.kind === 'server_error' ||
            primaryErr.kind === 'timeout' ||
            primaryErr.kind === 'network_error' ||
            primaryErr.kind === 'malformed_output' ||
            (primaryErr.kind === 'invalid_key' && req.settings.allowFallbackOnInvalidKey));

        if (eligibleFallback && secondaryKey) {
          const primaryLabel = primary === 'gemini' ? 'Gemini' : 'NVIDIA';
          const secondaryLabel = secondary === 'gemini' ? 'Gemini' : 'NVIDIA';
          try {
            return await runOn(
              secondary,
              secondaryKey,
              false,
              true,
              `${primaryLabel} ${primaryErr.kind.replace('_', ' ')} — switched to ${secondaryLabel}`
            );
          } catch (fbErr: unknown) {
            if (fbErr instanceof AiProviderError && fbErr.kind === 'cancelled') {
              throw fbErr;
            }
            const fbProviderErr =
              fbErr instanceof AiProviderError
                ? fbErr
                : new AiProviderError({
                    kind: 'provider_unavailable',
                    provider: secondary,
                    message: 'Fallback provider failed.',
                  });
            if (fbProviderErr.kind === 'quota_exhausted') {
              markCooldown(secondary, fbProviderErr.retryAfterMs);
            }
            throw new AiProviderError({
              kind: fbProviderErr.kind,
              provider: secondary,
              statusCode: fbProviderErr.statusCode,
              message:
                fbProviderErr.kind === 'malformed_output'
                  ? `Both ${primaryLabel} and ${secondaryLabel} failed (fallback returned invalid output). Your input is preserved — tap Retry.`
                  : `Both ${primaryLabel} and ${secondaryLabel} are unavailable (${fbProviderErr.kind.replace('_', ' ')}). Your input is preserved — tap Retry.`,
            });
          }
        }

        throw primaryErr;
      }
    },

    async explain(req: ExplainRequest): Promise<AiResponseResult> {
      const startedAt = deps.now!();
      const scopeKey = req.scopeKey ?? 'explain';
      latestRequestIdByScope.set(scopeKey, req.requestId);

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

      // Resolve active account owner so cached explanations can NEVER leak across accounts
      const resolvedOwnerId =
        (req.ownerId ?? (await deps.getOwnerId!().catch(() => DEFAULT_CACHE_OWNER_ID))).trim() ||
        DEFAULT_CACHE_OWNER_ID;

      // Check local cache ONLY for standalone passage explanations (not follow-ups)
      const shouldUseCache =
        req.task === 'explain_selection' && !req.bypassCache && Boolean(deps.cache);
      const cacheKeyFor = (p: AiProviderId): string =>
        buildExplanationCacheKey({
          ownerId: resolvedOwnerId,
          context: req.context,
          language: req.language,
          detail: req.detail,
          model: modelFor(p),
          promptVersion: PROMPT_VERSION,
        });

      if (shouldUseCache && deps.cache) {
        for (const candidate of [primary, secondary]) {
          if (!enabledFor(candidate)) continue;
          const cached = await deps.cache.get(cacheKeyFor(candidate), resolvedOwnerId);
          const ownerMatches =
            !cached?.ownerId || cached.ownerId === resolvedOwnerId;
          if (
            cached &&
            ownerMatches &&
            isCacheEntryFresh(cached, deps.now!()) &&
            canCacheExplanation(cached.explanation)
          ) {
            ensureNotStaleOrAborted(scopeKey, req.requestId, candidate, req.signal);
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
        contextSummary: req.contextSummary,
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
        const { output: rawOutput } = await invokeProviderWithBoundedRetry({
          scopeKey,
          requestId: req.requestId,
          provider,
          apiKey,
          model,
          prompt,
          maxOutputTokens,
          enableStreaming: req.enableStreaming,
          expectJson: true,
          signal: req.signal,
          onPhase: req.onPhase,
          onStreamDelta: req.onStreamDelta,
          allowSingleRetry,
        });

        // Parse & strictly validate — also enforces downgrading AI "verified" -> "unverified"
        const validated = parseAndValidateExplanation(rawOutput.rawText, provider);
        ensureNotStaleOrAborted(scopeKey, req.requestId, provider, req.signal);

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
            ownerId: resolvedOwnerId,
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

        // Spec §7.2: never launch a duplicate fallback request if primary already streamed partial text
        if ((primaryErr as { streamedPartial?: boolean }).streamedPartial) {
          throw new AiProviderError({
            kind: primaryErr.kind,
            provider: primary,
            statusCode: primaryErr.statusCode,
            message: `${primary === 'gemini' ? 'Gemini' : 'NVIDIA'} stopped mid-stream (${primaryErr.kind.replace('_', ' ')}). Tap Retry or Switch provider.`,
          });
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
          modelSupportsModality(modelFor(secondary), 'text', secondary) &&
          (primaryErr.kind === 'quota_exhausted' ||
            primaryErr.kind === 'provider_unavailable' ||
            primaryErr.kind === 'server_error' ||
            primaryErr.kind === 'timeout' ||
            primaryErr.kind === 'network_error' ||
            primaryErr.kind === 'malformed_output' ||
            (primaryErr.kind === 'invalid_key' && req.settings.allowFallbackOnInvalidKey));

        if (eligibleFallback && secondaryKey) {
          const primaryLabel = primary === 'gemini' ? 'Gemini' : 'NVIDIA';
          const secondaryLabel = secondary === 'gemini' ? 'Gemini' : 'NVIDIA';
          const reasonMap: Record<string, string> = {
            quota_exhausted: `${primaryLabel} quota reached — answered via ${secondaryLabel}`,
            provider_unavailable: `${primaryLabel} model unavailable — answered via ${secondaryLabel}`,
            server_error: `${primaryLabel} unavailable — answered via ${secondaryLabel}`,
            timeout: `${primaryLabel} timed out — answered via ${secondaryLabel}`,
            network_error: `${primaryLabel} network error — answered via ${secondaryLabel}`,
            malformed_output: `${primaryLabel} response was incomplete — answered via ${secondaryLabel}`,
            invalid_key: `${primaryLabel} key rejected (fallback opt-in enabled) — answered via ${secondaryLabel}`,
          };
          const reason = reasonMap[primaryErr.kind] ?? `Answered via ${secondaryLabel}`;
          try {
            return await attemptProvider(secondary, secondaryKey, false, true, reason);
          } catch (fbErr: unknown) {
            if (fbErr instanceof AiProviderError && fbErr.kind === 'cancelled') {
              throw fbErr;
            }
            const fbProviderErr =
              fbErr instanceof AiProviderError
                ? fbErr
                : new AiProviderError({
                    kind: 'provider_unavailable',
                    provider: secondary,
                    message: 'Fallback provider failed.',
                  });
            if (fbProviderErr.kind === 'quota_exhausted') {
              markCooldown(secondary, fbProviderErr.retryAfterMs);
            }
            throw new AiProviderError({
              kind: fbProviderErr.kind,
              provider: secondary,
              statusCode: fbProviderErr.statusCode,
              message:
                fbProviderErr.kind === 'malformed_output'
                  ? `Both ${primaryLabel} and ${secondaryLabel} failed (fallback returned invalid output). Your reading state is preserved — tap Retry.`
                  : `Both ${primaryLabel} and ${secondaryLabel} are unavailable (${fbProviderErr.kind.replace('_', ' ')}). Your reading state is preserved — tap Retry.`,
            });
          }
        }

        throw primaryErr;
      }
    },

    async answerReadingQuestion(req: ReadingQuestionRequest): Promise<AiQuestionResponseResult> {
      const startedAt = deps.now!();
      const scopeKey = req.scopeKey ?? 'reading_question';
      const prompt = buildReadingQuestionPrompt({
        question: req.question,
        context: req.context,
        language: req.language,
        detail: req.detail,
        history: req.history,
        contextSummary: req.contextSummary,
      });
      const maxOutputTokens = getMaxOutputTokensForTask('reading_followup', req.detail);

      const routed = await this.executeTask({
        requestId: req.requestId,
        scopeKey,
        taskName: 'answer_reading_question',
        modality: 'text',
        systemPrompt: prompt.systemPrompt,
        userPrompt: prompt.userPrompt,
        maxOutputTokens,
        expectJson: true,
        settings: req.settings,
        preferredProvider: req.preferredProvider,
        enableStreaming: req.enableStreaming,
        signal: req.signal,
        onPhase: req.onPhase,
        onStreamDelta: req.onStreamDelta,
      });

      const validated = parseAndValidateReadingQuestion(routed.rawText, routed.provider);
      ensureNotStaleOrAborted(scopeKey, req.requestId, routed.provider, req.signal);

      const latencyMs = Math.max(0, deps.now!() - startedAt);
      perf.recordDuration('ai_total_latency', latencyMs, routed.provider);
      return {
        data: validated.data,
        provider: routed.provider,
        model: routed.model,
        promptVersion: prompt.promptVersion,
        usedFallback: routed.usedFallback,
        fallbackReason: routed.fallbackReason,
        latencyMs,
        timeToFirstTokenMs: routed.timeToFirstTokenMs,
      };
    },
  };
}
