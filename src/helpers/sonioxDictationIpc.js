const { SonioxStreaming } = require("./sonioxStreaming");
const { ipcErrorFields } = require("./ipcErrorFields");
const { fetchSonioxBalance } = require("./sonioxBalance");

// Dictation only: no meeting registration and no socket held/billed while idle.
function registerSonioxDictationIpc({ ipcMain, app, getToken, logger, createStreaming }) {
  let active = null;
  let starting = false;
  const owns = (event) => active?.owner === event.sender;
  const retire = () => {
    const previous = active;
    active = null;
    if (previous) {
      previous.owner.removeListener("destroyed", previous.onDestroyed);
      previous.stream.disconnect().catch(() => {});
    }
  };
  const failure = (error) => ({ success: false, ...ipcErrorFields(error) });
  ipcMain.handle("soniox-streaming-warmup", () => ({ success: true }));
  ipcMain.handle("soniox-balance", () =>
    fetchSonioxBalance({ key: process.env.SONIOX_ORG_API_KEY })
  );
  ipcMain.handle("soniox-streaming-start", async (event, options = {}) => {
    if (starting) return { success: false, error: "Operation in progress" };
    if (options.mode !== "byok") return { success: false, error: "Soniox requires BYOK" };
    starting = true;
    retire();
    const stream = createStreaming?.() || new SonioxStreaming({ logger });
    const owner = event.sender;
    const emit = (channel, payload) => {
      if (active?.stream === stream && !owner.isDestroyed()) owner.send(channel, payload);
    };
    const onDestroyed = () => retire();
    active = { owner, stream, onDestroyed };
    owner.once("destroyed", onDestroyed);
    stream.onPartialTranscript = (text) => emit("soniox-partial-transcript", text);
    stream.onFinalTranscript = (text) => emit("soniox-final-transcript", text);
    // Keep all classified fields across Electron's serialization boundary.
    stream.onError = (error) => emit("soniox-error", ipcErrorFields(error));
    stream.onSessionEnd = (result) => emit("soniox-session-end", result);
    stream.beginConnecting();
    try {
      const token = await getToken(event, { mode: "byok", provider: "soniox-realtime" });
      if (active?.stream !== stream) return { success: false, error: "Recording cancelled" };
      await stream.connect({ token, keyterms: options.keyterms, sampleRate: 16000 });
      return { success: true };
    } catch (error) {
      if (active?.stream === stream) retire();
      return failure(error);
    } finally {
      starting = false;
    }
  });
  ipcMain.on("soniox-streaming-send", (event, buffer) => {
    if (owns(event)) active.stream.sendAudio(Buffer.from(buffer));
  });
  ipcMain.handle("soniox-streaming-finalize", async (event) => {
    if (!owns(event)) return { success: false, error: "No Soniox recording is active" };
    try {
      return { success: true, ...(await active.stream.finalize()) };
    } catch (error) {
      return failure(error);
    }
  });
  ipcMain.handle("soniox-streaming-stop", async (event) => {
    if (!owns(event)) return { success: true, text: "" };
    const stream = active.stream;
    const result = stream.failure ? failure(stream.failure) : { success: true, ...stream.result() };
    retire();
    return result;
  });
  app.on?.("before-quit", retire);
  return retire;
}

module.exports = { registerSonioxDictationIpc };
