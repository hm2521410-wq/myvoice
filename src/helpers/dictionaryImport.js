/**
 * Split a bulk-import paste into dictionary words.
 * Accepts comma-separated values, one word per line, or a mix of both.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function parseDictionaryImportText(text) {
  return String(text ?? "")
    .split(/[,\n]/)
    .map((w) => w.trim())
    .filter(Boolean);
}

/** File import preserves commas inside terms; .txt is one entry per line. */
export function parseDictionaryFile(text, fileName) {
  const content = String(text ?? "").replace(/^\uFEFF/, "");
  let words;
  if (/\.json$/i.test(fileName)) {
    const parsed = JSON.parse(content);
    words = Array.isArray(parsed) ? parsed : parsed?.words;
    if (!Array.isArray(words)) throw new Error("Invalid dictionary JSON shape");
  } else if (/\.txt$/i.test(fileName)) {
    words = content.split(/\r?\n/);
  } else {
    throw new Error("Unsupported dictionary file format");
  }
  const seen = new Set();
  return words
    .filter((word) => typeof word === "string")
    .map((word) => word.trim())
    .filter((word) => {
      const normalized = word.toLowerCase();
      if (!word || seen.has(normalized)) return false;
      seen.add(normalized);
      return true;
    });
}

// Both the file picker and local import verification write through the same
// settings delta as manual Dictionary edits (SQLite, persistence and sync).
export function applyDictionaryFileImport(text, fileName, store, guard = () => true) {
  const existing = new Set(store.customDictionary.map((word) => word.trim().toLowerCase()));
  const additions = parseDictionaryFile(text, fileName).filter(
    (word) => guard(word) && !existing.has(word.toLowerCase())
  );
  if (additions.length) store.updateCustomDictionary({ add: additions });
  return additions.length;
}
