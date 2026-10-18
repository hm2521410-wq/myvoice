# myvoice — personal fork of OpenWhispr (spec for the implementer)

Owner: HM (Japanese speaker, Windows 11). Design/review: Claude Code. Implementation: Codex.
Read `CLAUDE.md` at the repo root first; it is the architecture reference and its rules apply
(i18n, prompt-hash rule in `src/config/retiredPrompts.js`, Node 24 lockfile, tests with `node --test`).

## Goal

A Windows dictation app that: transcribes with **Soniox**, learns dictionary words from the user's
manual corrections **in Japanese**, starts from an imported dictionary, and cleans the transcript
Typeless-style (meaning-preserving rewrite into natural written Japanese) with OpenAI or Gemini.

Scope rule: implement only what is listed below. No new marketing UI, no unrelated refactors.
Keep upstream structure so `git merge upstream/main` stays feasible.

## Work items (do them in this order; commit after each one with tests green)

### 1. Soniox speech-to-text provider (dictation)

- Add Soniox as a BYOK cloud transcription provider for **dictation**, modelled on the existing
  streaming providers (`src/helpers/deepgramStreaming.js`, `assemblyAiStreaming.js`,
  `dictationStreamingRouting.js`, `realtimeTokenProviders.js`, `TranscriptionModelPicker.tsx`).
