# myvoice implementation report 1

Date: 2026-10-18. Windows 11, Node v24.15.0, Electron 41.10.7.
Branch: `myvoice/main`, based on `main` at `3577e5c9b`. Nothing was pushed.

Phase 1 historical snapshot. The interrupted final test run did not produce reliable
final counts. Completed Phase 2 verification, live provider results, and the exact
baseline-versus-final failing-file comparison supersede it in [REPORT-2.md](REPORT-2.md).

## Work completed

### 1. Soniox realtime dictation — `9bc217821`

- Added `src/helpers/sonioxStreaming.js` and `sonioxDictationIpc.js`. Audio streams as 16 kHz mono signed 16-bit little-endian PCM. Final tokens are concatenated without adding spaces; provisional text is replaced, and protocol markers are omitted. Stop waits for `finished: true`; a failed or timed-out flush retains the recording as a failure instead of pasting incomplete text.
- Integrated routing and delivery in `audioManager.js`, `ipcHandlers.js`, `realtimeTokenProviders.js`, `transcriptionRoute.ts`, and `providerConnectionTest.js`. Soniox is BYOK and dictation only. File uploads/retries fail closed; meeting providers are unchanged. Auth, credit, rate-limit, network, and timeout failures use `providerHttpErrors.js` classifications and retain their localized IPC fields.
- Added `SONIOX_API_KEY` to `src/config/secretKeys.js` and the sandboxed `preload.js` mirror. Connected Settings hydration/setters and types in `settingsStore.ts`, `useSettings.ts`, `fileTranscription.ts`, and `types/electron.ts`. An inherited environment key works without a saved Settings entry.
- Added selection in `TranscriptionModelPicker.tsx`, onboarding's `ProviderSetupStep.tsx`, and `modelRegistryData.json`, with descriptions in all 11 actual locale bundles. The existing generic provider icon is used.
- Added socket/config/IPC tests and extended routing, connection-test, secret, model-agreement, and renderer-finalization tests.

Official documentation was read before implementing the provider:

