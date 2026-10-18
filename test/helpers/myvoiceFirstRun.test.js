const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { captureMyvoiceSettings, myvoiceDefaults } = require("../../src/helpers/myvoiceDefaults.js");
const { createInitialDictionaryImporter } = require("../../src/helpers/initialDictionary.js");
const { fillWindowsUserEnvironment } = require("../../src/helpers/windowsUserEnvironment.js");
const snapshot = (values = {}) => captureMyvoiceSettings({ getItem: (key) => values[key] ?? null });

test("fresh profile uses Soniox, Japanese/English, turbo fallback and the Luna chain", () => {
  const { patch, preconfigured } = myvoiceDefaults(snapshot(), true);
  assert.equal(preconfigured, true);
  assert.equal(patch.cloudTranscriptionProvider, "soniox");
  assert.equal(patch.cloudTranscriptionModel, "stt-rt-v5");
  assert.equal(patch.transcriptionMode, "providers");
  assert.equal(patch.cloudTranscriptionMode, "byok");
  assert.equal(patch.useLocalWhisper, false);
  assert.equal(patch.preferredLanguage, "ja");
  assert.deepEqual(patch.spokenLanguages, ["ja", "en"]);
  assert.equal(patch.localTranscriptionProvider, "whisper");
  assert.equal(patch.fallbackWhisperModel, "turbo");
  assert.equal(patch.whisperModel, "turbo");
  assert.equal(patch.allowLocalFallback, true);
  assert.equal(patch.useCleanupModel, true);
  assert.equal(patch.cleanupMode, "providers");
  assert.equal(patch.cleanupProvider, "openai");
  assert.equal(patch.cleanupModel, "gpt-5.6-luna");
  assert.equal(patch.cleanupProviderOrder, "openai,gemini,gemini-lite");
  assert.equal(patch.floatingIconAutoHide, true);
});

test("defaults preserve saved false, empty strings, language, model and provider selections", () => {
  const saved = {
    useLocalWhisper: "true",
    preferredLanguage: "en",
    spokenLanguages: "[]",
    whisperModel: "base",
    localTranscriptionProvider: "parakeet",
    allowLocalFallback: "false",
    useCleanupModel: "false",
    cleanupProvider: "anthropic",
    cleanupModel: "hand-picked",
    cleanupProviderOrder: "gemini",
    fallbackWhisperModel: "",
    cloudTranscriptionModel: "saved",
  };
  const { patch, preconfigured } = myvoiceDefaults(snapshot(saved), true);
  assert.equal(preconfigured, false);
  for (const key of Object.keys(saved)) assert.equal(patch[key], undefined, key);
  assert.equal(patch.transcriptionMode, undefined);
  assert.equal(patch.cleanupMode, undefined);
  assert.equal(
    myvoiceDefaults(snapshot({ reasoningProvider: "custom" }), true).patch.cleanupModel,
    undefined
  );
  assert.equal(myvoiceDefaults(snapshot(), false).patch.cloudTranscriptionProvider, undefined);
});

test("HKCU fallback copies only recognized variables and never overrides inherited values", () => {
  const env = { OPENAI_API_KEY: "inherited" };
  fillWindowsUserEnvironment(
    env,
    "  OPENAI_API_KEY REG_SZ other\n  soniox_api_key REG_SZ mock\n  MYVOICE_INITIAL_DICTIONARY REG_SZ C:\\temp dir\\words.json\n  UNRELATED REG_SZ ignored"
  );
  assert.deepEqual(env, {
    OPENAI_API_KEY: "inherited",
    SONIOX_API_KEY: "mock",
    MYVOICE_INITIAL_DICTIONARY: "C:\\temp dir\\words.json",
  });
});

async function fixture(t) {
  const profilePath = await fs.mkdtemp(path.join(os.tmpdir(), "myvoice-profile-"));
  t.after(() => fs.rm(profilePath, { recursive: true, force: true }));
  const file = path.join(profilePath, "synthetic.json");
  const wordsFile = path.join(profilePath, "dictionary.json");
  await fs.writeFile(wordsFile, "[]");
  let writes = 0;
  const database = {
    getDictionary: async () => JSON.parse(await fs.readFile(wordsFile, "utf8")),
    applyDictionaryChanges: async ({ add }) => {
      writes++;
      await fs.writeFile(wordsFile, JSON.stringify(add));
    },
  };
  const options = { profilePath, database, getFilePath: () => file };
  return { profilePath, file, wordsFile, database, options, writes: () => writes };
}

test("temporary profile imports guarded terms once, including after deletion and relaunch", async (t) => {
  const f = await fixture(t);
  const previousFile = process.env.MYVOICE_INITIAL_DICTIONARY;
  process.env.MYVOICE_INITIAL_DICTIONARY = f.file;
  t.after(() => {
    if (previousFile === undefined) delete process.env.MYVOICE_INITIAL_DICTIONARY;
    else process.env.MYVOICE_INITIAL_DICTIONARY = previousFile;
  });
  await fs.writeFile(
    f.file,
    JSON.stringify({ words: [" Soniox ", "soniox", "静的", "", "x", "=", "123"] })
  );
  const profile = { profilePath: f.profilePath, database: f.database };
  const run = createInitialDictionaryImporter(profile);
  const [a, b] = await Promise.all([run(), run()]);
  assert.deepEqual(a, { status: "imported", count: 2 });
  assert.deepEqual(b, a);
  assert.deepEqual(await f.database.getDictionary(), ["Soniox", "静的"]);
  assert.equal(f.writes(), 1);
  await fs.writeFile(f.wordsFile, "[]");
  assert.equal((await createInitialDictionaryImporter(profile)()).status, "already-imported");
  assert.deepEqual(await f.database.getDictionary(), []);
  assert.equal(f.writes(), 1);
});

test("unset, unreadable, invalid files and failed saves never latch the import", async (t) => {
  const f = await fixture(t);
  assert.equal(
    (await createInitialDictionaryImporter({ ...f.options, getFilePath: () => "" })()).status,
    "unset"
  );
  const run = createInitialDictionaryImporter(f.options);
  await assert.rejects(run());
  await fs.writeFile(f.file, '{"invalid":true}');
  await assert.rejects(run());
  await fs.writeFile(f.file, '["Synthetic"]');
  await assert.rejects(
    createInitialDictionaryImporter({
      ...f.options,
      database: {
        ...f.database,
        applyDictionaryChanges: async () => {
          throw Error("disk unavailable");
        },
      },
    })()
  );
  assert.equal((await run()).status, "imported");
});

test("a nonempty temporary dictionary is preserved; text import uses the same path", async (t) => {
  const f = await fixture(t);
  await fs.writeFile(f.wordsFile, '["Existing"]');
  assert.equal((await createInitialDictionaryImporter(f.options)()).status, "nonempty");
  assert.equal(f.writes(), 0);
  const file = path.join(f.profilePath, "synthetic.txt");
  await fs.writeFile(file, " Alpha\nalpha\nBeta\n=\n");
  await fs.writeFile(f.wordsFile, "[]");
  assert.equal(
    (await createInitialDictionaryImporter({ ...f.options, getFilePath: () => file })()).count,
    2
  );
});
