const test = require("node:test");
const assert = require("node:assert/strict");
const { isDictionaryTerm, dictionaryTerms } = require("../../src/helpers/dictionaryGuards");
const { buildSonioxConfig } = require("../../src/helpers/sonioxStreaming");
const { extractCorrections } = require("../../src/utils/correctionLearner");

test("dictionary guards reject short, numeric-only and symbol-only entries", () => {
  for (const value of [null, 12, "", " ", "x", "式", "=", "×", "= ×", "123", "😀😀"]) {
    assert.equal(isDictionaryTerm(value), false, String(value));
  }
  for (const value of ["静的", "クウキ", "Soniox", "αβ", "x₂", "ひらがな"]) {
    assert.equal(isDictionaryTerm(value), true, value);
  }
  assert.deepEqual(dictionaryTerms([" 静的 ", "x", "×", "123", "Soniox"]), ["静的", "Soniox"]);
});

test("Soniox and cleanup share the guard, including all-invalid dictionaries", async () => {
  const words = ["x", "= ×", " 静的 ", "Soniox", "12"];
  assert.deepEqual(buildSonioxConfig({ keyterms: words }).context.terms, ["Soniox", "静的"]);
  assert.equal(buildSonioxConfig({ keyterms: ["x", "×"] }).context, undefined);
  const { appendDictionarySuffix } = await import("../../src/config/prompts/index.ts");
  assert.equal(appendDictionarySuffix("prompt", ["x", "×"], "ja"), "prompt");
  const prompt = appendDictionarySuffix("prompt", words, "ja");
  assert.ok(prompt.endsWith("静的, Soniox"));
  assert.ok(!prompt.includes("= ×"));
});

test("auto-learn rejects numeric-only edits and preserves vocabulary corrections", () => {
  assert.deepEqual(extractCorrections("Use 12345 here", "Use 12346 here", []), []);
  assert.deepEqual(extractCorrections("Use Sonix here", "Use Soniox here", []), ["Soniox"]);
});
