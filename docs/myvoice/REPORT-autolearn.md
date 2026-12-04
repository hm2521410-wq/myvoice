# Auto-learn rebuild (2026-12-05)

Codex implemented most of this (stopped at a usage limit); Claude reviewed,
finished and verified it.

## What changed

- `src/helpers/autoLearnSession.js`: one decision per monitoring session, made
  when monitoring stops or the field is cleared. Edits use the last field
  value; typed terminal fragments superseded by a later fragment (extension,
  prefix, or small edit distance) are dropped before judging.
- `src/helpers/correctionJudge.js`: one model call per session for all
  candidates (gpt-5.6-luna, then Gemini). A term is kept only if it fixes a
  mis-hearing (sounds alike) and is vocabulary worth a dictionary entry.
  Deterministic guards then re-check every kept term. Any failure learns
  nothing. At most 2 terms per session.
- `src/helpers/autoLearnLog.js`: every session decision (candidates, verdicts,
  saved terms or the reason nothing was saved) is appended to
  `<userData>/logs/autolearn.jsonl`, capped at 1 MB, with API keys redacted.
- `src/utils/correctionLearner.js` now returns `{replaced, term}` candidates
  instead of saving words directly. The per-edit debounce save and the
  per-fragment immediate save in `ipcHandlers.js` were removed, as was the old
  `typedCorrectionJudge.js`.

## Verification

- Focused auto-learn tests: 64 passed (synthetic data only).
- Live judge check against the OpenAI API: kept コーデックス→Codex,
  制定→整定, 暗記→Anki (terminal fragment); rejected この画面→他の画面,
  管理→年度, E-leaning, lerived, and DCモンター→DCモーター.
- Typecheck and `npm run lint` passed (warnings only).
- Full suite: 8,216 tests, 63 failures, the same pre-existing failures as before.