- [WebSocket reference](https://soniox.com/docs/api-reference/stt/websocket-api): `wss://stt-rt.soniox.com/transcribe-websocket`, Bearer handshake authentication, JSON configuration, binary PCM, empty **text** frame to end the stream, and `finished: true` acknowledgement.
- [Models](https://soniox.com/docs/stt/models): current model `stt-rt-v5`.
- [Realtime transcription](https://soniox.com/docs/stt/rt/real-time-transcription): append final tokens once and replace provisional tokens.
- [Context](https://soniox.com/docs/stt/concepts/context): `context.terms`, maximum 8,000 tokens, approximately 10,000 characters.
- [Manual finalization](https://soniox.com/docs/stt/rt/manual-finalization): `<fin>` acknowledgement. Dictation uses end-of-stream completion instead, because the recording is over.

Design choices: always send `language_hints: ["ja", "en"]`, without strict language restriction. Soniox publishes no tokenizer, so context is conservatively capped at 7,500 serialized UTF-8 bytes, including JSON overhead. This is intentionally more restrictive than its approximate character limit. Dictionary order is oldest-to-newest (`ORDER BY id ASC` upstream), so reverse it to prioritize recent additions; upstream has no last-used timestamps. Truncation logs counts, not terms. Warmup is a no-op: each recording gets a fresh configuration/key/dictionary, without keeping a billable idle socket. Opening PCM is buffered up to three seconds; connection and completion waits are bounded.

### 2. Japanese correction learning — `6c1f48113`

- `src/utils/correctionLearner.js`: CJK text uses `Intl.Segmenter("ja", { granularity: "word" })` and LCS alignment. Adjacent replacement segments form one candidate. Character edit distance across changed runs rejects rewrites over 50%; insertions/deletions alone, grammar/punctuation/okurigana-only edits, duplicates, and terms outside 2–30 characters are excluded. Hiragana requires a whole-word replacement of at least three characters. English retains its existing implementation.
- `src/helpers/textEditMonitor.js`: use the native initial-field snapshot to isolate the pasted span inside a larger document; skip edits that change its surrounding text. Ambiguous large fields and oversized alignments are rejected conservatively. Unsupported native targets already log at debug level and stop monitoring.
- `src/helpers/ipcHandlers.js`: monitor `textToPaste`, the exact cleaned and spacing-adjusted text delivered to the target, rather than the earlier text variable.
- Added Japanese table cases and UTF-8/multiline protocol tests in `correctionLearner.test.js` and `japaneseCorrectionMonitor.test.js`.

Native source was not changed. `npm run compile:text-monitor` could not find a working MSVC, MinGW, or Clang compiler, then successfully downloaded `windows-text-monitor-v1.0.0`. Disposable hidden-target probes were attempted: Notepad and VS Code exposed no automation window, and Chrome's scratch control exposed no writable ValuePattern for programmatic edits. **Actual edit reporting in those three applications remains unverified**; these probe limitations are not evidence that the applications themselves are unsupported.

### 3. Dictionary file import — `39851d129`

- `src/helpers/dictionaryImport.js`: accept JSON `{ "words": [...] }`, JSON arrays, and one-entry-per-line text; handle UTF-8 BOM/CRLF, trim strings, skip blank/non-string entries, and dedupe case-insensitively. Text files preserve commas within a term. Invalid JSON/shapes/extensions are rejected.
- Added reusable `DictionaryFileImport.tsx`, used by both `SettingsPage.tsx` and `DictionaryView.tsx`. The file picker reads the selected file locally and calls the same `updateCustomDictionary({ add })` settings delta as manual edits. Existing clipboard bulk import remains available. Added localized messages in every locale and expanded `dictionaryImportFormat.test.js`.
- Imported `../dictionary/aqua_voice_dictionary.json` once through the running renderer's real settings store and verified the SQLite result: **423 source entries, 423 added, 424 persisted total**, including the one pre-existing agent-name entry. The profile is `%APPDATA%/OpenWhispr-development`, using `transcriptions-dev.db`. A later renderer reload still reported 424 entries.

The personal dictionary and its contents were never added to Git. Verification output contains counts only. The production profile was not populated; this was the application's normal development profile.

### 4. Japanese cleanup — `e63167df6`

- Installed `docs/myvoice/cleanup-prompt-ja.md` as `src/locales/ja/prompts.json`'s `cleanupPrompt`, preserving its wording and `{{agentName}}`. Only CRLF normalization and the final file newline are excluded from the JSON string.
- `src/config/retiredPrompts.js`: retired the previous Japanese cleanup hash and added `9d165568b17d6ba4dc32674f629248f8d12d351f48c551b00bd597da5833cc70`. The running renderer returned the same hash. User-edited custom prompts remain protected by the existing migration rule.
- Dictionary suffix and transcript wrapping are unchanged and tested. Mock tests confirm completed Soniox transcripts enter the existing OpenAI and Gemini cleanup routes and deliver cleaned text while preserving raw text separately.
- Added `src/models/cleanupModelSuggestion.ts` and `CleanupModelSuggestion.tsx`, connected in `SettingsPage.tsx`, plus localized button text. With Japanese UI, Soniox selected, and no saved cleanup model, suggest the registry's `gpt-5-nano` when an OpenAI key exists, otherwise `gemini-3.5-flash-lite` when a Gemini key exists. OpenAI is preferred when both are available; policy-disallowed providers are excluded. Applying the suggestion configures only `dictationCleanup`; existing choices are not silently replaced.
- Added `japaneseCleanup.test.js` and two Soniox cleanup delivery cases in `audioManagerStreamingFinalization.test.js`.

**Prompt conflict left for review:** selecting explicit Japanese transcription language causes upstream `getLanguageInstruction()` to append an instruction requiring the entire output in Japanese. This can conflict with the supplied prompt's instruction to preserve mixed Japanese/English. Auto transcription language avoids that extra instruction. Neither the supplied wording nor the upstream language rule was changed.

## Verification

Dependencies were absent, so `npm ci` ran first and succeeded: 901 packages added; Electron native dependency installation completed. npm reported eight moderate dependency advisories; dependencies and the lockfile were not changed.

| Check | Result |
| --- | --- |
| Baseline `npm run lint` | PASS: 0 errors, 2 existing Fast Refresh warnings in `icons/primitives.tsx` |
| Baseline `npm run typecheck` | PASS |
| Baseline `npm run i18n:check` | PASS |
| Baseline `npm test` | FAIL: 8,102 tests; 7,580 passed, 63 failed, 458 skipped, 1 todo |
| Item 1 focused integration/socket checks | PASS: 86 passed, 0 failed |
| Item 1 renderer routing/finalization checks | PASS: 124 passed, 0 failed |
| Item 2 correction/monitor checks | PASS: 31 passed, 0 failed, 22 platform skips |
| Item 3 import checks | PASS: 7 passed, 0 failed; actual import/persistence also verified |
| Item 4 prompt/provider checks | PASS: 34 passed, 0 failed |
| Item 4 Soniox → cleanup delivery checks | PASS: 2 passed, 0 failed |
| Final `npm run lint` | PASS: 0 errors, same 2 existing warnings |
| Final `npm run typecheck` | PASS |
| Final `npm run i18n:check` | PASS: locale keys/placeholders consistent |
| Final `npm run build:renderer` | PASS: built in 4.44 seconds; existing chunk-size warning |
| Final `npm test` | Superseded by the completed Phase 2 run in REPORT-2.md; the Phase 1 final log was truncated |
| Windows development launch/runtime | PASS: two renderer targets opened; control panel rendered after clean reload with 0 uncaught exceptions; prompt hash, Soniox bridge, and persisted dictionary verified |

Lint, typecheck, and locale checks also passed during items 1–3. Focused suites were green before each implementation commit. The full suite was already failing before implementation, so SPEC's literal requirement of an entirely green full suite could not be met without unrelated changes.

An initial integration run exposed a new `app.once` assumption in lightweight IPC test harnesses; it was corrected before the item 1 commit. A subsequent intermediate full run reported 7,610 passing, 64 failing, 458 skipped, and 1 todo out of 8,133 tests. The additional unrelated chat-library test passed when rerun alone (1/1); no chat code was changed.

### Pre-existing failures

These failure groups were present in the untouched baseline. Full titles and stack traces are in the local baseline log; the following identifies the affected files (paths relative to `test/`):

- `components/gpuFailureReasonCard.test.js`, `components/leaderboardNavigation.test.js`: UI assertions.
- `helpers/cosmicToplevel.test.js`, `linuxKeyManager.test.js`, `linuxUrlSchemeHandler.test.js`, `extractArchive.test.js`, `systemTar.test.js`, `parakeetDeploymentTarget.test.js`: platform/path/process assertions, including Unix socket `EACCES` on Windows.
- `helpers/markdownMirror.test.js`: Windows symlink `EPERM`.
- `helpers/hotkeyStartup.test.js`: `checkStartupHold` is undefined.
- `helpers/metaActivation.test.js`, `noteCreateReconciliation.test.js`, `services/assistantNoteUndo.test.js`, `services/noteEditPersistence.test.js`: native SQLite ABI/availability and dependent assertions. `npm ci` builds SQLite for Electron, whereas `npm test` runs under Node; the Electron application itself persisted the dictionary successfully.
- `helpers/localContextBudgetIpc.test.js`, `permissionGuideManager.test.js`, `windowManagerAssistantPanel.test.js`: existing value/navigation assertions.
- `helpers/useAudioRecordingInterruptedRecovery.test.js`, `useChatStreamingCancellation.test.js`, `useChatStreamingFlush.test.js`, `services/productHelpTools.test.js`: existing expected-output assertions; some expect English while this machine resolves Japanese strings.

The exact baseline-versus-final failing-file comparison is now recorded in
[REPORT-2.md](REPORT-2.md). The baseline above remains the original untouched-main
measurement; no result has been reconstructed from the truncated Phase 1 final log.

### Windows launch evidence

`npm run dev` successfully completed its native/download prerequisites and launched Electron. Relevant log excerpts:

```text
VITE v8.1.4 ready in 1218 ms
[run-electron] Starting Electron with cleaned environment...
[run-electron] Electron path: C:\Users\hm252\myvoice\app\node_modules\electron\dist\electron.exe
[run-electron] App dir: C:\Users\hm252\myvoice\app
[run-electron] Args: [ '--dev' ]
[INFO][cli-bridge] CLI bridge started { port: 8200 }
[INFO] Start minimized { enabled: false, launchedHidden: false }
[INFO] Whisper initialization complete { totalTimeMs: 1407, serverRunning: false }
```

The native compiler attempts for the Windows key listener/text monitor failed because compiler tools were unavailable; downloaded prebuilt binaries succeeded. The fast-paste binary download also succeeded. The private brand-font release was inaccessible, so the documented bundled-font fallback was used. No required download step aborted the launch. Optional runtime warnings included missing `windows-mic-listener.exe` (polling fallback), missing `nircmd.exe` (PowerShell fallback), and no local Whisper server. Managed-cloud config requests reported `OpenWhispr API URL not configured`.

During live source updates, the development log also recorded React `removeChild` errors. After changes stabilized, a clean control-panel reload rendered successfully and recorded zero uncaught runtime exceptions. This is launch/runtime evidence, not a full visual or microphone/paste acceptance test.

Logs are local-only under `%TEMP%/myvoice-checks/`: `baseline-test.log`, `final-test.log`, `final-lint.log`, `final-typecheck.log`, `final-i18n.log`, `dev.log`, `monitor-smoke.log`, `import-dictionary.log`, `runtime-check.log`, and `reload-check.log`.

## Unverified and reviewer questions

- No Soniox key is present. **No live Soniox connection, recognition, latency, billing, or provider connection-test call was made.** Socket tests use localhost mocks. OpenAI/Gemini cleanup behavior was also tested with mocks, not paid live calls.
- Real corrections in Notepad, Chrome textarea, and VS Code, physical microphone capture, global hotkeys, target-app paste, packaged Windows distribution, and non-Windows behavior remain unverified.
- Should Soniox Japanese cleanup suppress upstream's explicit single-language suffix, or should users keep transcription language on Auto? The supplied prompt has not been edited to hide the conflict.
- After a Soniox key and a native toolchain are available, please run a short mixed Japanese/English dictation and visible-target correction checks. Confirm whether the suggested small cleanup models meet HM's Japanese rewrite-quality expectations.
- The 423 entries were imported into the development profile. Should the eventual packaged/production profile receive the same file through its new Import control?

No local fallback, Soniox meetings, hotkey redesign, branding/analytics changes, or app rename was implemented.
