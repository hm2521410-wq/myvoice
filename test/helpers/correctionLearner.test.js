const test = require("node:test");
const assert = require("node:assert/strict");

const { extractCorrectionCandidates } = require("../../src/utils/correctionLearner.js");
const extractCorrections = (...args) => extractCorrectionCandidates(...args).map(({ term }) => term);

for (const [name, original, edited, expected, dictionary = []] of [
  ["compound prefix", "機械倉庫学科", "機械創造工学科", ["機械創造工学科"]],
  ["compound suffix", "美容数", "ビオ数", ["ビオ数"]],
  ["Soniox compound", "今日はソニオクスで話します。", "今日はSonioxで話します。", ["Soniox"]],
  ["expanded known compound", "機械倉庫学科", "機械創造工学科", [], ["機械創造工学科"]],
  ["overlong compound", "カ".repeat(30) + "ト", "カ".repeat(30) + "ド", []],
  ["kanji homophone", "この性的な情報を確認します。", "この静的な情報を確認します。", ["静的"]],
  [
    "katakana brand",
    "クーキデザイソで資料を作ります。",
    "クウキデザインで資料を作ります。",
    ["クウキデザイン"],
  ],
  [
    "does not invent an unobserved spelling by removing internal spaces",
    "クーキ デザイソで資料を作ります。",
    "クウキ デザインで資料を作ります。",
    [],
  ],
  [
    "English inside Japanese",
    "今日はReacttの設定を確認します。",
    "今日はReactの設定を確認します。",
    ["React"],
  ],
  [
    "Latin term keeps its hyphen and space",
    "このフォルダにあるEラーニングハブを開きました。",
    "このフォルダにあるE-learning Hubを開きました。",
    ["E-learning Hub"],
  ],
  [
    "Latin term already known with separators",
    "このフォルダにあるEラーニングハブを開きました。",
    "このフォルダにあるE-learning Hubを開きました。",
    [],
    ["e-learning hub"],
  ],
  [
    "unchanged grammar separates replacements",
    "この性的な情報をスラッククで確認します。",
    "この静的な情報をSlackで確認します。",
    ["静的", "Slack"],
  ],
  ["okurigana", "取り扱いを確認します。", "取扱いを確認します。", []],
  ["grammar", "この静的な情報を確認します。", "この静的の情報を確認します。", []],
  ["ordinary phrase is not vocabulary", "この画面を開きます。", "他の画面を開きます。", []],
  [
    "whole hiragana word",
    "庭にさくらの花が咲いています。",
    "庭にすみれの花が咲いています。",
    ["すみれ"],
  ],
  ["punctuation", "今日は会議です。", "今日は会議です！", []],
  ["deletion only", "今日は東京の会議です。", "今日は会議です。", []],
  ["insertion only", "今日は会議です。", "今日は東京の会議です。", []],
  ["rewrite", "この本を毎日読みます。", "明日の会議は中止になりました。", []],
  ["already known", "この性的な情報を確認します。", "この静的な情報を確認します。", [], ["静的"]],
  [
    "case-insensitive known term",
    "今日はReacttを使います。",
    "今日はReactを使います。",
    [],
    ["react"],
  ],
  [
    "no prose from an unrelated long field",
    "性的な情報",
    "以前からある長い文章です。静的な情報を追記しました。",
    [],
  ],
]) {
  test(`Japanese correction: ${name}`, () => {
    assert.deepEqual(extractCorrections(original, edited, dictionary), expected);
  });
}

test("null or empty inputs yield no corrections", () => {
  assert.deepEqual(extractCorrections(null, "hello", []), []);
  assert.deepEqual(extractCorrections("hello", null, []), []);
  assert.deepEqual(extractCorrections("", "hello", []), []);
  assert.deepEqual(extractCorrections("hello", "", []), []);
});

test("identical texts yield no corrections", () => {
  assert.deepEqual(extractCorrections("hello world", "hello world", []), []);
});

test("a phonetic mishearing fixed by the user reaches the judge", () => {
  // "Shunade" is a plausible transcription mishearing of "Sinead"
  const result = extractCorrections("Hey Shunade how are you", "Hey Sinead how are you", []);
  assert.ok(result.includes("Sinead"));
});

test("corrections already in the dictionary are not re-learned, case-insensitively", () => {
  const original = "Hey Shunade how are you";
  const edited = "Hey Sinead how are you";

  assert.ok(!extractCorrections(original, edited, ["Sinead"]).includes("Sinead"));
  assert.ok(!extractCorrections(original, edited, ["sinead"]).includes("Sinead"));
});

test("a wholesale rewrite is not mistaken for corrections", () => {
  const result = extractCorrections("the cat sat on the mat", "a dog stood under a rug", []);
  assert.deepEqual(result, []);
});

test("very short replacements are ignored — two-letter words are edits, not vocabulary", () => {
  const result = extractCorrections("I went to see XX today", "I went to see Al today", []);
  assert.ok(!result.includes("Al"));
});

test("unrelated word swaps are filtered by edit distance — cat to elephant is a rewrite, not a mishearing", () => {
  const result = extractCorrections("I saw a cat yesterday", "I saw a elephant yesterday", []);
  assert.ok(!result.includes("elephant"));
});

test("swapping one everyday word for another is a content edit, not vocabulary", () => {
  const original = "This is why I'm speaking";
  assert.deepEqual(extractCorrections(original, "This is what I'm speaking", []), []);
  assert.deepEqual(extractCorrections(original, "This is where I'm speaking", []), []);
});

test("a non-array dictionary is tolerated", () => {
  const result = extractCorrections("Hey Shunade", "Hey Sinead", null);
  assert.ok(result.includes("Sinead"));
});

test("the same correction appearing twice is only learned once", () => {
  const result = extractCorrections("Shunade said hi to Shunade", "Sinead said hi to Sinead", []);
  const sinead = result.filter((w) => w.toLowerCase() === "sinead");
  assert.equal(sinead.length, 1);
});

test("expanded compounds carry the matching span from the original dictation", () => {
  assert.deepEqual(extractCorrectionCandidates("機械倉庫学科", "機械創造工学科"), [
    { replaced: "機械倉庫学科", term: "機械創造工学科" },
  ]);
  assert.deepEqual(extractCorrectionCandidates("美容数", "ビオ数"), [
    { replaced: "美容数", term: "ビオ数" },
  ]);
});

test("standalone short names and homophones reach the judge", () => {
  for (const [replaced, term] of [["コーデックス", "Codex"], ["暗記", "Anki"], ["制定", "整定"]])
    assert.deepEqual(extractCorrectionCandidates(replaced, term), [{ replaced, term }]);
});
