/**
 * Extracts transcription corrections by diffing original text against
 * the edited field value. Returns candidate pairs for the session judge.
 */
const { isDictionaryTerm } = require("../helpers/dictionaryGuards");

// Swapping one everyday word for another ("why" -> "what") is a content edit,
// not vocabulary; learning it would only pad the cleanup prompt. Words under
// three letters are already dropped, so none are listed here.
const COMMON_WORDS = new Set(
  `the and for not with you this but his from they say her she will one all would
  there their what out about who get which when make can like time just him know
  take into year your good some could them see other than then now look only come
  over think also back after use two how our work first well way even new want
  because any these give day most are was were been has had did does said went
  made got came took saw knew thought where why here very much many still too again
  off down never every own same another both each few more less last next while
  before through under between should might must being have that its yes okay`.split(/\s+/)
);

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const VOCABULARY = /[\p{Script=Han}\p{Script=Katakana}\p{Script=Latin}\p{N}]/u;
const HIRAGANA_WORD = /^\p{Script=Hiragana}+$/u;
const COMPOUND_PREFIX = /[\p{Script=Han}\p{Script=Katakana}\p{Script=Latin}\p{N}ー]+$/u;
const COMPOUND_SUFFIX = /^[\p{Script=Han}\p{Script=Katakana}\p{Script=Latin}\p{N}ー]+/u;
const stripEdges = (text) => text.replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu, "");

