const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("Japanese cleanup ships the supplied prompt verbatim and keeps transcript/dictionary/name injection compatible", async () => {
  const { getDefaultPromptText, resolvePrompt, wrapCleanupTranscript } =
    await import("../../src/config/prompts/index.ts");
  const supplied = fs
    .readFileSync(path.join(__dirname, "../../docs/myvoice/cleanup-prompt-ja.md"), "utf8")
    .replace(/\r\n/g, "\n")
    .trimEnd();
  assert.equal(getDefaultPromptText("cleanup", "ja"), supplied);
  assert.ok(supplied.includes("{{agentName}}"));
  const prompt = resolvePrompt("cleanup", {
    agentName: "MyAgent",
    uiLanguage: "ja",
    customDictionary: ["静的", "クウキデザイン"],
  });
  assert.ok(prompt.includes("「MyAgent」"));
  assert.ok(prompt.endsWith("静的, クウキデザイン"));
  assert.ok(prompt.includes("カスタム辞書"));
  assert.equal(
    wrapCleanupTranscript("Claude Code で、このファイルを要約して"),
    "<transcript>\nClaude Code で、このファイルを要約して\n</transcript>\n\nOutput only the cleaned transcript."
  );
});

test("cleanup suggestions use existing registry models, follow key availability and respect provider policy", async () => {
  const { suggestCleanupModel } = await import("../../src/models/cleanupModelSuggestion.ts");
  assert.equal(suggestCleanupModel({}), null);
  assert.equal(suggestCleanupModel({ openaiApiKey: "key" }).model, "gpt-5.6-luna");
  assert.equal(suggestCleanupModel({ geminiApiKey: "key" }).model, "gemini-3.8-flash");
  assert.equal(
    suggestCleanupModel({ openaiApiKey: "key", geminiApiKey: "key" }).provider,
    "openai"
  );
  assert.equal(
    suggestCleanupModel({ openaiApiKey: "key", geminiApiKey: "key" }, ["gemini"]).provider,
    "gemini"
  );
  assert.equal(suggestCleanupModel({ openaiApiKey: "key" }, []), null);
});

test("explicit Japanese cleanup preserves whole English sentences", async () => {
  const { resolvePrompt } = await import("../../src/config/prompts/index.ts");
  const prompt = resolvePrompt("cleanup", {
    language: "ja",
    uiLanguage: "ja",
    agentName: "Assistant",
  });
  assert.ok(prompt.includes("whole English sentences in English exactly as the user spoke them"));
  assert.ok(!prompt.includes("MUST write your entire output in Japanese"));
});
