const fs = require("node:fs/promises");
const path = require("node:path");
const { applyDictionaryFileImport } = require("./dictionaryImport.js");
const { isDictionaryTerm } = require("./dictionaryGuards.js");

// Owned by main, so simultaneous renderer startups share one import/marker.
function createInitialDictionaryImporter({
  profilePath,
  database,
  getFilePath = () => process.env.MYVOICE_INITIAL_DICTIONARY,
}) {
  const marker = path.join(profilePath, "myvoice-initial-dictionary-imported.json");
  let pending;
  async function run() {
    const file = getFilePath()?.trim();
    if (!file) return { status: "unset", count: 0 };
    try {
      await fs.access(marker);
      return { status: "already-imported", count: 0 };
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    const words = await database.getDictionary();
    if (words.length) return { status: "nonempty", count: 0 };
    const text = await fs.readFile(file, "utf8");
    let written;
    const count = applyDictionaryFileImport(
      text,
      path.basename(file),
      {
        customDictionary: words,
        updateCustomDictionary: (changes) => {
          written = database.applyDictionaryChanges(changes);
        },
      },
      isDictionaryTerm
    );
    await written;
    await fs.mkdir(profilePath, { recursive: true });
    await fs.writeFile(`${marker}.tmp`, JSON.stringify({ imported: true, count }), { mode: 0o600 });
    await fs.rename(`${marker}.tmp`, marker);
    return { status: "imported", count };
  }
  return () => {
    if (!pending)
      pending = run().finally(() => {
        pending = null;
      });
    return pending;
  };
}

module.exports = { createInitialDictionaryImporter };
