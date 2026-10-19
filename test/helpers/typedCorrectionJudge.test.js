const test = require("node:test");
const assert = require("node:assert/strict");
const {
  judgeTypedCorrection,
  validateTypedCorrection,
  isTypedCorrectionCandidate,
  TYPED_CORRECTION_PROMPT,
} = require("../../src/helpers/typedCorrectionJudge");
const { CLEANUP_MODELS } = require("../../src/helpers/cleanupFailover");

const originalText = "制定時間とひまいの確認をお願いします。";
const verdict = { replaced: "制定", term: "整定" };
const response = (value) => ({
  ok: true,
  json: async () => ({
    output: [
      {
        type: "message",
        content: [{ type: "output_text", text: JSON.stringify(value) }],
      },
    ],
  }),
});

test("OpenAI judges 整定 with the cleanup Luna model and no reasoning", async () => {
  const calls = [];
  const term = await judgeTypedCorrection({
    originalText,
    fragment: "整定",
    env: { OPENAI_API_KEY: "test-only" },
    fetch: async (url, options) => {
      calls.push({ url, options });
      return response(verdict);
    },
  });
  assert.equal(term, "整定");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.openai.com/v1/responses");
  const body = JSON.parse(calls[0].options.body);
  assert.equal(body.model, CLEANUP_MODELS.openai);
  assert.deepEqual(body.reasoning, { effort: "none" });
  assert.equal(body.instructions, TYPED_CORRECTION_PROMPT);
  // OpenAI's json_object format needs the word "json" in the input itself.
  assert.match(body.input, /^Data as json: /);
  assert.deepEqual(JSON.parse(body.input.replace(/^Data as json: /, "")), {
    dictatedText: originalText,
    typedFragment: "整定",
  });
});

test("Gemini judges a fragment with an IME particle using Flash low thinking", async () => {
  const term = await judgeTypedCorrection({
    originalText,
    fragment: "と納品前",
    env: { GEMINI_API_KEY: "test-only" },
    fetch: async (url, options) => {
      assert.ok(url.includes(CLEANUP_MODELS.gemini));
      assert.ok(!url.includes("test-only"));
      const body = JSON.parse(options.body);
      assert.deepEqual(body.generationConfig.thinkingConfig, { thinkingLevel: "low" });
      return {
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({ replaced: "ひまい", term: "納品前" }),
                  },
                ],
              },
            },
          ],
        }),
      };
    },
  });
  assert.equal(term, "納品前");
});

test("new prose and malformed, unrelated or sentence verdicts never become terms", async () => {
  for (const [fragment, value] of [
    ["含んでいます", { replaced: "", term: "" }],
    ["整定", { replaced: "存在しない語", term: "整定" }],
    ["含んでいます", { replaced: "制定", term: "含んでいます" }],
    ["整定します。", { replaced: "制定", term: "整定します。" }],
    ["整定", { replaced: "制定", term: "未入力" }],
    ["整定", { replaced: "制定", term: ["整定"] }],
    ["整定", null],
  ]) {
    assert.equal(
      await judgeTypedCorrection({
        originalText,
        fragment,
        env: { OPENAI_API_KEY: "test-only" },
        fetch: async () => response(value),
      }),
      null
    );
  }
});

test("prefilter skips kana-only, known, unchanged, short and long fragments before HTTP", async () => {
  for (const fragment of ["あいう", "a", " ", "。。", "制定", "整定", "長".repeat(31)]) {
    assert.equal(
      await judgeTypedCorrection({
        originalText,
        fragment,
        dictionary: ["整定"],
        env: { OPENAI_API_KEY: "test-only" },
        fetch: () => {
          throw new Error("must not call");
        },
      }),
      null
    );
    assert.equal(isTypedCorrectionCandidate(originalText, fragment, ["整定"]), false);
  }
  assert.equal(isTypedCorrectionCandidate(originalText, " 整 定。 "), true);
});

test("validation admits compound extensions only from neighbours of an exact replaced substring", () => {
  assert.equal(
    validateTypedCorrection(originalText, "整定", { replaced: "制定", term: "整定時間" }),
    "整定時間"
  );
  assert.equal(
    validateTypedCorrection(originalText, "整定", { replaced: "制定", term: "整定装置" }),
    null
  );
  assert.equal(validateTypedCorrection(originalText, "整定", verdict, ["整定"]), null);
  assert.equal(
    validateTypedCorrection("Sonioxを使う", "soniox", { replaced: "Soniox", term: "soniox" }, [
      "SONIOX",
    ]),
    null
  );
  assert.equal(
    validateTypedCorrection("取り扱う", "取り扱い", { replaced: "取り扱う", term: "取り扱い" }),
    null
  );
  assert.equal(
    validateTypedCorrection("せいてい", "整定", { replaced: "せいてい", term: "整定" }),
    "整定"
  );
  assert.equal(validateTypedCorrection("性", "静的", { replaced: "性", term: "静的" }), "静的");
});

test("no key means no HTTP call; failures log no secrets and return quietly", async () => {
  let calls = 0;
  const logs = [];
  const args = { originalText, fragment: "整定", log: (...data) => logs.push(data) };
  assert.equal(await judgeTypedCorrection({ ...args, env: {}, fetch: () => calls++ }), null);
  assert.equal(calls, 0);
  for (const fetch of [
    async () => {
      throw new Error("secret-test-key");
    },
    async () => ({ ok: false, status: 401 }),
    async () => ({ ok: true, json: async () => ({ output: [] }) }),
  ]) {
    assert.equal(
      await judgeTypedCorrection({ ...args, env: { OPENAI_API_KEY: "secret-test-key" }, fetch }),
      null
    );
  }
  assert.ok(!JSON.stringify(logs).includes("secret-test-key"));
});

test("8 second deadline aborts a hung HTTP call including a hung response body", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let signal;
  const pending = judgeTypedCorrection({
    originalText,
    fragment: "整定",
    env: { OPENAI_API_KEY: "test-only" },
    fetch: async (_url, options) => {
      signal = options.signal;
      return { ok: true, json: () => new Promise(() => {}) };
    },
  });
  t.mock.timers.tick(7999);
  assert.equal(signal.aborted, false);
  t.mock.timers.tick(1);
  assert.equal(await pending, null);
  assert.equal(signal.aborted, true);
});

test("the typed kana reading reaches the judge only when the monitor saw one", async () => {
  const inputs = [];
  const fetch = async (_url, options) => {
    inputs.push(JSON.parse(JSON.parse(options.body).input.replace(/^Data as json: /, "")));
    return { ok: true, json: async () => ({ output: [] }) };
  };
  const env = { OPENAI_API_KEY: "test-only" };
  await judgeTypedCorrection({ originalText, fragment: "整定", reading: "せいて", env, fetch });
  await judgeTypedCorrection({ originalText, fragment: "整定", env, fetch });
  assert.equal(inputs[0].typedReading, "せいて");
  assert.equal("typedReading" in inputs[1], false);
});
