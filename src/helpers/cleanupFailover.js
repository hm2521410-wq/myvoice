import { PROVIDER_ERROR_CODES as C, asProviderError, providerError } from "./providerHttpErrors.js";

export const CLEANUP_MODELS = Object.freeze({
  openai: "gpt-5.6-luna",
  gemini: "gemini-3.8-flash",
  "gemini-lite": "gemini-3.5-flash-lite",
});
export const DEFAULT_CLEANUP_ORDER = "openai,gemini,gemini-lite";

export function cleanupOrder(value = DEFAULT_CLEANUP_ORDER) {
  const ordered = [
    ...new Set(
      String(value)
        .split(",")
        .filter((id) => id in CLEANUP_MODELS)
    ),
  ];
  return ordered.length ? ordered : DEFAULT_CLEANUP_ORDER.split(",");
}

export function usesCleanupFailover(settings) {
  return (
    settings.cleanupMode === "providers" && ["openai", "gemini"].includes(settings.cleanupProvider)
  );
}

export function cleanupChain(settings) {
  return cleanupOrder(settings.cleanupProviderOrder).map((id, index) => {
    const provider = id === "openai" ? "openai" : "gemini";
    return {
      id,
      provider,
      model:
        index === 0 && settings.cleanupProvider === provider && settings.cleanupModel?.trim()
          ? settings.cleanupModel
          : CLEANUP_MODELS[id],
    };
  });
}

export function breakerDelay(code) {
  if ([C.AUTH_FAILED, C.KEY_MISSING, C.QUOTA_EXHAUSTED, C.ACCESS_DENIED].includes(code))
    return 60 * 60_000;
  if (code === C.RATE_LIMITED) return 2 * 60_000;
  return 60_000;
}

// One instance per dictation service. Quotas/rate limits are model-specific on
// Gemini, so Flash-Lite still gets a turn; invalid/missing credentials affect both.
export class CleanupFailover {
  constructor({
    now = Date.now,
    // Wrapped: browser timers throw "Illegal invocation" when called as this.schedule().
    schedule = (fn, ms) => setTimeout(fn, ms),
    cancel = (id) => clearTimeout(id),
    budgetMs = 12_000,
  } = {}) {
    Object.assign(this, { now, schedule, cancel, budgetMs });
    this.breakers = new Map();
    this.state = null;
  }

  transition(state, detail, notify) {
    if (this.state === state) return;
    const previous = this.state;
    this.state = state;
    if (previous === null && state === detail.primary) return;
    notify?.({ ...detail, state, previous });
  }

  async run(text, chain, execute, notify) {
    const deadline = this.now() + this.budgetMs;
    const controller = new AbortController();
    const timeoutError = providerError(C.TIMEOUT, { provider: "Cleanup", surface: "llm" });
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = this.schedule(() => {
        controller.abort();
        reject(timeoutError);
      }, this.budgetMs);
    });
    let reason = C.ERROR;
    const primary = chain[0]?.id;
    try {
      for (const choice of chain) {
        if (this.now() >= deadline || controller.signal.aborted) break;
        const blocked = this.breakers.get(choice.provider) || this.breakers.get(choice.model);
        if (blocked && blocked.until > this.now()) {
          reason = blocked.code;
          continue;
        }
        try {
          const result = await Promise.race([execute(choice, controller.signal), timeout]);
          if (this.now() >= deadline || controller.signal.aborted) break;
          this.breakers.delete(choice.provider);
          this.breakers.delete(choice.model);
          this.transition(choice.id, { primary, reason, provider: choice.provider }, notify);
          return result;
        } catch (error) {
          const classified = asProviderError(error, { provider: choice.provider, surface: "llm" });
          if (
            ![
              C.KEY_MISSING,
              C.AUTH_FAILED,
              C.ACCESS_DENIED,
              C.QUOTA_EXHAUSTED,
              C.RATE_LIMITED,
              C.UNAVAILABLE,
              C.UNREACHABLE,
              C.TIMEOUT,
            ].includes(classified?.code)
          ) {
            // Policy, explicit endpoint and malformed-request errors keep their
            // existing contract; they are not provider outages.
            throw error;
          }
          reason = classified?.code || C.ERROR;
          const key = [C.AUTH_FAILED, C.KEY_MISSING, C.ACCESS_DENIED].includes(reason)
            ? choice.provider
            : choice.model;
          this.breakers.set(key, { until: this.now() + breakerDelay(reason), code: reason });
        }
      }
      this.transition("raw", { primary, reason }, notify);
      return text;
    } finally {
      this.cancel(timer);
      controller.abort();
    }
  }
}
