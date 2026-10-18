const WebSocket = require("ws");
const {
  providerError,
  providerHttpError,
  PROVIDER_ERROR_CODES: C,
} = require("./providerHttpErrors");

// Verified against https://soniox.com/docs/api-reference/stt/websocket-api
// and /stt/models on 2026-10-18. Credentials belong in the handshake, not JSON.
const SONIOX_ENDPOINT = "wss://stt-rt.soniox.com/transcribe-websocket";
const SONIOX_MODEL = "stt-rt-v5";
// Soniox allows 8,000 tokens (~10,000 characters), but publishes no tokenizer.
// Bound serialized UTF-8 bytes conservatively, including the JSON overhead,
// rather than assuming Japanese has the same tokens/character ratio as English.
const CONTEXT_BYTE_LIMIT = 7500;
const MAX_BUFFER_BYTES = 16000 * 2 * 3;
const errorContext = { provider: "Soniox", surface: "transcription", model: SONIOX_MODEL };

function buildSonioxConfig({ keyterms = [], sampleRate = 16000 } = {}, onTruncated = () => {}) {
  const terms = [];
  const seen = new Set();
  let omitted = 0;
  // Settings appends newly added words; newest additions get first claim on
  // the context budget. There is no last-used timestamp in the upstream store.
  for (const value of [...(Array.isArray(keyterms) ? keyterms : [])].reverse()) {
    if (typeof value !== "string") continue;
    const term = value.trim();
    if (!term || seen.has(term)) continue;
    seen.add(term);
    if (
      Buffer.byteLength(JSON.stringify({ terms: [...terms, term] }), "utf8") > CONTEXT_BYTE_LIMIT
    ) {
      omitted++;
    } else {
      terms.push(term);
    }
  }
  if (omitted) onTruncated({ included: terms.length, omitted, byteLimit: CONTEXT_BYTE_LIMIT });
  return {
    model: SONIOX_MODEL,
    audio_format: "pcm_s16le",
    sample_rate: sampleRate,
    num_channels: 1,
    language_hints: ["ja", "en"],
    enable_endpoint_detection: true,
    ...(terms.length ? { context: { terms } } : {}),
  };
}

class SonioxStreaming {
  constructor({ createSocket, logger, connectTimeoutMs = 10000, finalizeTimeoutMs = 5000 } = {}) {
    this.createSocket =
      createSocket ||
      ((token) =>
        new WebSocket(SONIOX_ENDPOINT, {
          headers: { Authorization: `Bearer ${token}` },
        }));
    this.logger = logger;
    this.connectTimeoutMs = connectTimeoutMs;
    this.finalizeTimeoutMs = finalizeTimeoutMs;
    this.ws = null;
    this.isConnected = false;
    this.isConnecting = false;
    this.buffer = [];
    this.bufferBytes = 0;
    this.audioBytesSent = 0;
    this.text = "";
    this.failure = null;
    this.finished = false;
    this.finalPromise = null;
  }

  beginConnecting() {
    this.isConnecting = true;
  }

  async connect({ token, ...options }) {
    if (!token) throw providerError(C.KEY_MISSING, errorContext);
    if (this.failure) throw this.failure;
    this.isConnecting = true;
    const config = buildSonioxConfig(options, (details) => {
      this.logger?.debug("Soniox dictionary context truncated", details, "streaming");
    });
    try {
      await new Promise((resolve, reject) => {
        this.connectReject = reject;
        this.connectTimer = setTimeout(
          () => this.fail(providerError(C.TIMEOUT, errorContext)),
          this.connectTimeoutMs
        );
        const socket = this.createSocket(token);
        this.ws = socket;
        socket.on("open", () => {
          if (this.ws !== socket || this.failure) return;
          try {
            socket.send(JSON.stringify(config));
            this.isConnecting = false;
            this.isConnected = true;
            for (const chunk of this.buffer) this.sendAudio(chunk);
            this.buffer = [];
            this.bufferBytes = 0;
            clearTimeout(this.connectTimer);
            this.connectReject = null;
            this.keepaliveTimer = setInterval(() => {
              try {
                if (this.isConnected && !this.finalPromise)
                  socket.send(JSON.stringify({ type: "keepalive" }));
              } catch {
                this.fail(providerError(C.UNREACHABLE, errorContext));
              }
            }, 10000);
            resolve();
          } catch {
            this.fail(providerError(C.UNREACHABLE, errorContext));
          }
        });
        socket.on("message", (data) => {
          if (this.ws !== socket || this.failure) return;
          try {
            this.handleMessage(JSON.parse(data.toString()));
          } catch {
            this.fail(providerError(C.ERROR, errorContext));
          }
        });
        socket.on("unexpected-response", (_request, response) => {
          response.resume();
          this.fail(providerHttpError({ ...errorContext, status: response.statusCode }));
        });
        socket.on("error", () => this.fail(providerError(C.UNREACHABLE, errorContext)));
        socket.on("close", () => {
          if (this.ws !== socket) return;
          this.isConnected = false;
          if (!this.finished) this.fail(providerError(C.UNREACHABLE, errorContext));
        });
      });
    } catch (error) {
      this.fail(error.messageKey ? error : providerError(C.UNREACHABLE, errorContext));
      throw this.failure;
    }
  }

