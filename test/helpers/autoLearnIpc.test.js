const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { EventEmitter } = require("node:events");

// Load the real handler methods without Electron, model servers or a user profile.
const handlersPath = require.resolve("../../src/helpers/ipcHandlers");
const originalLoad = Module._load;
const broadcasts = [];
Module._load = function (request, parent, isMain) {
  if (parent?.filename === handlersPath) {
    if (request === "./windowBroadcast") {
      return { broadcastToWindows: (...args) => broadcasts.push(args) };
    }
    if (request === "./debugLogger") return { debug() {} };
    if (request === "./cloudChunkPolicy") {
      return { createUploadSlots: () => ({}), createTeardownGate: () => () => false };
    }
    if (request.startsWith(".") && request !== "../utils/correctionLearner") return {};
    if (request === "electron") return {};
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

function setup(t) {
  broadcasts.length = 0;
  const handler = Object.create(IPCHandlers.prototype);
  const dictionary = [];
  const saves = [];
  handler.textEditMonitor = new EventEmitter();
  handler._autoLearnEnabled = true;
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
  t.after(() => handler._cleanupTextEditMonitor());
  const edit = (newFieldValue) =>
    handler.textEditMonitor.emit("text-edited", {
      originalText: "この性的な情報を確認します。",
      newFieldValue,
    });
  return { handler, saves, edit };
}

test("a cleared or whitespace-only field flushes the pending correction once", (t) => {
  const { handler, saves, edit } = setup(t);
  edit("この静的な情報を確認します。");
  assert.equal(saves.length, 0);
  edit(" \n\t");
  assert.deepEqual(saves, [{ add: ["静的"], source: "learned" }]);
  assert.equal(handler._autoLearnDebounceTimer, null);
  assert.equal(handler._autoLearnLatestData, null);
  edit("");
  assert.equal(saves.length, 1);
  assert.deepEqual(broadcasts.map(([channel]) => channel), [
    "dictionary-updated",
    "corrections-learned",
  ]);
});

test("monitor stop flushes the latest candidate and cancels its debounce", (t) => {
  const { handler, saves, edit } = setup(t);
  edit("この静かな情報を確認します。");
  edit("この静的な情報を確認します。");
  handler.textEditMonitor.emit("monitoring-stopped");
  assert.deepEqual(saves, [{ add: ["静的"], source: "learned" }]);
  assert.equal(handler._autoLearnDebounceTimer, null);
});

test("ordinary non-empty edits still debounce and disabled learning discards them", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { handler, saves, edit } = setup(t);
  edit("この静的な情報を確認します。");
  t.mock.timers.tick(1499);
  assert.equal(saves.length, 0);
  t.mock.timers.tick(1);
  assert.equal(saves.length, 1);
  handler._autoLearnEnabled = false;
  edit("この私的な情報を確認します。");
  handler.textEditMonitor.emit("monitoring-stopped");
  assert.equal(saves.length, 1);
});

test("cleanup removes the stop listener and cancels pending work", (t) => {
  const { handler, edit } = setup(t);
  edit("この静的な情報を確認します。");
  handler._cleanupTextEditMonitor();
  assert.equal(handler.textEditMonitor.listenerCount("text-edited"), 0);
  assert.equal(handler.textEditMonitor.listenerCount("monitoring-stopped"), 0);
  assert.equal(handler._autoLearnLatestData, null);
});
