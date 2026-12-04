const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const { EventEmitter } = require("node:events");

const handlersPath = require.resolve("../../src/helpers/ipcHandlers");
const originalLoad = Module._load;
let userData, httpCall;
const broadcasts = [];
Module._load = function (request, parent, isMain) {
  if (parent?.filename === handlersPath) {
    if (request === "./windowBroadcast") return { broadcastToWindows: (...args) => broadcasts.push(args) };
    if (request === "./debugLogger") return { debug() {}, warn() {} };
    if (request === "./cloudChunkPolicy") {
      return { createUploadSlots: () => ({}), createTeardownGate: () => () => false };
    }
    if (request.startsWith(".") && !["./autoLearnSession", "./autoLearnLog", "./correctionJudge"].includes(request)) return {};
    if (request === "electron") return { net: { fetch: (...args) => httpCall(...args) }, app: { getPath: () => userData } };
  }
  return originalLoad.call(this, request, parent, isMain);
};
let IPCHandlers;
try {
  IPCHandlers = require(handlersPath);
} finally {
  Module._load = originalLoad;
  delete require.cache[handlersPath];
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
const approveEdits = ({ candidates }) => candidates.map(({ id, replaced, term }) => ({
  id, keep: true, replaced, term, reason: "technical term or name with matching pronunciation",
}));
const rejectAll = ({ candidates }) => candidates.map(({ id }) => ({ id, keep: false, reason: "ordinary word or unfinished spelling" }));

function setup(t, originalText, reply = approveEdits) {
  userData = fs.mkdtempSync(path.join(os.tmpdir(), "myvoice-autolearn-test-"));
  const dir = userData;
  const previous = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "synthetic-test-key";
  broadcasts.length = 0;
  const calls = [], dictionary = [], saves = [];
  httpCall = async (_url, options) => {
    const data = JSON.parse(JSON.parse(options.body).input.slice("Data as json: ".length));
    calls.push(data);
    const verdicts = await reply(data);
    return { ok: true, json: async () => ({ output: [{ type: "message", content: [
      { type: "output_text", text: JSON.stringify({ verdicts }) },
    ] }] }) };
  };
  const handler = Object.create(IPCHandlers.prototype);
  const monitor = new EventEmitter();
  handler.textEditMonitor = monitor;
  handler.databaseManager = {
    getDictionary: () => [...dictionary],
    applyDictionaryChanges: ({ add }, source) => {
      saves.push({ add, source });
      dictionary.push(...add);
      return { success: true };
    },
  };
  handler.windowManager = { showDictationPanel() {} };
  handler._setupTextEditMonitor();
  const start = () => monitor.emit("monitoring-started", originalText);
  start();
  t.after(() => {
    handler._cleanupTextEditMonitor();
    if (previous === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { handler, monitor, start, calls, saves, dictionary,
    edit: (newFieldValue) => monitor.emit("text-edited", { originalText, newFieldValue }),
    type: (fragment, reading) => monitor.emit("text-typed", { originalText, fragment, reading }),
    stop: () => monitor.emit("monitoring-stopped"),
    logs: () => fs.readFileSync(path.join(dir, "logs", "autolearn.jsonl"), "utf8").trimEnd().split("\n").map((line) => JSON.parse(line)),
  };
}

test("only final typed fragments reach the single session judge", async (t) => {
  const session = setup(t, "架空の装置と例題を読みます。", rejectAll);
  for (const term of ["モンター", "DCモンター", "DCモーター", "suppl", "sup", "suprised"]) session.type(term);
  assert.equal(session.calls.length, 0);
  session.stop();
  await settle();
  assert.equal(session.calls.length, 1);
  assert.deepEqual(session.calls[0].candidates.map((item) => item.term), ["DCモーター", "suprised"]);
  assert.deepEqual(session.saves, []);
  const [decision] = session.logs();
  assert.equal(decision.skipped.length, 4);
  assert.deepEqual(decision.saved, []);
  assert.equal(decision.verdicts[1].reason, "ordinary word or unfinished spelling");
});

test("the last field value saves two vocabulary fixes together and toasts once on submit", async (t) => {
  const session = setup(t, "例題ではコーデックスと制定を比較します。");
  session.edit("例題ではCodeと制定を比較します。");
  session.edit("例題ではCodexと整定を比較します。");
  assert.equal(session.calls.length, 0);
  session.edit(" \n\t");
  session.edit("提出後の別の入力");
  session.stop();
  await settle();
  assert.equal(session.calls.length, 1);
  assert.deepEqual(session.calls[0].candidates, [
    { id: 0, replaced: "コーデックス", term: "Codex" },
    { id: 1, replaced: "制定", term: "整定" },
  ]);
  assert.deepEqual(session.saves, [{ add: ["Codex", "整定"], source: "learned" }]);
  assert.deepEqual(broadcasts, [["dictionary-updated", ["Codex", "整定"]], ["corrections-learned", ["Codex", "整定"]]]);
  const logs = session.logs();
  assert.equal(logs.length, 1);
  assert.deepEqual(logs[0].saved, ["Codex", "整定"]);
  assert.ok(!JSON.stringify(logs).includes("synthetic-test-key"));
});

test("one batch covers both paths and rejects an ordinary rewrite", async (t) => {
  const session = setup(t, "例題ではこの画面で監理を選びます。", rejectAll);
  session.edit("例題ではこの画面で管理を選びます。");
  session.type("他の画面");
  session.stop();
  await settle();
  const [input] = session.calls;
  assert.equal(input.finalText, "例題ではこの画面で管理を選びます。");
  assert.deepEqual(input.candidates.map((c) => c.term), ["管理", "他の画面"]);
  assert.equal(session.saves.length, 0);
  assert.equal(session.logs()[0].verdicts.length, 2);
});

test("only the first two valid keeps are saved and the cap is logged", async (t) => {
  const session = setup(t, "例題ではコーデックスと制定と暗記を比較します。");
  session.edit("例題ではCodexと整定とAnkiを比較します。");
  session.stop();
  await settle();
  assert.equal(session.calls[0].candidates.length, 3);
  assert.deepEqual(session.dictionary, ["Codex", "整定"]);
  assert.equal(session.logs()[0].verdicts[2].skipped, "session limit");
});

test("an invalid batch fails closed and writes one decision", async (t) => {
  const session = setup(t, "コーデックス", () => []);
  session.edit("Codex");
  session.stop();
  await settle();
  assert.deepEqual(session.saves, []);
  assert.equal(session.calls.length, 1);
  assert.equal(session.logs()[0].reason, "invalid judge response");
});

test("reverting the edit or just leaving the field logs a no-candidate session", async (t) => {
  const session = setup(t, "コーデックス");
  session.edit("Codex");
  session.edit("コーデックス");
  session.stop();
  session.start();
  session.stop();
  await settle();
  assert.equal(session.calls.length, 0);
  assert.deepEqual(session.logs().map((row) => row.reason), Array(2).fill("no eligible final correction"));
});

test("a later session and dictionary changes cannot duplicate an in-flight save", async (t) => {
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  const session = setup(t, "例題ではコーデックスと制定を比較します。", async (data) => {
    await wait;
    return approveEdits(data);
  });
  for (let i = 0; i < 2; i++) {
    session.edit("例題ではCodexと整定を比較します。");
    session.stop();
    if (i === 0) session.start();
  }
  session.dictionary.push("CODEX");
  release();
  await settle();
  assert.deepEqual(session.saves, [{ add: ["整定"], source: "learned" }]);
  assert.equal(session.logs().length, 2);
});

test("disabling learning invalidates pending verdicts and disposal detaches all listeners", async (t) => {
  const session = setup(t, "コーデックス");
  session.edit("Codex");
  session.stop();
  session.handler._correctionMonitor.cancel();
  await settle();
  assert.deepEqual(session.saves, []);
  assert.equal(session.logs()[0].reason, "learning cancelled");
  session.handler._cleanupTextEditMonitor();
  assert.deepEqual(session.monitor.eventNames(), []);
});