function extractJapaneseCorrections(originalText, fieldValue, existingDictionary) {
  // A whole document is not a safe substitute for the pasted span. The monitor
  // normally supplies that span using its initial field snapshot; if it cannot
  // locate it, decline ambiguous long-field edits rather than learn prose.
  const compound = /^[\p{Script=Han}\p{Script=Katakana}\p{Script=Latin}\p{N}ー]+$/u;
  const standalone = originalText.length <= 30 && fieldValue.length <= 30 &&
    compound.test(originalText) && compound.test(fieldValue);
  if (fieldValue.includes(originalText) || (!standalone && fieldValue.length > originalText.length * 1.5))
    return [];
  const segmenter = new Intl.Segmenter("ja", { granularity: "word" });
  const segment = (text) => [...segmenter.segment(text)].filter((part) => part.segment.trim());
  const original = segment(originalText);
  const edited = segment(fieldValue);
  const m = original.length;
  const n = edited.length;
  // Bounded quadratic alignment for dictation, not arbitrary documents.
  if (!m || !n || m * n > 1000000) return [];
  const equal = (a, b) => a.segment.toLowerCase() === b.segment.toLowerCase();
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = equal(original[i - 1], edited[j - 1])
        ? dp[i - 1][j - 1] + 1
        : Math.max(dp[i - 1][j], dp[i][j - 1]);
    }
  }
  const aligned = [];
  let i = m;
  let j = n;
  while (i || j) {
    if (i && j && equal(original[i - 1], edited[j - 1])) {
      aligned.push([original[--i], edited[--j]]);
    } else if (j && (!i || dp[i][j - 1] >= dp[i - 1][j])) {
      aligned.push([null, edited[--j]]);
    } else {
      aligned.push([original[--i], null]);
    }
  }
  aligned.reverse();
  const runs = [];
  let run = { original: [], edited: [] };
  for (const [before, after] of aligned) {
    if (before && after) {
      if (run.original.length || run.edited.length) runs.push(run);
      run = { original: [], edited: [] };
    } else {
      if (before) run.original.push(before);
      if (after) run.edited.push(after);
    }
  }
  if (run.original.length || run.edited.length) runs.push(run);
  const joinWords = (parts) =>
    parts
      .filter((part) => part.isWordLike)
      .map((part) => part.segment)
      .join("");
  let changed = 0;
  for (const entry of runs) {
    const before = joinWords(entry.original);
    const after = joinWords(entry.edited);
    if (Math.max(before.length, after.length) > 256) return [];
    changed += editDistance(before, after);
  }
  const total = Math.max(joinWords(original).length, joinWords(edited).length);
  // Short dictations can consist almost entirely of misheard names. Let the
  // judge assess word-for-word replacements even without much unchanged text.
  const wordPairs = runs.every(({ original, edited }) =>
    [original, edited].every((parts) => {
      const value = parts.map((part) => part.segment).join("");
      return value.length <= 30 && compound.test(value);
    })
  );
  if (!total || (changed > total * 0.5 && !wordPairs)) return [];

  const known = new Set(
    (Array.isArray(existingDictionary) ? existingDictionary : []).map((word) => word.toLowerCase())
  );
  const results = [];
  for (const entry of runs) {
    if (!entry.original.length || !entry.edited.length) continue;
    const originalStart = entry.original[0].index;
    const originalLast = entry.original.at(-1);
    const originalEnd = originalLast.index + originalLast.segment.length;
    const before = stripEdges(originalText.slice(originalStart, originalEnd));
    const start = entry.edited[0].index;
    const last = entry.edited.at(-1);
    const end = last.index + last.segment.length;
    const rawAfter = fieldValue.slice(start, end);
    const joinedAfter = stripEdges(rawAfter);
    // The first letter of a Latin name can align unchanged (E + ラーニング
    // becomes E-learning Hub). Recover that edge together with separators.
    const latinLeft = fieldValue.slice(0, start).match(/[\p{Script=Latin}\p{N} -]+$/u)?.[0] || "";
    const latinRight = fieldValue.slice(end).match(/^[\p{Script=Latin}\p{N} -]+/u)?.[0] || "";
    const latinCandidate = (latinLeft + rawAfter + latinRight).trim();
    const latinTerm = /^[\p{Script=Latin}\p{N}]+(?:[- ]+[\p{Script=Latin}\p{N}]+){1,2}$/u.test(
      latinCandidate
    );
    const after = latinTerm ? latinCandidate : joinedAfter;
    const length = [...after].length;
    if (
      !before ||
      !after ||
      length > 30 ||
      before.toLowerCase() === after.toLowerCase()
    )
      continue;
    // Same kanji/katakana/Latin skeleton means only the okurigana changed.
    const skeleton = before.replace(/\p{Script=Hiragana}/gu, "");
    if (skeleton && skeleton === after.replace(/\p{Script=Hiragana}/gu, "")) continue;
    if (!VOCABULARY.test(after)) {
      // Grammar fragments are not vocabulary. Admit a hiragana word only when
      // both sides replace one complete word segment, at least three chars.
      if (
        !HIRAGANA_WORD.test(before) ||
        !HIRAGANA_WORD.test(after) ||
        length < 3 ||
        entry.original.length !== 1 ||
        entry.edited.length !== 1 ||
        !entry.original[0].isWordLike ||
        !entry.edited[0].isWordLike
      )
        continue;
    }
    // Keep separators in a short Latin term (for example E-learning Hub).
    // Japanese prose and arbitrary punctuation must not become dictionary entries.
    if (/[\p{P}\s]/u.test(after) && !latinTerm) continue;
    // Segment alignment can leave unchanged pieces of one compound outside
    // the replaced run (機械 + 創造工学科, or ビオ + 数). Recover both edges
    // using offsets in the edited text, stopping at grammar or punctuation.
    const left = latinTerm ? latinLeft : fieldValue.slice(0, start).match(COMPOUND_PREFIX)?.[0] || "";
    const right = latinTerm ? latinRight : fieldValue.slice(end).match(COMPOUND_SUFFIX)?.[0] || "";
    const term = latinTerm ? latinCandidate : VOCABULARY.test(after) ? left + after + right : after;
    const replaced = stripEdges(originalText.slice(
      Math.max(0, originalStart - left.length), originalEnd + right.length
    ));
    // Mixed kanji/hiragana runs are usually ordinary phrases (for example
    // 「他の画面」), not stable vocabulary. Standalone hiragana words retain the
    // stricter whole-word check above.
    if (/\p{Script=Hiragana}/u.test(term) && !HIRAGANA_WORD.test(term)) continue;
    // Reject oversized compounds instead of teaching a truncated word.
    if ([...term].length > 30 || !isDictionaryTerm(term) || !fieldValue.includes(term)) continue;
    const normalized = term.toLowerCase();
    if (!known.has(normalized)) {
      results.push({ replaced, term });
      known.add(normalized);
    }
  }
  return results;
}

/** Levenshtein edit distance between two strings */
function editDistance(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));

  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (a[i - 1] === b[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1];
      } else {
        dp[i][j] = 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
      }
    }
  }
  return dp[m][n];
}

/** Tokenize text into words, stripping punctuation from edges */
function tokenize(text) {
  return text
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}_]+|[^\p{L}\p{N}_]+$/gu, ""))
    .filter((w) => w.length > 0);
}

/**
 * Find the region in fieldValue that corresponds to the pasted originalText.
 * If the field only contains the pasted text, returns fieldValue as-is.
 */
