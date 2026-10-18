# myvoice implementation report 2

## Phase 3 (2026-10-18)

Work items 13–15 only; item 16 belongs to Claude. No installer build, installation,
push, real-profile dictionary import or user-environment modification was performed.
Phase 3 logs and private comparison output are under `%TEMP%/myvoice-phase3/`.

### 13. OpenAI cleanup default and effort

- Default chain remains `openai,gemini,gemini-lite`; OpenAI now uses the existing
  registry model `gpt-5.6-luna`. The family constraint sends `none` for cleanup on
  both Responses (`reasoning.effort`) and Chat Completions (`reasoning_effort`).
  A 400 retries once without that field, with a debug log containing no key/body.
  The standalone comparison script shares the effort constant and bounded retry.
- A one-time profile migration changes an OpenAI cleanup selection of exactly
  `gpt-5-mini`; other selections stay. Regression tests cover migration, both
  transports, the retry limit and comparison request shape.
- Live comparison of the existing 12 private inputs: **24 passed / 0 failed**.
  OpenAI median **1,134.5 ms**, range **811–2,146 ms**; Gemini Flash median
  **1,633.5 ms**, range **1,293–1,931 ms**. Keys came from process/user environment;
  only lengths were logged (Soniox 147, OpenAI 164, Gemini 53).
- A child-process-only deliberately invalid OpenAI key produced
  `PROVIDER_AUTH_FAILED`; the real failover helper called OpenAI → Gemini, then
  Gemini on the second invocation, with **one notification callback**. Both Gemini
  calls returned live output. This harness used the comparison transport and real
  breaker; it did not observe the Electron toast or Windows notification visually.
- `npm run typecheck`, `npm run lint`, `npm run i18n:check`: PASS. Lint has the
  existing warnings only. `git diff --check`: PASS.
- **Execution limitation:** this session's restricted Windows process environment
  rejects Node child processes using pipes (`spawn EPERM`), including Node's test
  workers and esbuild. The exact `npm test` completed with **0 passed / 821 failed
  test-file wrappers**, before assertions ran. These are infrastructure failures,
  not a comparable replacement for the prior **8,184 tests / 7,662 passed / 63
  failed / 458 skipped / 1 todo**, whose failures occupied 21 files. An in-process
  run of the plain-JS cleanup/comparison suites passed **19 / 20**; the remaining
  CLI subprocess test hit the same EPERM. Removing tsx for renderer tests does not
  reproduce the supported runner, so those results are not claimed as verification.
  The normal full suite must be repeated in an unrestricted session.

### 14. Disable upstream updates

- Hard-disabled updater support, feed setup, startup/periodic/manual checks,
  downloads, installation and staged-update handling. Automatic download and
  install-on-quit flags are false, regardless of saved preferences.
- Removed `electron-builder.json`'s upstream publish target (`publish: null`).
  Settings says updates are disabled, localized in all 11 locales; the automatic
  update toggle and misleading latest-version badge are hidden.
- In-process regression suite: **7 passed / 0 failed**, checking production and
  development across Windows/macOS/Linux with a mock that fails on any updater
  method invocation. Builder feed check also passes. Typecheck, lint and i18n PASS.
  No installed/packaged app was launched; absence of real packaged feed traffic
  remains an item 16 check.

Date: 2026-10-18. Windows 11, Node v24.15.0, Electron 41.10.7.
Branch: `myvoice/main`. Resumed after `a59fbc659` with the interrupted item 6 changes
still in the working tree. No push was performed. Keys, personal dictionaries,
speech files, comparison inputs/outputs and local test logs are not committed.

## Changes by item

### 5. Cleanup provider failover — existing commit `a59fbc659`

This item was already committed before this session. Its main files are
`src/helpers/cleanupFailover.js`, `src/services/ReasoningService.ts`,
`src/services/ai/inferenceProviders/{openai,gemini}.ts`,
`src/components/CleanupProviderOrder.tsx`, `src/stores/settingsStore.ts`,
`src/models/modelRegistryData.json`, `src/utils/providerNotice.ts`,
`src/helpers/ipcHandlers.js`, `preload.js`, locale bundles and
`test/helpers/cleanupFailover.test.js`.

