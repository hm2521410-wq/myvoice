/** Shared vocabulary guard for STT context, cleanup hints and learned terms. */
export function isDictionaryTerm(value) {
  return (
    typeof value === "string" &&
    [...value.trim()].length >= 2 &&
    /\p{L}/u.test(value)
  );
}

export function dictionaryTerms(words) {
  return (Array.isArray(words) ? words : []).filter(isDictionaryTerm).map((word) => word.trim());
}