function findEditedRegion(originalText, fieldValue) {
  if (fieldValue.length <= originalText.length * 1.5) {
    return fieldValue;
  }

  const idx = fieldValue.indexOf(originalText);
  if (idx !== -1) {
    return originalText;
  }

  // Sliding window: find the region with highest word overlap
  const origWords = tokenize(originalText);
  const fieldWords = tokenize(fieldValue);
  const windowSize = origWords.length;

  if (fieldWords.length <= windowSize) {
    return fieldValue;
  }

  let bestStart = 0;
  let bestScore = -1;

  for (let i = 0; i <= fieldWords.length - windowSize; i++) {
    let matches = 0;
    for (let j = 0; j < windowSize; j++) {
      if (fieldWords[i + j].toLowerCase() === origWords[j].toLowerCase()) {
        matches++;
      }
    }
    if (matches > bestScore) {
      bestScore = matches;
      bestStart = i;
    }
  }

  // Require at least 30% word overlap to consider it a match
  if (bestScore < windowSize * 0.3) {
    return fieldValue;
  }

  return fieldWords.slice(bestStart, bestStart + windowSize).join(" ");
}

/** Word-level LCS to find [originalWord, editedWord] substitution pairs. */
function findSubstitutions(origWords, editedWords) {
  const m = origWords.length;
  const n = editedWords.length;

  const dp = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (origWords[i - 1].toLowerCase() === editedWords[j - 1].toLowerCase()) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
  }

  const aligned = [];
  let i = m,
    j = n;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && origWords[i - 1].toLowerCase() === editedWords[j - 1].toLowerCase()) {
      aligned.unshift([origWords[i - 1], editedWords[j - 1]]);
      i--;
      j--;
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      aligned.unshift([null, editedWords[j - 1]]);
      j--;
    } else {
      aligned.unshift([origWords[i - 1], null]);
      i--;
    }
  }

  // Consecutive [origWord, null] + [null, editedWord] = substitution
  const subs = [];
  for (let k = 0; k < aligned.length - 1; k++) {
    const [origW, editW] = aligned[k];
    const [nextOrigW, nextEditW] = aligned[k + 1];

    if (origW !== null && editW === null && nextOrigW === null && nextEditW !== null) {
      subs.push([origW, nextEditW]);
    }
  }

  return subs;
}

/**
 * Extract corrected words from a user's edits to pasted transcription text.
 *
 * @param {string} originalText - The text that was originally pasted (from transcription)
 * @param {string} fieldValue - The current value of the text field (after user edits)
 * @param {string[]} existingDictionary - Words already in the custom dictionary
 * @returns {{replaced: string, term: string}[]} Possible replacements in the final field
 */
function extractCorrectionCandidates(originalText, fieldValue, existingDictionary) {
  if (!originalText || !fieldValue) return [];
  if (originalText === fieldValue) return [];

  if (CJK.test(originalText) || CJK.test(fieldValue)) {
    return extractJapaneseCorrections(originalText, fieldValue, existingDictionary);
  }

  const editedRegion = findEditedRegion(originalText, fieldValue);
  if (editedRegion === originalText) return [];

  const origWords = tokenize(originalText);
  const editedWords = tokenize(editedRegion);

  if (origWords.length === 0 || editedWords.length === 0) return [];

  // If more than 50% of words changed, this is a rewrite, not corrections
  const subs = findSubstitutions(origWords, editedWords);
  if (subs.length > origWords.length * 0.5) return [];

  const safeDict = Array.isArray(existingDictionary) ? existingDictionary : [];
  const dictSet = new Set(safeDict.map((w) => w.toLowerCase()));
  const seenCorrections = new Set();
  const results = [];

  for (const [origWord, correctedWord] of subs) {
    const normalizedCorrected = correctedWord.toLowerCase();

    if (dictSet.has(normalizedCorrected)) continue;
    if (seenCorrections.has(normalizedCorrected)) continue;
    if (origWord.toLowerCase() === normalizedCorrected) continue;
    if (correctedWord.length < 3) continue;
    if (!isDictionaryTerm(correctedWord)) continue;
    if (COMMON_WORDS.has(normalizedCorrected)) continue;

    // 0.65 threshold allows phonetic corrections like "Shunade" → "Sinead" (dist 4/7 = 0.57)
    // while filtering out unrelated word replacements.
    const dist = editDistance(origWord.toLowerCase(), correctedWord.toLowerCase());
    const maxLen = Math.max(origWord.length, correctedWord.length);
    if (dist / maxLen > 0.65) continue;

    results.push({ replaced: origWord, term: correctedWord });
    seenCorrections.add(normalizedCorrected);
  }

  return results;
}

module.exports = { extractCorrectionCandidates, editDistance };