It provides the editable OpenAI / Gemini Flash / Flash-Lite / raw chain, the
8-second total budget, timed circuit breakers and desktop/toast state notices.
Item 10 below corrects two issues exposed by the completed full suite: explicit
endpoint overrides must retain their routing, and only the failure classes in
SPEC may trigger failover. Policy and malformed-request errors now propagate.

### 6. Soniox to local Whisper — `c2ee814a9`

- Reviewed and finished `src/helpers/audioManager.js`, `sonioxStreaming.js`,
  `sonioxDictationIpc.js`, new `sonioxFailover.js` and `sonioxBalance.js`, plus
  `preload.js`, `src/types/electron.ts`, `src/utils/providerNotice.ts` and all
  11 `src/locales/*/translation.json` bundles.
- Startup refusals, quota/auth/network/server failures and incomplete finalization
  retain the recorder's opening audio and transcribe that same Blob using local
  whisper.cpp model ID `turbo` (`large-v3-turbo` GGML). Local transcription uses
  automatic language detection, the existing dictionary prompt, cleanup and delivery.
  The retained recording remains available through delivery and for failed retries.
- Quota/balance failures skip Soniox connections for 30 minutes; other failures
  retry next dictation. Notices fire on state transitions and recovery. A later
  generic stop error cannot downgrade a quota failure or extend its cooldown.
- `test/helpers/sonioxFailover.test.js` and
  `audioManagerStreamingFinalization.test.js` cover mock socket errors, opening-audio
  preservation, the skipped cooldown connection, same-Blob local fallback,
  local model/language selection and notification transitions. Existing socket/IPC
  coverage remains in `sonioxStreaming.test.js` and `sonioxDictationIpc.test.js`.
- The documented balance endpoint exists. Polling after successful dictation is
  throttled to once per five minutes, warns below US$1 once per threshold crossing,
  and ignores invoice billing. It requires a separate optional
  `SONIOX_ORG_API_KEY`; the speech key cannot call organization endpoints. No such
  organization key was available, so the real low-balance check is unverified.

The interrupted run had already downloaded GGML turbo through
`WhisperManager.downloadWhisperModel('turbo')`: **1,624,555,275 bytes**, **38.999 s**
according to its preserved log. This session verified the installed size and reused
it. The earlier CUDA download went to Electron's generic profile. The running app's
own download bridge installed CUDA v0.0.10 in `OpenWhispr-development/bin/whisper-cuda`
in **26.628 s**. `npm run download:whisper-cpp` also installed the required CPU/server
bootstrap binary and DLLs; the app's normal availability check needs that binary
even when CUDA will perform inference.

An additional local smoke test sent the same generated WAV through the running
app's `transcribeLocalWhisper` IPC with model `turbo`: **PASS**, **4.725 s** including
startup; output was “Hello Soni OX This is a short dictation test”. The app reported
CUDA active on **NVIDIA GeForce RTX 3070, 8,192 MB VRAM**, with no GPU failure.

### 7. Dictionary guards and filtered import — `03f7b0429`

- Added shared, renderer/main-compatible `src/helpers/dictionaryGuards.js`.
  Soniox terms (`sonioxStreaming.js`), cleanup suffixes (`src/config/prompts/index.ts`)
  and correction learning (`src/utils/correctionLearner.js`) reject trimmed entries
  shorter than two Unicode characters or without a Unicode letter. Numeric-only
  and symbol-only entries are excluded; Japanese scripts and Latin/Greek letters
  are accepted. Existing stricter English learning rules remain in place.
- Added `test/helpers/dictionaryGuards.test.js` covering all three consumers.
- Replaced the previously imported Aqua set through the running renderer's real
  `updateCustomDictionary` settings delta: **403 filtered words**, **20 removed**,
  **0 newly added**, **404 persisted total**, preserving the one unrelated existing
  entry. Verified SQLite persistence and the running renderer's count. This uses
  `%APPDATA%/OpenWhispr-development`; the production profile was not modified.
  Neither dictionary file nor its contents were added to Git.

### 8. Japanese prompt synchronization — `cd13039dc`

Synchronized `src/locales/ja/prompts.json` with the current
`docs/myvoice/cleanup-prompt-ja.md`, including math notation and the number/Japanese
suffix spacing clarification that appeared during this session. The supplied wording
was not rewritten. Only CRLF normalization and the trailing file newline are omitted
from the JSON string. `{{agentName}}` and dictionary suffix injection remain intact.

