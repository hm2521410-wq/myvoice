const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../../scripts/myvoice/compare-cleanup.mjs");

test("Windows CLI reads BOM JSON and writes a private report when both keys are absent", async (t) => {
  const fs = require("node:fs/promises");
  const path = require("node:path");
  const os = require("node:os");
  const { promisify } = require("node:util");
  const run = promisify(require("node:child_process").execFile);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "myvoice-compare-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const input = path.join(directory, "inputs.json");
  const output = path.join(directory, "out.md");
  await fs.writeFile(input, '\uFEFF{"inputs":["synthetic"],"dictionary":[]}');
  const result = await run(
    process.execPath,
    [path.resolve(__dirname, "../../scripts/myvoice/compare-cleanup.mjs"), input, output],
    {
      env: { ...process.env, OPENAI_API_KEY: "", GEMINI_API_KEY: "" },
    }
  );
  assert.equal(JSON.parse(result.stdout).skipped, 2);
  assert.match(await fs.readFile(output, "utf8"), /Skipped: missing key/);
});

test("comparison defaults stay outside the repository and model lists are validated", async () => {
  const { parseArgs } = await load();
  const options = parseArgs([]);
  assert.match(options.input, /myvoice[\\/]eval[\\/]inputs.json$/);
  assert.match(options.output, /myvoice[\\/]eval[\\/]comparison.md$/);
  assert.deepEqual(options.openai, ["gpt-5.6-luna"]);
  assert.deepEqual(parseArgs(["--openai-models", "gpt-5-mini,gpt-5-nano,gpt-5-mini"]).openai, [
    "gpt-5-mini",
    "gpt-5-nano",
  ]);
  assert.throws(() => parseArgs(["--gemini-models", "invented-model"]));
  assert.throws(() => parseArgs(["--timeout-ms", "NaN"]));
  assert.throws(() => parseArgs(["--unknown", "x"]));
});

test("comparison skips missing keys without making requests", async () => {
  const { compareCleanup } = await load();
  const result = await compareCleanup({
    inputs: ["input"],
    env: {},
    fetchImpl: () => assert.fail("no key"),
  });
  assert.equal(result.skipped, 2);
  assert.equal(result.failed, 0);
  assert.match(result.markdown, /openai: skipped/);
  assert.match(result.markdown, /gemini: skipped/);
});

test("comparison default uses the app effort and retries a 400 without it once", async () => {
  const { compareCleanup } = await load();
  const bodies = [];
  const result = await compareCleanup({
    inputs: ["synthetic"],
    env: { OPENAI_API_KEY: "mock" },
    gemini: [],
    fetchImpl: async (_url, options) => {
      bodies.push(JSON.parse(options.body));
      return bodies.length === 1
        ? new Response("effort rejected", { status: 400 })
        : new Response(
            JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: "done" } }] })
          );
    },
  });
  assert.equal(result.passed, 1);
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0].reasoning_effort, "none");
  assert.equal(bodies[1].reasoning_effort, undefined);
});

test("comparison sends the current Japanese prompt, guarded dictionary and fenced input to each model", async () => {
  const { compareCleanup } = await load();
  const prompt = require("../../src/locales/ja/prompts.json");
  const calls = [];
  const result = await compareCleanup({
    inputs: ["input | <tag>\nnext"],
    dictionary: [" 静的 ", "x", "×"],
    openai: ["gpt-5-mini", "gpt-5-nano"],
    gemini: ["gemini-3.8-flash"],
    env: { OPENAI_API_KEY: "mock-openai", GEMINI_API_KEY: "mock-gemini" },
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      calls.push(body);
      const google = url.includes("googleapis.com");
      const system = google ? body.systemInstruction.parts[0].text : body.messages[0].content;
      assert.equal(
        system,
        prompt.cleanupPrompt.replace(/\{\{agentName\}\}/g, "Assistant") +
          prompt.dictionarySuffix +
          "静的"
      );
      const input = google ? body.contents[0].parts[0].text : body.messages[1].content;
      assert.ok(input.startsWith("<transcript>\ninput"));
      if (!google) {
        assert.equal(body.max_completion_tokens, 25000);
        assert.equal(body.temperature, undefined);
        assert.equal(options.headers.Authorization, "Bearer mock-openai");
      } else {
        assert.equal(options.headers["x-goog-api-key"], "mock-gemini");
        assert.deepEqual(body.generationConfig.thinkingConfig, {
          thinkingLevel: "low",
          includeThoughts: false,
        });
        assert.equal(body.generationConfig.temperature, 1);
        assert.equal(body.generationConfig.maxOutputTokens, undefined);
      }
      return {
        ok: true,
        json: async () =>
          google
            ? {
                candidates: [
                  {
                    finishReason: "STOP",
                    content: {
                      parts: [{ thought: true, text: "hidden thought" }, { text: "done | result" }],
                    },
                  },
                ],
              }
            : { choices: [{ finish_reason: "stop", message: { content: "done | result" } }] },
      };
    },
  });
  assert.equal(calls.length, 3);
  assert.equal(result.passed, 3);
  assert.match(result.markdown, /input &#124; &lt;tag&gt;<br>next/);
  assert.match(result.markdown, /done &#124; result/);
  assert.ok(!result.markdown.includes("hidden thought"));
  assert.ok(!result.markdown.includes("mock-openai"));
});

test("comparison classifies quota errors without copying echoed credentials", async () => {
  const { compareCleanup } = await load();
  const result = await compareCleanup({
    inputs: ["input"],
    env: { OPENAI_API_KEY: "private-key" },
    fetchImpl: async () => ({
      ok: false,
      status: 429,
      text: async () =>
        JSON.stringify({ error: { code: "insufficient_quota", message: "private-key" } }),
    }),
  });
  assert.equal(result.failed, 1);
  assert.match(result.markdown, /PROVIDER_QUOTA_EXHAUSTED/);
  assert.ok(!result.markdown.includes("private-key"));
});

test("comparison rejects truncated output and bounds stalled requests", async () => {
  const { compareCleanup } = await load();
  const truncated = await compareCleanup({
    inputs: ["input"],
    env: { OPENAI_API_KEY: "mock" },
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        choices: [{ finish_reason: "length", message: { content: "partial" } }],
      }),
    }),
  });
  assert.equal(truncated.failed, 1);
  assert.match(truncated.markdown, /INVALID_OR_INCOMPLETE_RESPONSE/);
  assert.ok(!truncated.markdown.includes("partial"));
  const keepAlive = setInterval(() => {}, 1000);
  try {
    const timed = await compareCleanup({
      inputs: ["input"],
      env: { OPENAI_API_KEY: "mock" },
      timeoutMs: 10,
      fetchImpl: (_url, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        }),
    });
    assert.equal(timed.failed, 1);
    assert.match(timed.markdown, /PROVIDER_TIMEOUT/);
  } finally {
    clearInterval(keepAlive);
  }
});
