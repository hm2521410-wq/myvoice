const fs = require("node:fs");
const path = require("node:path");

const MAX_BYTES = 1024 * 1024;

function appendAutoLearnDecision(userData, decision, env = process.env) {
  // Candidates and model reasons are untrusted strings too. A pasted key or
  // authorization header must not enter the local audit file.
  const keys = Object.keys(env).filter((name) => name.endsWith("_API_KEY")).map((name) => env[name]).filter(Boolean);
  const redact = (_field, value) => {
    if (typeof value !== "string") return value;
    if (/\b(?:authorization|x-goog-api-key|x-api-key)\s*:/i.test(value)) return "[redacted header]";
    return keys.reduce((safe, key) => safe.replaceAll(key, "[redacted]"), value);
  };
  const dir = path.join(userData, "logs");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "autolearn.jsonl");
  const timestamp = new Date().toISOString();
  let line = Buffer.from(JSON.stringify({ timestamp, ...decision }, redact) + "\n");
  if (line.length > MAX_BYTES) {
    line = Buffer.from(JSON.stringify({
      timestamp, reason: decision.reason, saved: decision.saved,
      candidateCount: decision.candidates.length, details: "session detail exceeds log capacity",
    }, redact) + "\n");
  }
  const size = fs.statSync(file, { throwIfNoEntry: false })?.size || 0;
  if (size + line.length <= MAX_BYTES) {
    fs.appendFileSync(file, line, { mode: 0o600 });
    return;
  }

  // Compact in chunks and retain whole UTF-8 JSON lines across rotation.
  const tail = Buffer.alloc(Math.min(size, MAX_BYTES >> 1, MAX_BYTES - line.length));
  const fd = fs.openSync(file, "r");
  try {
    fs.readSync(fd, tail, 0, tail.length, size - tail.length);
  } finally {
    fs.closeSync(fd);
  }
  const newline = tail.indexOf(0x0a);
  const retained = newline < 0 ? Buffer.alloc(0) : tail.subarray(newline + 1);
  fs.writeFileSync(file + ".tmp", Buffer.concat([retained, line]), { mode: 0o600 });
  fs.renameSync(file + ".tmp", file);
}

module.exports = { appendAutoLearnDecision };
