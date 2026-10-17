const test = require("node:test");
const assert = require("node:assert/strict");
const TextEditMonitor = require("../../src/helpers/textEditMonitor");
const { extractCorrections } = require("../../src/utils/correctionLearner");

test("Windows UTF-8 monitor protocol learns only from the cleaned text's pasted span", () => {
  const monitor = new TextEditMonitor();
  const cleaned = "この性的な情報を確認します。";
  const edited = "この静的な情報を確認します。";
  const prefix = "既存の長い文書です。\n前からある内容です。\n";
  const suffix = "\nこの後にも既存の内容があります。";
  monitor.currentOriginalText = cleaned;
  const events = [];
  monitor.on("text-edited", (event) => events.push(event));
  const encode = (value) => Buffer.from(value).toString("base64");
  const initial = `INITIAL_VALUE_B64:${encode(prefix + cleaned + suffix)}\r\n`;
  const changed = `CHANGED_B64:${encode(prefix + edited + suffix)}\r\n`;
  // Child stdout chunks may split a protocol line at any byte boundary.
  monitor._handleProcessStdoutChunk(initial.slice(0, 17));
  monitor._handleProcessStdoutChunk(initial.slice(17) + changed);
  assert.deepEqual(events, [{ originalText: cleaned, newFieldValue: edited }]);
  assert.deepEqual(extractCorrections(events[0].originalText, events[0].newFieldValue, []), [
    "静的",
  ]);
  monitor._handleProcessStdoutChunk(`CHANGED_B64:${encode("別の先頭" + edited + suffix)}\n`);
  assert.equal(events.length, 1);
  monitor.stopMonitoring();
  assert.equal(monitor._initialFieldValue, null);
});

test("Windows unsupported UIA targets stop monitoring without a correction event", () => {
  for (const status of ["NO_VALUE", "NO_ELEMENT"]) {
    const monitor = new TextEditMonitor();
    monitor.currentOriginalText = "清書した文章です。";
    let events = 0;
    monitor.on("text-edited", () => events++);
    monitor._handleProcessStdoutChunk(status + "\n");
    assert.equal(monitor.currentOriginalText, null);
    assert.equal(events, 0);
  }
});
