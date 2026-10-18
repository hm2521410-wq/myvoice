const test = require("node:test");
const assert = require("node:assert/strict");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");

test("Luna cleanup shapes both APIs and retries rejected effort exactly once", async () => {
  const { applyChatCompletionsParams, familyResponsesEffort, fetchWithParamFallback } =
    await import("../../src/services/ai/chatRequestBody.ts");
  const model = "gpt-5.6-luna";
  const chat = { model };
  applyChatCompletionsParams(chat, {
    model,
    provider: "openai",
    config: { inferenceScope: "dictationCleanup" },
    maxTokens: 25000,
  });
  assert.equal(chat.reasoning_effort, "none");
  assert.equal(chat.temperature, undefined);
  assert.equal(familyResponsesEffort(model, {}), "none");
  assert.equal(familyResponsesEffort(model, { systemPrompt: "chat" }), undefined);
  for (const body of [chat, { model, reasoning: { effort: "none" } }]) {
    const sent = [],
      logs = [];
    const response = await fetchWithParamFallback(
      async () => {
        sent.push(structuredClone(body));
        return new Response("unsupported effort", { status: 400 });
      },
      body,
      (details) => logs.push(details)
    );
    assert.equal(response.status, 400);
    assert.equal(sent.length, 2);
    assert.equal(sent[1].reasoning, undefined);
    assert.equal(sent[1].reasoning_effort, undefined);
    assert.equal(logs.length, 1);
  }
  let calls = 0;
  await fetchWithParamFallback(
    async () => {
      calls++;
      return new Response("auth", { status: 401 });
    },
    { model, reasoning_effort: "none" },
    () => assert.fail("no fallback")
  );
  assert.equal(calls, 1);
});

for (const [provider, model, expected] of [
  ["openai", "gpt-5-mini", "gpt-5.6-luna"],
  ["openai", "gpt-5.2", "gpt-5.2"],
  ["custom", "gpt-5-mini", "gpt-5-mini"],
]) {
  test(`cleanup migration preserves explicit ${provider}/${model}`, async (t) => {
    installBrowserGlobals(t, {
      initialStorage: {
        _llmScopeKeysMigrated: "1",
        cleanupMode: "providers",
        cleanupProvider: provider,
        cleanupModel: model,
      },
    });
    const vite = await createRendererServer(t);
    const { useSettingsStore } = await vite.ssrLoadModule("/stores/settingsStore.ts");
    assert.equal(useSettingsStore.getState().cleanupModel, expected);
    assert.equal(localStorage.getItem("cleanupModel"), expected);
    assert.equal(localStorage.getItem("_myvoiceLunaCleanupMigrated"), "1");
  });
}