`src/config/retiredPrompts.js` retires
`9d165568b17d6ba4dc32674f629248f8d12d351f48c551b00bd597da5833cc70`.
The current Japanese cleanup hash is
`46592a59a06f5512f246d1989d397f5501f4f989be23115c0ec1fbb27f883472`;
the running renderer returned the same hash. User-edited custom prompts are protected
by the existing hash-based migration. Prompt and retirement tests pass.

### 9. Cleanup comparison script — `acf1bb422`

Added `scripts/myvoice/compare-cleanup.mjs` and
`test/helpers/compareCleanup.test.js`. It uses the bundled Japanese prompt, guarded
dictionary suffix and transcript fence with environment credentials. It emits
escaped Markdown columns for each selected OpenAI/Gemini model and their latency.
Missing keys are explicitly skipped; failures report classifications without raw
provider messages or credentials. Incomplete responses are marked failed.

Usage:

```text
node scripts/myvoice/compare-cleanup.mjs [inputs.json] [out.md]
  --openai-models gpt-5-mini,gpt-5-nano
  --gemini-models gemini-3.8-flash,gemini-3.5-flash-lite
  --dictionary ../dictionary/initial_dictionary.json
  --timeout-ms 30000
```

Inputs accept an array of transcript strings or `{ "inputs": [...], "dictionary": [...] }`.
UTF-8 BOMs are accepted. Defaults are `../eval/inputs.json` and
`../eval/comparison.md`, resolved outside the repository. Output inside the repository
is rejected. Without an explicit dictionary, the filtered source is used if present.
The standalone script substitutes `Assistant` for the agent placeholder; it does not
read or change the app's live settings. A supplied dictionary can reproduce the app's
exact dictionary. Each request has a deadline; no retries conceal latency or failures.

A live synthetic comparison initially exposed HTTP 400 from Gemini 3.8 Flash's
unsupported `minimal` thinking level. The script now follows the app's native Gemini
controls: `low` for 3.8 Flash, supported controls for the other known models,
temperature 1 for Gemini 3 and no thinking-starving output cap. The corrected run
returned the intended mixed Japanese/English cleanup in **1,432 ms**. **1 passed,
0 failed, 1 skipped**: OpenAI was absent, Gemini was present. The Gemini models-list
request also returned HTTP 200 and advertised both selected Flash and Flash-Lite IDs.
This small smoke test does not select a quality winner.

For registry-known OpenAI reasoning models the script also matches the app's
25,000-token completion allowance, since hidden reasoning shares that allowance.
This is a ceiling, not a request to consume that many tokens. Request-shape tests
cover it; a live OpenAI response remains unverified.

### 10. Phase 1 review fixes — `bd8bbcdce`

- `src/utils/correctionLearner.js` expands learned replacements to the surrounding
  maximal kanji/katakana/Latin/digit compound, including `ー`, stopping at hiragana,
  punctuation and whitespace. Oversized compounds are rejected rather than cut at
  30 characters. `correctionLearner.test.js` adds the department-name and Biot-number
  probes, Soniox, already-known expanded words and overlong compounds; existing
  Japanese and English cases remain green.
- A necessary narrow extension to Phase 1's rewrite guard: an isolated compound
  retaining an aligned segment can change up to two thirds of its characters.
  Otherwise the exact standalone `美容数` → `ビオ数` probe is rejected before expansion.
  Sentences retain the 50% rewrite guard; unanchored rewrites remain excluded.
- Replaced the Japanese instruction in `src/config/languageRegistry.json` with the
  exact text in SPEC. Whole English sentences remain English. This instruction is
  not one of the locale prompt-bundle hashes tracked by `retiredPrompts.js`.
- `src/helpers/cleanupFailover.js` defaults to `gpt-5-mini`, then
  `gemini-3.8-flash`, then `gemini-3.5-flash-lite`.
  `src/models/cleanupModelSuggestion.ts` shares these constants. Saved explicit
  selections are preserved. Comparison model lists were implemented with item 9;
  Windows BOM CLI coverage was completed here.
