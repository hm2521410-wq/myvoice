const test = require("node:test");
const assert = require("node:assert/strict");
const { once, EventEmitter } = require("node:events");
const WebSocket = require("ws");
const {
  SonioxStreaming,
  buildSonioxConfig,
  SONIOX_MODEL,
  CONTEXT_BYTE_LIMIT,
} = require("../../src/helpers/sonioxStreaming");

test("Soniox config declares mixed Japanese/English and raw worklet PCM", () => {
  const config = buildSonioxConfig({
    language: "ja",
    model: "stale-model",
    keyterms: [" 静的 ", "Aqua Voice", "", "静的"],
  });
  assert.equal(config.model, SONIOX_MODEL);
  assert.deepEqual(config.language_hints, ["ja", "en"]);
  assert.equal(config.language_hints_strict, undefined);
  assert.deepEqual(config.context.terms, ["静的", "Aqua Voice"]);
  assert.equal(config.api_key, undefined);
  assert.equal(config.audio_format, "pcm_s16le");
  assert.equal(config.sample_rate, 16000);
  assert.equal(config.num_channels, 1);
  assert.equal(buildSonioxConfig().context, undefined);
});

test("Soniox context bounds serialized UTF-8 bytes, retaining newest terms and reporting counts only", () => {
  const words = Array.from({ length: 1000 }, (_, i) => `専門用語${i}`);
  const reports = [];
  const { context } = buildSonioxConfig({ keyterms: words }, (data) => reports.push(data));
  assert.equal(context.terms[0], words.at(-1));
  assert.ok(Buffer.byteLength(JSON.stringify(context)) <= CONTEXT_BYTE_LIMIT);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].included + reports[0].omitted, words.length);
  assert.deepEqual(Object.keys(reports[0]).sort(), ["byteLimit", "included", "omitted"]);
});

async function mockServer(t, onMessage) {
  const server = new WebSocket.WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(server, "listening");
  server.on("connection", (socket, request) =>
    socket.on("message", (data, binary) => onMessage(socket, data, binary, request))
  );
  const stream = new SonioxStreaming({
    createSocket: (token) =>
      new WebSocket(`ws://127.0.0.1:${server.address().port}`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
    finalizeTimeoutMs: 100,
  });
  t.after(async () => {
    await stream.disconnect();
    for (const socket of server.clients) socket.terminate();
    await new Promise((resolve) => server.close(resolve));
  });
  return stream;
}

test("Soniox socket queues opening audio, replaces partials, concatenates final tokens without inserted spaces, and flushes the tail", async (t) => {
  const partials = [];
  const finals = [];
  let binaryFrames = 0;
  let endFrames = 0;
  const stream = await mockServer(t, (socket, data, binary, request) => {
    assert.equal(request.headers.authorization, "Bearer mock-key");
    if (binary) {
      binaryFrames++;
      socket.send(JSON.stringify({ tokens: [{ text: "誤り", is_final: false }] }));
      socket.send(
        JSON.stringify({
          tokens: [
            { text: "明日", is_final: true },
            { text: " meeting", is_final: false },
          ],
        })
      );
    } else if (data.toString() === "") {
      endFrames++;
      socket.send(
        JSON.stringify({
          tokens: [
            { text: "のmeeting", is_final: true },
            { text: "です。", is_final: true },
            { text: "<end>", is_final: true },
            { text: "<fin>", is_final: true },
          ],
        })
      );
      socket.send(JSON.stringify({ finished: true, tokens: [] }));
      socket.close();
    } else {
      assert.equal(JSON.parse(data).model, SONIOX_MODEL);
    }
  });
  stream.onPartialTranscript = (text) => partials.push(text);
  stream.onFinalTranscript = (text) => finals.push(text);
  stream.beginConnecting();
  assert.equal(stream.sendAudio(Buffer.alloc(3200)), true);
  await stream.connect({ token: "mock-key" });
  const first = stream.finalize();
  assert.equal(stream.finalize(), first);
  const result = await first;
  assert.equal(result.text, "明日のmeetingです。");
  assert.equal(result.audioBytesSent, 3200);
  assert.equal(binaryFrames, 1);
  assert.equal(endFrames, 1);
  assert.deepEqual(finals, ["明日", "明日のmeetingです。"]);
  assert.ok(partials.includes("明日 meeting"));
  assert.equal(stream.sendAudio(Buffer.alloc(2)), false);
});

for (const [status, code] of [
  [401, "PROVIDER_AUTH_FAILED"],
  [402, "PROVIDER_QUOTA_EXHAUSTED"],
  [429, "PROVIDER_RATE_LIMITED"],
]) {
  test(`Soniox classifies protocol status ${status} and does not expose server text`, async (t) => {
    const stream = await mockServer(t, (socket) => {
      socket.send(
        JSON.stringify({ error_code: status, error_message: "private-key-and-transcript" })
      );
    });
    const error = new Promise((resolve) => {
      stream.onError = resolve;
    });
    await stream.connect({ token: "mock-key" });
    assert.equal((await error).code, code);
    await assert.rejects(stream.finalize(), { code });
    assert.ok(!stream.failure.message.includes("private-key"));
  });
}

test("Soniox finalization timeout rejects instead of treating partial text as a completed recording", async (t) => {
  const stream = await mockServer(t, () => {});
  await stream.connect({ token: "mock-key" });
  await assert.rejects(stream.finalize(), { code: "PROVIDER_TIMEOUT" });
  assert.equal(stream.isConnected, false);
});

test("Soniox dropped connection is classified as unreachable", async (t) => {
  const stream = await mockServer(t, (socket) => socket.terminate());
  const error = new Promise((resolve) => {
    stream.onError = resolve;
  });
  await stream.connect({ token: "mock-key" });
  assert.equal((await error).code, "PROVIDER_UNREACHABLE");
});

test("Soniox connection timeout and bounded queue release resources", async () => {
  const socket = Object.assign(new EventEmitter(), {
    terminate() {},
    readyState: WebSocket.CONNECTING,
  });
  const stream = new SonioxStreaming({ createSocket: () => socket, connectTimeoutMs: 10 });
  await assert.rejects(stream.connect({ token: "mock-key" }), { code: "PROVIDER_TIMEOUT" });
  assert.equal(stream.ws, null);
  const queued = new SonioxStreaming();
  queued.beginConnecting();
  assert.equal(queued.sendAudio(Buffer.alloc(96001)), false);
  assert.equal(queued.failure.code, "PROVIDER_TIMEOUT");
});
