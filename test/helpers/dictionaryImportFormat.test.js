const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../../src/helpers/dictionaryImport.js");

test("dictionary JSON accepts Aqua Voice objects or plain arrays, normalizes and dedupes strings", async () => {
  const { parseDictionaryFile } = await load();
  for (const body of [
    JSON.stringify({ words: [" 静的 ", "React", "react", "", null, 42, "静的"] }),
    JSON.stringify([" 静的 ", "React", "react", "", null, 42, "静的"]),
  ]) {
    assert.deepEqual(parseDictionaryFile("\uFEFF" + body, "Dictionary.JSON"), ["静的", "React"]);
  }
});

test("dictionary text preserves commas inside a term and accepts CRLF with empty lines", async () => {
  const { parseDictionaryFile } = await load();
  assert.deepEqual(
    parseDictionaryFile("\uFEFF 静的\r\n\r\nEarth, Wind & Fire\r\n静的\n", "words.txt"),
    ["静的", "Earth, Wind & Fire"]
  );
});

test("malformed JSON, wrong JSON shapes and other file types are rejected", async () => {
  const { parseDictionaryFile } = await load();
  for (const value of ["{bad", "{}", '{"words":"hello"}', "null", '"hello"']) {
    assert.throws(() => parseDictionaryFile(value, "words.json"));
  }
  assert.throws(() => parseDictionaryFile("hello", "words.csv"));
});

test("dictionary imports use manual-edit settings deltas, retaining existing entries and doing nothing on a duplicate-only file", async () => {
  const { applyDictionaryFileImport } = await load();
  const changes = [];
  const store = {
    customDictionary: ["Existing", "React"],
    updateCustomDictionary(change) {
      changes.push(change);
      this.customDictionary.push(...change.add);
    },
  };
  const content = JSON.stringify({ words: [" react ", "静的", "静的", "クウキデザイン"] });
  assert.equal(applyDictionaryFileImport(content, "words.json", store), 2);
  assert.deepEqual(changes, [{ add: ["静的", "クウキデザイン"] }]);
  assert.equal(applyDictionaryFileImport(content, "words.json", store), 0);
  assert.equal(changes.length, 1);
  assert.deepEqual(store.customDictionary, ["Existing", "React", "静的", "クウキデザイン"]);
});

test("import accepts comma-separated words", async () => {
  const { parseDictionaryImportText } = await load();
  assert.deepEqual(parseDictionaryImportText("Alice, Bob, Carol"), ["Alice", "Bob", "Carol"]);
});

test("import accepts one word per line", async () => {
  const { parseDictionaryImportText } = await load();
  assert.deepEqual(parseDictionaryImportText("Alice\nBob\nCarol"), ["Alice", "Bob", "Carol"]);
});

test("import accepts mixed commas and new lines and skips blanks", async () => {
  const { parseDictionaryImportText } = await load();
  assert.deepEqual(parseDictionaryImportText("Alice,\n Bob\n\nCarol, "), ["Alice", "Bob", "Carol"]);
});