- The first completed full run exposed seven additional failing tests across three
  files. `src/services/ReasoningService.ts` now excludes explicit endpoint overrides
  from the default chain and checks policy before credential lookup.
  `cleanupFailover.js` propagates policy and non-retryable request errors.
  `cleanupFailover.test.js` pins this behavior. The existing non-chain setup-warning
  cases in `audioManagerCleanupUnconfigured.test.js` now use Anthropic; a new case
  checks default OpenAI/Gemini routing and one raw notice without a saved model.
  `test/components/fieldDirectionPolicy.test.js` includes the Phase 1 file picker
  in its reviewed field inventory.
- `REPORT-1.md` explicitly marks its interrupted final verification as superseded
  by this report, rather than inventing counts from a truncated log.

### Housekeeping — `2392e6e40`

Cause: `modelDirUtils.getCacheRoot()` gives Windows `USERPROFILE` precedence over
a mocked Electron home and migrates the latter's legacy cache to the selected
root. Mocking `app.getPath('home')` alone therefore moved/wrote model fixtures into
the real cache. Three affected tests now explicitly pin the manager's model directory
to their temporary home: `test/helpers/modelManagerContextSizing.test.js`,
`localReasoningBridgeChain.test.js` and `parakeetWavNormalization.test.js`. The GGUF
tests assert that their directory stays under that temporary home.

Verified and deleted the four zero-byte Parakeet ONNX/token files and the
**1,000,350-byte** Qwen GGUF (a fixture header plus repeated padding, not a downloaded
model). Removed only the verified junk files and the empty Parakeet model directory.
The GGML Whisper model was preserved. A cache check during the full run found the
third writer (`localReasoningBridgeChain`), which was then isolated and tested too.
After removing the first full run's remaining fixture, all 67 housekeeping checks
passed again without recreating either junk model. Turbo remained 1,624,555,275 bytes.

## Verification and baseline comparison

Logs are local-only in `%TEMP%/myvoice-phase2/`. The original baseline is
`%TEMP%/myvoice-checks/baseline-test.log`, from untouched `main` at `3577e5c9b`.
The incomplete Phase 1 final log and interrupted Phase 2 baseline attempt were not
used as completed measurements. Test output was redirected to full files; the final
run was allowed to finish and its exit status was recorded.

| Run | Total | Passed | Failed | Skipped | Todo | Cancelled |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Untouched-main baseline | 8102 | 7580 | 63 | 458 | 1 | 0 |
| Final Phase 2 | 8184 | 7662 | 63 | 458 | 1 | 0 |

Final npm exit status: **1**, with **63 failed tests in 21 files**. The full final run took **330.932 seconds**. The baseline took 316.284 seconds.

Focused verification (overlapping suites; these rows are not additive):

| Check | Passed | Failed |
| --- | ---: | ---: |
| Existing item 5 focused log | 84 | 0 |
| Item 6 Soniox/socket/IPC/renderer selection | 26 | 0 |
| Item 7 dictionary, import, Soniox and correction suites | 44 | 0 |
| Item 8 Japanese prompt and retired-default suites | 18 | 0 |
| Item 9 initial comparison suite | 5 | 0 |
| Item 10 initial focused review suites | 71 | 0 |
| Final comparison controls plus native Gemini suite | 17 | 0 |
| Full-run review fixes: cleanup, policy and field inventory | 38 | 0 |
| Final housekeeping/cache/local-chain suites | 67 | 0 |

`npm run lint`, `npm run typecheck`, `npm run i18n:check` and
`npm run build:renderer` completed successfully. Lint reports six warnings in
unchanged files: four unused variables in `settingsStoreMeetingFollowFlags.test.js`
and two Fast Refresh warnings in `icons/primitives.tsx`; zero errors. The renderer
build retains its chunk-size warning. Focused tests were green before each item's
commit. The first full run completed with **7,653 passed, 70 failed, 458 skipped,
1 todo / 8,182 tests**; its seven additional failures were corrected as described
above before the final full run.

**New failing files: none.** The baseline and final failing-file lists are identical (21 files).

