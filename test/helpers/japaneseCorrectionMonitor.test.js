const test = require("node:test");
const assert = require("node:assert/strict");
const TextEditMonitor = require("../../src/helpers/textEditMonitor");
const { extractCorrections } = require("../../src/utils/correctionLearner");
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
  assert.deepEqual(stopped, [null, null]);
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