  handleMessage(message) {
    if (message.error_code || message.error_type) {
      const type = message.error_type || "";
      const status =
        Number(message.error_code) ||
        (/balance_exhausted|budget_exhausted/.test(type)
          ? 402
          : type === "unauthenticated"
            ? 401
            : type === "permission_denied"
              ? 403
              : type === "limit_exceeded"
                ? 429
                : 500);
      this.fail(providerHttpError({ ...errorContext, status }));
      return;
    }
    let partial = "";
    let addedFinal = false;
    for (const token of message.tokens || []) {
      // Endpoint/manual-finalization markers are protocol, not dictated text.
      if (typeof token.text !== "string" || token.text === "<end>" || token.text === "<fin>")
        continue;
      if (token.is_final) {
        this.text += token.text;
        addedFinal = true;
      } else {
        partial += token.text;
      }
    }
    if (addedFinal) this.onFinalTranscript?.(this.text);
    if (message.tokens) this.onPartialTranscript?.(partial ? this.text + partial : "");
    if (message.finished) {
      this.finished = true;
      clearTimeout(this.finalTimer);
      clearInterval(this.keepaliveTimer);
      const result = this.result();
      this.finalResolve?.(result);
      this.onSessionEnd?.(result);
    }
  }

  sendAudio(buffer) {
    if (this.failure || this.finalPromise || this.finished) return false;
    if (this.isConnected && this.ws?.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(buffer);
        this.audioBytesSent += buffer.length;
        return true;
      } catch {
        this.fail(providerError(C.UNREACHABLE, errorContext));
        return false;
      }
    }
    if (this.isConnecting) {
      if (this.bufferBytes + buffer.length > MAX_BUFFER_BYTES) {
        this.fail(providerError(C.TIMEOUT, errorContext));
        return false;
      }
      this.buffer.push(buffer);
      this.bufferBytes += buffer.length;
      return true;
    }
    return false;
  }

  result() {
    return { text: this.text, model: SONIOX_MODEL, audioBytesSent: this.audioBytesSent };
  }

  finalize() {
    if (this.failure) return Promise.reject(this.failure);
    if (this.finished) return Promise.resolve(this.result());
    if (this.finalPromise) return this.finalPromise;
    if (!this.isConnected) return Promise.reject(providerError(C.UNREACHABLE, errorContext));
    this.finalPromise = new Promise((resolve, reject) => {
      this.finalResolve = resolve;
      this.finalReject = reject;
      this.finalTimer = setTimeout(
        () => this.fail(providerError(C.TIMEOUT, errorContext)),
        this.finalizeTimeoutMs
      );
      try {
        // End the recording and wait for finished:true. Unlike manual finalize,
        // this flushes all trailing audio and ends billing for this session.
        this.ws.send("");
      } catch {
        this.fail(providerError(C.UNREACHABLE, errorContext));
      }
    });
    return this.finalPromise;
  }

  fail(error) {
    if (this.failure || this.finished) return;
    this.failure = error;
    this.connectReject?.(error);
    this.finalReject?.(error);
    this.close();
    this.onError?.(error);
  }

  close() {
    clearTimeout(this.connectTimer);
    clearTimeout(this.finalTimer);
    clearInterval(this.keepaliveTimer);
    const socket = this.ws;
    this.ws = null;
    this.isConnected = false;
    this.isConnecting = false;
    this.buffer = [];
    this.bufferBytes = 0;
    socket?.terminate();
  }

  async disconnect() {
    // finalize() owns the acknowledged flush; disconnect is also used for Esc.
    this.connectReject?.(providerError(C.UNREACHABLE, errorContext));
    this.finalReject?.(providerError(C.UNREACHABLE, errorContext));
    this.close();
    return this.result();
  }
}

module.exports = { SonioxStreaming, buildSonioxConfig, SONIOX_MODEL, CONTEXT_BYTE_LIMIT };