| Failing test file | Baseline | Final |
| --- | --- | --- |
| `test/components/gpuFailureReasonCard.test.js` | FAIL | FAIL |
| `test/components/leaderboardNavigation.test.js` | FAIL | FAIL |
| `test/helpers/cosmicToplevel.test.js` | FAIL | FAIL |
| `test/helpers/extractArchive.test.js` | FAIL | FAIL |
| `test/helpers/hotkeyStartup.test.js` | FAIL | FAIL |
| `test/helpers/linuxKeyManager.test.js` | FAIL | FAIL |
| `test/helpers/linuxUrlSchemeHandler.test.js` | FAIL | FAIL |
| `test/helpers/localContextBudgetIpc.test.js` | FAIL | FAIL |
| `test/helpers/markdownMirror.test.js` | FAIL | FAIL |
| `test/helpers/metaActivation.test.js` | FAIL | FAIL |
| `test/helpers/noteCreateReconciliation.test.js` | FAIL | FAIL |
| `test/helpers/parakeetDeploymentTarget.test.js` | FAIL | FAIL |
| `test/helpers/permissionGuideManager.test.js` | FAIL | FAIL |
| `test/helpers/systemTar.test.js` | FAIL | FAIL |
| `test/helpers/useAudioRecordingInterruptedRecovery.test.js` | FAIL | FAIL |
| `test/helpers/useChatStreamingCancellation.test.js` | FAIL | FAIL |
| `test/helpers/useChatStreamingFlush.test.js` | FAIL | FAIL |
| `test/helpers/windowManagerAssistantPanel.test.js` | FAIL | FAIL |
| `test/services/assistantNoteUndo.test.js` | FAIL | FAIL |
| `test/services/noteEditPersistence.test.js` | FAIL | FAIL |
| `test/services/productHelpTools.test.js` | FAIL | FAIL |

The first full run's additional failures in `fieldDirectionPolicy.test.js`, `audioManagerCleanupUnconfigured.test.js` and `reasoningServiceEnforcement.test.js` are all absent from the final failing list.

Pre-existing failure categories include Windows/platform and archive expectations,
Unix sockets, symlink permissions, Electron-versus-Node SQLite ABI differences,
existing UI/state assertions and locale-dependent expected text. This work does not
change those unrelated implementations or claim a fully green suite.

## Live Soniox and Windows launch

The resumed session generated a **5.0228125-second** speech WAV with Windows
`System.Speech`, converted it to mono 16 kHz PCM using the app's bundled FFmpeg,
and streamed it at recording pace through the real Phase 1 `SonioxStreaming`
provider with the inherited/user-environment Soniox key. No key was printed.

- **PASS**: `stt-rt-v5`, **160,730 audio bytes** sent; final `finished` acknowledged.
- First final token: **2,583 ms** after starting the connection.
- Stop-to-final: **186 ms**.
- Generated source: “Hello Soniox. This is a short dictation test.”
- Transcript: “ハローソニエオクス。 This is a short dictation test.”

The opening phrase was rendered phonetically in Japanese, so this verifies the live
protocol/finalization path, not perfect recognition accuracy. No private recording
was used or committed. Actual Soniox outages/quota depletion were simulated in tests,
not induced against the account.

`npm run dev` launched Electron and rendered the control panel on Windows. Relevant
log excerpts:

```text
VITE v8.1.4 ready in 1315 ms
[run-electron] Starting Electron with cleaned environment...
[run-electron] Args: [ '--dev' ]
[INFO][cli-bridge] CLI bridge started { port: 8200 }
[INFO] Whisper initialization complete { totalTimeMs: 1318, serverRunning: false }
[INFO] CUDA whisper binary installed
cuda: true
```

The running renderer verified the current prompt hash, 404 persisted dictionary
entries, the new model defaults and CUDA status. Development hot updates produced
React root-reuse warnings; the clean reload check below records the final state.

**Clean reload: PASS.** The control panel rendered successfully with **zero uncaught
exceptions**. After reload it again reported the exact current prompt hash, 404
dictionary entries, the new model defaults and active CUDA with no GPU failure.

## Deviations, unverified behavior and open questions

- A wholly green full suite was not available in the original baseline. The table
  above gives exact baseline/final failures and identifies any difference.
- Compounds over 30 characters are skipped, not truncated. The narrowly anchored
  standalone-compound exception to the rewrite threshold is explained under item 10.
- Balance monitoring needs an organization key, supplied only through the optional
  environment variable. Its request parsing and threshold notices are mocked;
  actual balance access and visible low-balance notifications remain unverified.
  Is an environment-only organization key sufficient for HM's use?