- Use the Soniox **real-time WebSocket API** so text is ready the moment recording stops
  (that low latency is the reason Soniox was chosen). Verify the current endpoint, model name,
  config message, and token/finalization protocol against the official docs
  (https://soniox.com/docs) before coding; do not rely on memory.
- Language: Japanese + English mixed. Send `language_hints` `["ja", "en"]` (or the current
  equivalent). Do not force a single language.
- Dictionary → Soniox: pass the custom dictionary as Soniox context terms (current field name per
  docs, e.g. `context.terms`). Respect Soniox's documented size limit; if the dictionary is larger,
  send the most recently added/used terms first and log that it was truncated.
- API key: env var `SONIOX_API_KEY`. Add it to `BYOK_API_KEYS` in `src/config/secretKeys.js`
  (and the mirrored tuple in `preload.js`) so it can also be saved from Settings like the others.
  A key present in the user's Windows environment must work with no Settings entry.
- Errors go through `providerHttpErrors.js` (auth failure, quota exhausted, network) like the
  other BYOK providers; add a connection test in `providerConnectionTest.js`.
- Make Soniox selectable in the speech-to-text settings and in onboarding's BYOK provider step.
- Meeting/notes transcription with Soniox is **out of scope** unless it falls out for free.
- Tests: unit tests for the config message builder (language hints, terms, truncation) and the
  token → final-text assembly, using a mock WebSocket like `test/helpers/parakeetOnlineStream.test.js`.

### 2. Japanese-aware auto-learn from corrections

Upstream already has "修正から自動学習" (`src/helpers/textEditMonitor.js`,
`resources/windows-text-monitor.c`, `src/utils/correctionLearner.js`), but `correctionLearner.js`
tokenizes on whitespace, so for Japanese (no spaces) a whole sentence becomes one "word" and
nothing useful is learned. Fix this without breaking the English behaviour:

- Detect CJK text and diff at a finer granularity: use `Intl.Segmenter("ja", { granularity: "word" })`
  to segment both texts, align with LCS, and take each replaced run (original run → edited run).
- Learn the **edited run** when it looks like vocabulary, e.g.:
  - length 2–30 characters after trimming punctuation/whitespace;
  - contains kanji, katakana, Latin letters or digits (pure hiragana edits are usually grammar,
    not vocabulary → skip unless it is a whole segment replaced by a different hiragana word of
    length ≥ 3);
  - not just a punctuation/okurigana change, not a deletion-only or insertion-only edit;
  - the original and edited runs are "about the same place": if the user rewrote more than ~50%
    of the text, treat it as a content rewrite and learn nothing;
  - not already in the dictionary.
- Merge adjacent replaced segments into one term (e.g. 「静的 な 情報」 vs 「性的 な 情報」 learns 「静的」,
  but 「クウキ デザイン」 learns 「クウキデザイン」).
- Compare against the text that was actually pasted (the cleaned output), since that is what the
  user edits.
- Confirm the Windows text monitor actually reports edits in common targets (Notepad, Chrome
  textarea, VS Code). If a target is unsupported, it is fine to skip it — log at debug level.
- Tests: table-driven tests in `test/` with Japanese cases (kanji fix, katakana brand name,
  English term inside Japanese, okurigana-only change → nothing, full rewrite → nothing) plus the
  existing English cases still passing.

### 3. Import the initial dictionary

- The user's existing dictionary (423 entries from Aqua Voice) is at
  `../dictionary/aqua_voice_dictionary.json` relative to the repo (`{"words": [...]}`).
  **This file is personal and must never be committed** to this public repo.
- Add a generic import path: Settings → Dictionary → "Import" accepting a `.json`
  (`{"words": [...]}` or a plain array) or a `.txt` (one word per line). Dedupe, trim, skip empty.
  It writes through the same settings store as manual edits (so it syncs/persists the same way).
  New UI strings need i18n keys in all locale files (Japanese text must be natural).
- After implementing, import the file once on this machine as a check and report the count.

### 4. Typeless-style cleanup for Japanese

- The Japanese cleanup prompt text is provided in `docs/myvoice/cleanup-prompt-ja.md`
  (written by Claude; do not rewrite its wording — if something in it conflicts with how the app
  injects the transcript, dictionary or agent name, report back instead of editing).
- Make it the default `cleanupPrompt` for the `ja` locale (`src/locales/ja/prompts.json`), following
  the prompt-hash rule in `src/config/retiredPrompts.js`. Keep the `{{agentName}}` placeholder.
- Make sure the dictionary is still appended for cleanup (`dictionarySuffix`), so the LLM uses the
  dictionary spellings.
- Cleanup provider: the existing OpenAI and Gemini BYOK providers (`OPENAI_API_KEY`,
  `GEMINI_API_KEY`). No new provider. Check that cleanup runs on Soniox transcripts.
- Default model suggestion for the `dictationCleanup` scope: a fast, cheap model of whichever
  provider has a key (look up the registry; do not invent IDs).

## Out of scope (do not implement)

Local Whisper fallback, Mac support work, meeting transcription with Soniox, new hotkey designs,
analytics/branding changes, renaming the app.

## Verification you must run and report

`npm run lint`, `npm run typecheck`, `npm test` (report pass/fail counts honestly, including
pre-existing failures — say which ones existed before your change), `npm run i18n:check`.
Then start the app (`npm run dev`) once and confirm it launches on Windows; paste the relevant log
lines. If native compile or downloads fail, say exactly which step failed and why.

## Git

Work on branch `myvoice/main` (create from current `main`). One commit per work item, message in
English, imperative. Do not push; Claude reviews first. Never commit `.env*`, keys, or
`../dictionary/*`.

---

# Phase 2 (added 2026-10-18 after HM's answers) — start only when asked

All Phase 1 rules apply (scope, i18n, tests, one commit per item, no push).
User-facing notifications: a Windows desktop notification (Electron `Notification`) **and** the
existing in-app toast, in natural Japanese (i18n keys in every locale file). Notify once per state
change, never once per dictation.

### 5. Cleanup provider failover (OpenAI → Gemini)

- The `dictationCleanup` scope gets an ordered provider chain. Default order:
  1. OpenAI — a fast, cheap model from the registry.
  2. Gemini — the newest **Flash** model the key can use (verify IDs against the Gemini models
     list / official docs; add missing ones to `modelRegistryData.json`; do not invent IDs).
  3. Gemini Flash-Lite (bigger free-tier daily quota).
  4. No cleanup: paste the raw Soniox transcript.
- Fail over on: missing/invalid key, quota/billing exhausted (`insufficient_quota` etc.), 429,
  5xx, network error, timeout. Use the codes from `providerHttpErrors.js`.
- Circuit breaker so a dead provider adds no latency: after quota/billing/auth failure skip it for
  60 min; after 429 skip it for 2 min; after network/5xx skip it for 1 min. In memory is fine.
- Total cleanup budget: if no provider answered within 8 s, paste the raw transcript.
- The order is a setting (`cleanupProviderOrder`), editable in Settings → AI Models next to the
  cleanup model (minimal UI: primary + fallback selects). HM's plan: OpenAI first; until HM adds
  OpenAI credit, it fails with quota and Gemini takes over automatically.
- Notifications: switching provider (「OpenAI が使えないため Gemini で清書しています（理由：残高不足）」),
  recovering, and all failed (「清書できなかったので、文字起こしをそのまま貼り付けました」).
- Tests: chain order, each failure class, breaker timing (fake clock), budget timeout.

### 6. Soniox → local Whisper failover, and Soniox balance notice

- If Soniox fails for a dictation (balance/quota exhausted, auth, network, 5xx, socket closed
  without final), transcribe **the same recording** with local whisper.cpp and continue the normal
  pipeline (cleanup, paste). The recording must be kept until the transcript is pasted.
- Balance/quota exhausted → notify 「Soniox の残高がなくなりました。console.soniox.com でチャージしてください。いまはローカルの Whisper で文字起こししています」
  and stay on local Whisper; try Soniox again after 30 min (next dictation after that). Other
  failures → notify 「Soniox に接続できないため、ローカルの Whisper で文字起こししました（理由）」 and
  retry Soniox on the next dictation. Notify when Soniox works again.
- If Soniox has an official endpoint for the remaining balance, also warn once when it drops below
  US$1. If there is none, skip this and say so in the report.
- Local model: whisper.cpp `large-v3-turbo` (GGML). The machine has an RTX 3070 — use the app's
  existing GPU path if it applies on Windows. Note: `~/.cache/huggingface/.../faster-whisper-large-v3-turbo`
  is a CTranslate2 model and cannot be used by whisper.cpp. Download the GGML model once on this
  machine through the app's own model manager and report the size/time. Language auto (ja/en),
  dictionary passed as the prompt as upstream does.
- Tests: forced failure paths with a mock Soniox socket; check the fallback is invoked with the
  same audio and that notifications fire once per state change.

### 7. Dictionary guards and the filtered initial dictionary

- Claude filtered the Aqua list. Import `../dictionary/initial_dictionary.json` (403 words);
  excluded words with reasons are in `../dictionary/excluded_words.json` (reference only).
  If item 3 already imported the 423-word file on this machine, replace it with the 403-word set.
- Code guard (applies to Soniox terms, cleanup dictionary suffix and auto-learn): skip entries
  shorter than 2 characters and entries with no letter/kana/kanji (symbol-only like `=`, `×`).
  Unit tests.

### 8. Re-sync the Japanese cleanup prompt

`docs/myvoice/cleanup-prompt-ja.md` was updated (math notation for a science student: symbols,
Latin variables, Greek letters, ∂, ∇ …). Re-sync the `ja` `cleanupPrompt` to it exactly and update
the prompt hashes per `retiredPrompts.js`.

### 9. Cleanup comparison script (for choosing OpenAI vs Gemini)

`scripts/myvoice/compare-cleanup.mjs <inputs.json> <out.md>`: runs each raw transcript through the
current Japanese cleanup prompt (+ dictionary suffix) on the primary OpenAI model and the Gemini
Flash model, using env keys; writes a Markdown table (input / OpenAI / Gemini / latency ms). Skips a
provider without a key and says so. Never commit inputs or outputs (they are personal); default
paths under `../eval/` which is outside the repo.

### Housekeeping

During Phase 1 something created files under the real `~/.cache/openwhispr` (02:43–02:56):
0-byte `parakeet-models/parakeet-tdt-0.6b-v3/*` and a 1 MB truncated
`models/Qwen_Qwen3.5-9B-Q4_K_M.gguf`. Find the cause. If tests or scripts write to the real home,
redirect them to a temp dir. Delete the stubs if they are junk (they can make the app think a model
is installed).

### 10. Review fixes from Phase 1 (Claude's review of REPORT-1)

- **Learned terms are cut mid-word.** Probe results: 「機械倉庫学科→機械創造工学科」 learned 「創造工学科」, and
  「美容数→ビオ数」 learned 「ビオ」. Expand each learned run in the edited text to the maximal run of
  adjacent characters that are kanji, katakana (incl. ー), Latin letters or digits (stop at hiragana,
  punctuation, whitespace), capped at 30 characters. Expected: 「機械創造工学科」, 「ビオ数」; existing
  results like 「静的」, 「クウキデザイン」, 「Soniox」 must not change. Add these as test cases.
- **Japanese language instruction conflicts with mixed ja/en.** Replace the `ja` `instruction` in
  `src/config/languageRegistry.json` with exactly:
  `LANGUAGE CONTEXT: The user's preferred language is Japanese. Write natural Japanese with proper grammar and punctuation. Keep English words, product names, technical terms and whole English sentences in English exactly as the user spoke them; never translate English into Japanese or Japanese into English.`
  Follow the prompt-hash rule if this text is covered by it.
- **Cleanup models.** `gpt-5-nano` / Flash-Lite are likely too weak for meaning-level rewriting.
  Until the comparison (item 9) decides, default primary = `gpt-5-mini` (or the registry's closest
  current small-but-capable OpenAI model), fallback = newest Gemini Flash, then Flash-Lite. Make
  the comparison script accept a list of models per provider so several can be compared at once.
- **REPORT-1 is incomplete**: `PENDING_FINAL_COUNTS` / `FINAL_FAILURE_COMPARISON` were never filled
  (the final full test log is truncated). At the end of Phase 2 run the full `npm test` to completion
  and report the baseline vs final failing test **files** list; any test failing now but not in the
  baseline must be fixed or explained. Fill REPORT-1's placeholders or mark them superseded by REPORT-2.
- Commit `docs/myvoice/SPEC.md` and the reports (they are untracked).

### 11. Findings from Claude's live Gemini check (2026-10-18 afternoon)

Live calls with HM's Gemini key (6 + 3 + 3 samples from `../eval/inputs.json`):
- `gemini-3.8-flash` exists for this key (models list), newest Flash-Lite is `gemini-3.5-flash-lite`
  (no 3.8 Flash-Lite text model). Keep these IDs.
- Default thinking: 2.2–4.9 s per cleanup (165–528 thinking tokens). `thinkingLevel: "minimal"` is
  rejected (HTTP 400). **`thinkingLevel: "low"` gives the same quality at ~1.4–1.7 s.** → For the
  `dictationCleanup` scope on Gemini 3.x Flash, send `thinkingConfig: { thinkingLevel: "low" }`.
  Flash-Lite needs no thinking config (0.6–1.1 s).
- `docs/myvoice/cleanup-prompt-ja.md` got one more line (no space between a number and a following
  Japanese counter/unit: 「10時」「1/4乗」). Make sure item 8's sync uses the latest file.

### 12. Tests must never open the real browser

HM saw dozens of Chrome tabs to `https://example.test/auth` while `npm test` ran:
`test/helpers/oauthLoopbackFlow.test.js` (and possibly `connectors/connectorManager.test.js`) reach the
real `openExternalUrl` in `src/helpers/externalUrlOpener.js`. Fix it in code, not by convention:
inject/stub the opener in those tests, and add a guard so `openExternalUrl` refuses to launch
anything when running under `node --test` (e.g. `process.env.NODE_TEST_CONTEXT` is set) and logs
instead. Add a test proving the guard. Then grep the suite for other real side effects of the same
kind (opening URLs/apps, writing to the real home) and list them in the report.

---

# Phase 3 (2026-10-18 evening) — make it usable on HM's PC

All earlier rules apply (one commit per item, tests green except the 21 baseline files, i18n
for every new UI string, no push, never commit `../dictionary/*`, `../eval/*` or keys).

### 13. Cleanup model: OpenAI `gpt-5.6-luna`, reasoning effort `none`

Claude compared the 12 inputs in `../eval/inputs.json` live (results: `../eval/comparison-1.md`):
- `gpt-5-mini` is too slow (3–13 s, often over the 8 s budget), lowercases "Polaris", writes
  `e^{-kx}` and `ρ u L / μ`.
- `gemini-3.8-flash` (low) is good but sometimes fails to merge repeats ("通知が来ないんですよ" kept,
  "木曜日って" repeated) and lowercased "polaris".
- `gpt-5.6-luna` is the best: consistent spacing, merges repeats, ~1.0 s median with
  `reasoning_effort: "none"` (Chat Completions accepted it; 0 reasoning tokens, same quality as
  the default effort, which took 1–3 s). `gpt-6-luna` is similar but less consistent (spacing,
  changed register once), so not chosen.

Do:
- `CLEANUP_MODELS.openai` → `gpt-5.6-luna`; cleanup requests to it send reasoning effort `none`
  (Responses API: `reasoning: { effort: "none" }`; Chat Completions: `reasoning_effort: "none"`).
  Use the existing family-constraint mechanism (`cleanupValue`) if it fits. If the API ever answers
  400 for the effort value, retry once without it and log at debug level.
- Order stays `openai,gemini,gemini-lite`.
- A profile whose saved OpenAI cleanup model is exactly the old default `gpt-5-mini` moves to the new
  default; a model the user picked by hand otherwise stays.
- `scripts/myvoice/compare-cleanup.mjs` sends the same effort as the app.
- Live check (key is in the user env var `OPENAI_API_KEY`; log only its length): run the
  comparison script with the new default and report median latency; and one failover check with a
  deliberately invalid OpenAI key in the child process env → Gemini answers, notification once.

### 14. Never auto-update to upstream OpenWhispr

`electron-builder.json` publishes to `OpenWhispr/openwhispr` and `src/updater.js` would replace
this fork with an upstream release. Disable update checks/downloads in this fork completely
(no network request to the update feed). Keep the change small; if the UI shows an update
section, make it say updates are off (i18n), or hide it — whichever is the smaller change.

### 15. First-run defaults for HM (production profile)

Goal: after installing, HM only grants the microphone and learns the hotkey; everything else is
already set. Use defaults that apply only when the setting has never been saved:
- Speech-to-text: Soniox (`stt-rt-v5`) when `SONIOX_API_KEY` is available, language Japanese
  (with the existing en hint), local fallback = whisper `turbo` with CUDA.
- Cleanup on, using the item 13 chain.
- Dictionary: if the dictionary is empty and env `MYVOICE_INITIAL_DICTIONARY` names a readable
  file, import it once through the item 3 import path with the item 7 guards, then store a flag so
  it never re-imports (even if HM later deletes words). No personal path in the code.
- Onboarding: make sure the BYOK / no-account path completes without signing in to OpenWhispr.
  Prefer pre-filled defaults over redesign. If onboarding forces a sign-in, make the smallest change
  that allows skipping it.
- Report (do not change unless it sends audio or text elsewhere): what the app contacts on startup
  and during a dictation when no OpenWhispr account is used (openwhispr.com, analytics, etc.).
- Report the default dictation hotkey on Windows and whether it conflicts with Aqua Voice if that
  app is running (check its process / settings only; do not change Aqua Voice).

### 16. Packaged Windows build and install

- Build the unsigned NSIS installer with `electron-builder.unsigned-win.json` (x64).
  Never run a `win-unpacked` left by a failed signed build.
- Before installing, check whether an official OpenWhispr is already installed. If it is, stop and
  report (do not uninstall it).
- Install silently for the current user, set the user env var `MYVOICE_INITIAL_DICTIONARY` to
  `C:\Users\hm252\myvoice\dictionary\initial_dictionary.json` (user scope), launch the installed app
  once, and confirm from its logs/profile: Soniox selected, dictionary count (expect ~403),
  cleanup model `gpt-5.6-luna`, CUDA whisper available, no update check, no uncaught errors.
  Then quit it cleanly.
- Report the installer path, installed exe path, profile path, and the exact steps HM still has
  to do on first launch.
