const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { registerSonioxDictationIpc } = require("../../src/helpers/sonioxDictationIpc");

function harness(t) {
  const handlers = new Map();
  const ipcMain = new EventEmitter();
  ipcMain.handle = (name, fn) => handlers.set(name, fn);
  const app = new EventEmitter();
  const frames = [];
  const stream = {
    beginConnecting() {},
    connect: async () => {},
    sendAudio: (buffer) => frames.push(buffer),
    finalize: async () => ({ text: "完成", model: "stt-rt-v5" }),
    result: () => ({ text: "完成" }),
    disconnect: async () => {},
  };
  const owner = Object.assign(new EventEmitter(), { isDestroyed: () => false, send() {} });
  let tokenCalls = 0;
  const retire = registerSonioxDictationIpc({
    ipcMain,
    app,
    createStreaming: () => stream,
    getToken: async (_event, options) => {
      tokenCalls++;
      assert.equal(options.provider, "soniox-realtime");
      return "test-key";
    },
  });
  t.after(retire);
  return { handlers, ipcMain, app, stream, owner, frames, getTokenCalls: () => tokenCalls };
}

test("Soniox IPC does not bill idle warmups and rejects managed starts", async (t) => {
  const h = harness(t);
  assert.equal((await h.handlers.get("soniox-streaming-warmup")()).success, true);
  assert.equal(h.getTokenCalls(), 0);
  assert.equal(
    (await h.handlers.get("soniox-streaming-start")({ sender: h.owner }, { mode: "openwhispr" }))
      .success,
    false
  );
  assert.equal(h.getTokenCalls(), 0);
});

test("Soniox IPC binds audio/finalization to its owner and preserves classified errors", async (t) => {
  const h = harness(t);
  const event = { sender: h.owner };
  assert.equal(
    (await h.handlers.get("soniox-streaming-start")(event, { mode: "byok" })).success,
    true
  );
  h.ipcMain.emit("soniox-streaming-send", event, new Uint8Array([1, 2]));
  h.ipcMain.emit("soniox-streaming-send", { sender: {} }, new Uint8Array([3]));
  assert.equal(h.frames.length, 1);
  assert.equal((await h.handlers.get("soniox-streaming-finalize")({ sender: {} })).success, false);
  assert.deepEqual(await h.handlers.get("soniox-streaming-finalize")(event), {
    success: true,
    text: "完成",
    model: "stt-rt-v5",
  });
  h.stream.finalize = async () => {
    throw Object.assign(new Error("No credit"), {
      code: "PROVIDER_QUOTA_EXHAUSTED",
      messageKey: "providerErrors.quotaExhausted",
      messageParams: { provider: "Soniox" },
      settingsTarget: "speechToText",
    });
  };
  const failed = await h.handlers.get("soniox-streaming-finalize")(event);
  assert.equal(failed.code, "PROVIDER_QUOTA_EXHAUSTED");
  assert.equal(failed.messageParams.provider, "Soniox");
  assert.equal(failed.settingsTarget, "speechToText");
  h.owner.emit("destroyed");
  assert.equal((await h.handlers.get("soniox-streaming-finalize")(event)).success, false);
});
