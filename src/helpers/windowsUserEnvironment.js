const { execFileSync } = require("node:child_process");

const MYVOICE_USER_VARIABLES = [
  "SONIOX_API_KEY",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "MYVOICE_INITIAL_DICTIONARY",
];
let loaded = false;

function fillWindowsUserEnvironment(env, registryText) {
  for (const line of registryText.split(/\r?\n/)) {
    const match = /^\s*(\S+)\s+REG_(?:EXPAND_)?SZ\s+(.*)$/.exec(line);
    if (!match) continue;
    const name = MYVOICE_USER_VARIABLES.find((key) => key.toLowerCase() === match[1].toLowerCase());
    if (name && !env[name]) env[name] = match[2].trim();
  }
}

function loadWindowsUserEnvironment() {
  if (loaded || process.platform !== "win32") return;
  loaded = true;
  if (MYVOICE_USER_VARIABLES.every((key) => process.env[key])) return;
  try {
    const text = execFileSync("reg.exe", ["query", "HKCU\\Environment"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 3000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    fillWindowsUserEnvironment(process.env, text);
  } catch {
    // Inherited environment and Settings keys still work if registry access fails.
  }
}

module.exports = { fillWindowsUserEnvironment, loadWindowsUserEnvironment };
