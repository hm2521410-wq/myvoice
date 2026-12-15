const test = require("node:test");
const assert = require("node:assert/strict");
const {
  CleanupFailover,
  cleanupChain,
  cleanupOrder,
  breakerDelay,
} = require("../../src/helpers/cleanupFailover.js");
const {
  PROVIDER_ERROR_CODES: C,
  providerError,
} = require("../../src/helpers/providerHttpErrors.js");
const settings = { cleanupProvider: "openai", cleanupModel: "gpt-5-mini" };
const chain = cleanupChain(settings);
const error = (code) => providerError(code, { provider: "test", surface: "llm" });

test("cleanup defaults, saved primary model and editable order", () => {
  assert.equal(cleanupChain({})[0].model, "gpt-5.6-luna");
  assert.deepEqual(
    chain.map((c) => c.provider),
    ["openai", "gemini", "gemini"]
  );
  assert.equal(chain[0].model, "gpt-5-mini");
  assert.equal(chain[1].model, "gemini-3.8-flash");
  assert.deepEqual(cleanupOrder("gemini,openai,gemini-lite"), ["gemini", "openai", "gemini-lite"]);
  assert.deepEqual(cleanupOrder("invalid"), ["openai", "gemini", "gemini-lite"]);
});

for (const code of [
  C.KEY_MISSING,
  C.AUTH_FAILED,
  C.QUOTA_EXHAUSTED,
  C.ACCESS_DENIED,
  C.RATE_LIMITED,
  C.UNAVAILABLE,
  C.UNREACHABLE,
  C.TIMEOUT,
]) {
  test(`cleanup fails over and reopens breaker after ${code}`, async () => {
    let now = 0;
    const service = new CleanupFailover({ now: () => now });
    const calls = [],
      notices = [];
    let failed = true;
    const execute = async (choice) => {
      calls.push(choice.id);
      if (choice.id === "openai" && failed) throw error(code);
      return "clean";
    };
    assert.equal(await service.run("raw", chain, execute, (n) => notices.push(n)), "clean");
    assert.deepEqual(calls, ["openai", "gemini"]);
    calls.length = 0;
    await service.run("raw", chain, execute, (n) => notices.push(n));
    assert.deepEqual(calls, ["gemini"]);
    assert.equal(notices.length, 1);
    now = breakerDelay(code);
    failed = false;
    await service.run("raw", chain, execute, (n) => notices.push(n));
    assert.equal(calls.at(-1), "openai");
    assert.equal(notices.length, 2);
    assert.equal(notices[1].state, "openai");
  });
}

test("Gemini model quota still allows Flash-Lite, missing key skips both models", async () => {
  for (const [code, expected] of [
    [C.QUOTA_EXHAUSTED, ["openai", "gemini", "gemini-lite"]],
    [C.AUTH_FAILED, ["openai", "gemini"]],
  ]) {
    const service = new CleanupFailover();
    const calls = [];
    await service.run("raw", chain, async (c) => {
      calls.push(c.id);
      throw error(code);
    });
    assert.deepEqual(calls, expected);
  }
});

test("all failed uses raw transcript and notifies once until recovery", async () => {
  const service = new CleanupFailover();
  const notices = [];
  for (let i = 0; i < 2; i++) {
    assert.equal(
      await service.run(
        "raw",
        chain,
        async () => {
          throw error(C.QUOTA_EXHAUSTED);
        },
        (n) => notices.push(n)
      ),
      "raw"
    );
  }
  assert.equal(notices.length, 1);
  assert.equal(notices[0].state, "raw");
});

test("cleanup propagates policy and non-retryable request errors without opening breakers", async () => {
  for (const failure of [
    new Error("policy restriction"),
    error(C.BAD_REQUEST),
    error(C.MODEL_NOT_FOUND),
  ]) {
    const service = new CleanupFailover();
    let calls = 0;
    await assert.rejects(
      service.run("raw", chain, async () => {
        calls++;
        throw failure;
      }),
      (caught) => caught === failure
    );
    assert.equal(calls, 1);
    assert.equal(service.breakers.size, 0);
  }
});

test("shared 8-second deadline aborts the request and never dispatches a late fallback", async () => {
  let now = 0,
    fire,
    signal,
    calls = 0,
    cancelled = false;
  const service = new CleanupFailover({
    now: () => now,
    schedule: (fn, ms) => {
      assert.equal(ms, 12000);
      fire = fn;
      return 1;
    },
    cancel: () => {
      cancelled = true;
    },
  });
  const result = service.run("raw", chain, async (_c, s) => {
    signal = s;
    calls++;
    return new Promise(() => {});
  });
  now = 12000;
  fire();
  assert.equal(await result, "raw");
  assert.equal(signal.aborted, true);
  assert.equal(calls, 1);
  assert.equal(cancelled, true);
});

test("default timers are called unbound, as browser timers require", async () => {
  const { setTimeout: realSet, clearTimeout: realClear } = globalThis;
  // Browsers throw "Illegal invocation" when a timer runs with another `this`.
  const guard = (real) =>
    function (...args) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
      return real(...args);
    };
  globalThis.setTimeout = guard(realSet);
  globalThis.clearTimeout = guard(realClear);
  try {
    const service = new CleanupFailover();
    assert.equal(await service.run("raw", chain, async () => "clean"), "clean");
  } finally {
    globalThis.setTimeout = realSet;
    globalThis.clearTimeout = realClear;
  }
});
