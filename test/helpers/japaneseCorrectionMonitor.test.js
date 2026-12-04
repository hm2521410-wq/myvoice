const test = require("node:test");
const assert = require("node:assert/strict");
const TextEditMonitor = require("../../src/helpers/textEditMonitor");
const { extractCorrectionCandidates } = require("../../src/utils/correctionLearner");
const Module = require("node:module");
const { EventEmitter } = require("node:events");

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
  assert.deepEqual(extractCorrectionCandidates(events[0].originalText, events[0].newFieldValue), [
    { replaced: "性的", term: "静的" },
  ]);
  monitor._handleProcessStdoutChunk(`CHANGED_B64:${encode("別の先頭" + edited + suffix)}\n`);
  assert.equal(events.length, 1);
  monitor.stopMonitoring();
  assert.equal(monitor._initialFieldValue, null);
});

test("Windows editors reporting CRLF keep a multiline paste in correction mode", () => {
  const monitor = new TextEditMonitor();
  const original = "前の行です。\nこの性的な情報を確認します。";
  const edited = "前の行です。\nこの静的な情報を確認します。";
  const encode = (value) => Buffer.from(value).toString("base64");
  const events = [];
  monitor.currentOriginalText = original;
  monitor.on("text-edited", (event) => events.push(event));
  monitor._handleProcessLine(
    `INITIAL_VALUE_B64:${encode("既存の文。\r\n" + original.replaceAll("\n", "\r\n"))}`
  );
  monitor._handleProcessLine(
    `CHANGED_B64:${encode("既存の文。\r\n" + edited.replaceAll("\n", "\r\n"))}`
  );
  assert.deepEqual(events, [{ originalText: original, newFieldValue: edited }]);
  assert.deepEqual(extractCorrectionCandidates(original, events[0]?.newFieldValue), [{ replaced: "性的", term: "静的" }]);
  monitor.stopMonitoring();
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

test("monitor stop, timeout and a new dictation notify once before replacing the session", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const monitor = new TextEditMonitor();
  const stopped = [];
  monitor.on("monitoring-stopped", () => stopped.push(monitor.currentOriginalText));
  monitor.currentOriginalText = "first";
  monitor.timeout = setTimeout(() => monitor.stopMonitoring(), 30000);
  t.mock.timers.tick(30000);
  monitor.stopMonitoring();
  assert.deepEqual(stopped, [null]);
  monitor.currentOriginalText = "second";
  monitor.resolveBinary = () => null;
  monitor.startMonitoring("third");
  // The new session also ends immediately when its monitor is unavailable.
  assert.deepEqual(stopped, [null, null, null]);
});

test("child close flushes after final stdout and an old child's close cannot stop a new session", () => {
  const children = [];
  const modulePath = require.resolve("../../src/helpers/textEditMonitor");
  const cached = require.cache[modulePath];
  const load = Module._load;
  Module._load = function (request, parent, isMain) {
    if (parent?.filename === modulePath && request === "child_process") {
      return {
        spawn: () => {
          const child = new EventEmitter();
          child.stdout = new EventEmitter();
          child.stdout.setEncoding = () => {};
          child.stderr = new EventEmitter();
          child.stderr.setEncoding = () => {};
          child.stdin = { write() {}, end() {} };
          child.kill = () => {};
          children.push(child);
          return child;
        },
      };
    }
    return load.call(this, request, parent, isMain);
  };
  let Monitor;
  try {
    delete require.cache[modulePath];
    Monitor = require(modulePath);
  } finally {
    Module._load = load;
    require.cache[modulePath] = cached;
  }
  const monitor = new Monitor();
  monitor.resolveBinary = () => ({ command: "python3", args: [] });
  const events = [];
  monitor.on("text-edited", () => events.push("edit"));
  monitor.on("monitoring-stopped", () => events.push("stop"));
  monitor.startMonitoring("original");
  children[0].emit("exit", 0);
  children[0].stdout.emit("data", "INITIAL_VALUE:original\nCHANGED:corrected\n");
  children[0].emit("close", 0);
  assert.deepEqual(events, ["edit", "stop"]);
  monitor.startMonitoring("next");
  children[0].emit("close", 0);
  assert.equal(monitor.currentOriginalText, "next");
  monitor.stopMonitoring();
});

test("typed-only snapshots coalesce IME composition until clear or session end", () => {
  for (const initial of ["", " \t", "unrelated helper value"]) {
    const monitor = new TextEditMonitor();
    monitor.currentOriginalText = "制定時間とひまいの確認をお願いします。";
    const typed = [];
    const edited = [];
    monitor.on("text-typed", (event) => typed.push(event));
    monitor.on("text-edited", (event) => edited.push(event));
    monitor._handleProcessLine("INITIAL_VALUE:" + initial);
    for (const value of [
      "せ",
      "せいて",
      "整定",
      "",
      "",
      "ｔ",
      "と",
      "とのう",
      "とのうひんま",
      "と納品前",
      "",
    ]) {
      monitor._handleProcessLine("CHANGED_B64:" + Buffer.from(value).toString("base64"));
    }
    assert.deepEqual(
      typed.map((event) => event.fragment),
      ["整定", "と納品前"]
    );
    // The last kana-only composition is how the converted word sounds.
    assert.deepEqual(
      typed.map((event) => event.reading),
      ["せいて", "とのうひんま"]
    );
    monitor._handleProcessLine("CHANGED:最後の単語");
    monitor.stopMonitoring();
    monitor.stopMonitoring();
    assert.deepEqual(
      typed.map((event) => event.fragment),
      ["整定", "と納品前", "最後の単語"]
    );
    assert.equal(edited.length, 0);
    assert.ok(
      typed.every((event) => event.originalText === "制定時間とひまいの確認をお願いします。")
    );
  }
});

test("a paste that lands after the empty first read is fenced as an edit, not typed text", () => {
  const monitor = new TextEditMonitor();
  monitor.currentOriginalText = "制定時間を確認します。";
  const typed = [];
  const edited = [];
  monitor.on("text-typed", (event) => typed.push(event));
  monitor.on("text-edited", (event) => edited.push(event));
  monitor._handleProcessLine("INITIAL_VALUE:");
  monitor._handleProcessLine("CHANGED:制定時間を確認します。");
  monitor._handleProcessLine("CHANGED:整定時間を確認します。");
  monitor.stopMonitoring();
  assert.equal(typed.length, 0);
  assert.deepEqual(
    edited.map((event) => event.newFieldValue),
    ["整定時間を確認します。"]
  );
});

test("whole-document anchors retain the pasted edit despite changes before and after it", () => {
  const monitor = new TextEditMonitor();
  const original = "この性的な情報を確認します。";
  const edited = "この静的な情報を確認します。";
  const before = "前の段落はもともとの文章です。ここは十分に長い直前の文脈として残る部分です。";
  const after =
    "文書の後半へ続く変更されない独自の文脈を十分な長さで置きます。後の段落はもともとの文章です。";
  monitor.currentOriginalText = original;
  monitor._setInitialFieldValue(before + original + after);
  const events = [];
  monitor.on("text-edited", (event) => events.push(event));
  monitor._emitTextEdited(
    before.replace("前の段落", "修正済みの前の段落") +
      edited +
      after.replace("後の段落", "修正済みの後の段落")
  );
  assert.deepEqual(events, [{ originalText: original, newFieldValue: edited }]);
  assert.deepEqual(extractCorrectionCandidates(original, events[0].newFieldValue), [{ replaced: "性的", term: "静的" }]);
  monitor.stopMonitoring();
});

test("trimmed leading newline and whitespace at anchor edges do not discard the correction", () => {
  for (const [prefix, suffix, newPrefix, newSuffix] of [
    ["\n", "", "", ""],
    ["\n前の段落。 \n", "\n 後の段落。 \n", "前の段落。", "後の段落。"],
    ["", "\n", "", ""],
  ]) {
    const monitor = new TextEditMonitor();
    const originalText = "この性的な情報を確認します。";
    const newFieldValue = "この静的な情報を確認します。";
    monitor.currentOriginalText = originalText;
    monitor._setInitialFieldValue(prefix + originalText + suffix);
    const events = [];
    monitor.on("text-edited", (event) => events.push(event));
    monitor._emitTextEdited(newPrefix + newFieldValue + newSuffix);
    assert.deepEqual(events, [{ originalText, newFieldValue }]);
    monitor.stopMonitoring();
  }
});

test("missing, overlapping or repeated document anchors are skipped", () => {
  const monitor = new TextEditMonitor();
  monitor.currentOriginalText = "この性的な情報を確認します。";
  monitor._setInitialFieldValue("前の文脈。" + monitor.currentOriginalText + "後の文脈。");
  const events = [];
  monitor.on("text-edited", (event) => events.push(event));
  for (const value of [
    "別の文脈。この静的な情報を確認します。後の文脈。追記",
    "前の文脈。前の文脈。この静的な情報を確認します。後の文脈。追記",
    "前の文脈。この静的な情報を確認します。後の文脈。後の文脈。追記",
    "後の文脈。前の文脈。この静的な情報を確認します。",
  ])
    monitor._emitTextEdited(value);
  assert.equal(events.length, 0);
  assert.equal(monitor._extractAnchoredSpan("aaaaXafter", "aaa", "after"), null);
  monitor.stopMonitoring();
});