- Contrary to the starting expectation, `OPENAI_API_KEY` was absent from the process,
  Windows user/machine environment and the running app's key getter. Gemini was
  available. Live OpenAI quota/failover and OpenAI-versus-Gemini rewrite quality were
  therefore not measured; quota/billing errors are covered by mocks. A valid OpenAI
  key and credit are needed for an actual comparison.
- The live smoke tests do not establish physical microphone capture, global hotkeys,
  visible target-app paste, real corrections in Notepad/Chrome/VS Code, or Japanese/
  English recognition quality. Phase 1's UI Automation target checks remain unverified.
- Desktop Notification and toast wiring share localized copy and transition tests,
  but visible Windows notifications were not manually observed. Focus Assist and
  OS notification settings were not tested.
- No packaged Windows build, production-profile dictionary import, non-Windows
  acceptance test or long recording/failover soak test was performed. The development
  profile is verified; should the eventual packaged profile import the filtered set?
- The comparison script defaults to the filtered dictionary file and agent name
  `Assistant`, not the running profile's settings. Reports and inputs stay outside
  the repository. The single synthetic Gemini result is not a quality decision.

Official references verified during this session:

- [Soniox WebSocket errors and protocol](https://soniox.com/docs/api-reference/stt/websocket-api)
- [Soniox organization balance](https://soniox.com/docs/api-reference/organization/get_organization_balance)
- [Soniox organization-key permissions](https://soniox.com/docs/guides/organization-api)
- [OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)
- [OpenAI GPT-5 Mini](https://developers.openai.com/api/docs/models/gpt-5-mini)
- [Gemini thinking controls](https://ai.google.dev/gemini-api/docs/generate-content/thinking)

The OpenAI Docs skill was used for the comparison API verification. No external
messages were sent, and nothing was pushed.

## Item 12 — Tests must never open the real browser

- `openExternalUrl` now returns without launching anything whenever
  `NODE_TEST_CONTEXT` is present, before either the Windows `explorer.exe` path
  or Electron's `shell.openExternal`. It logs a fixed message without the URL
  (OAuth URLs can contain secrets). The regression test checks both launch
  mechanisms across Windows/macOS/Linux and HTTPS, query-string and app URLs.
  Existing production-routing tests remove the context only after both launch
  mechanisms have been mocked, and restore it after each test.
- Replaced Electron-only stubs with opener stubs in `oauthLoopbackFlow.test.js`,
  `connectors/connectorManager.test.js` and the additionally discovered
  `connectors/linearRelay.test.js`. These still exercise real loopback callbacks
  and verify the intended authorize URLs without invoking a desktop launcher.
- Side-effect audit: `gemmaMtpDrafter.test.js` could write/delete model fixtures
  in the real Windows cache because `USERPROFILE` overrides its mocked Electron
  home. Its model directory is now pinned to the temporary home; a regression
  test supplies conflicting host-cache/profile overrides. The earlier model
  tests listed under Housekeeping and `modelManagerBridgeDownloadStatus` already
  pin their directories. Email app/clipboard operations (`emailConnector`),
  Accessibility settings (`ipcPasteOutcome`), window links and clipboard command
  tests use stubs. yt-dlp cache tests and Linux autostart/Hyprland config tests
  already use temporary directories. Remaining intentional real effects include
  loopback HTTP/WebSocket listeners, FFmpeg/archive subprocesses with temporary
  files, bare-Node import checks, and temporary fake sidecars on POSIX (skipped
  on Windows); these do not launch the user's browser or apps.
- Verification order: guard first, focused guard **1 passed**, then the two
  previously offending files plus opener tests **127 passed**, then the full
  suite. Final focused coverage including Linear relay and cache isolation:
  **141 passed, 0 failed**. Full `npm test`: **8,186 tests; 7,664 passed,
  63 failed, 458 skipped, 1 todo, 0 cancelled**, exit 1, **297.058 seconds**.
  Its **21 failing files exactly match the baseline table above**: no new or
  resolved failing files. The full log includes the new guard/cache regression
  tests and the passing Linear relay callback. Lint, typecheck and i18n checks
  pass (the same six existing lint warnings); changed test files also pass
  ESLint. Logs and the file comparison are local-only in
  `%TEMP%/myvoice-item12/`. No push was performed.
