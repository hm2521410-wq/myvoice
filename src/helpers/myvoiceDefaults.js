import { CLEANUP_MODELS, DEFAULT_CLEANUP_ORDER } from "./cleanupFailover.js";

const TRANSCRIPTION_KEYS = [
  "transcriptionMode",
  "useLocalWhisper",
  "cloudTranscriptionMode",
  "cloudTranscriptionProvider",
  "cloudTranscriptionModel",
];
const CLEANUP_KEYS = [
  "cleanupMode",
  "cleanupCloudMode",
  "cleanupProvider",
  "cleanupModel",
  "reasoningMode",
  "cloudReasoningMode",
  "reasoningProvider",
  "reasoningModel",
];
const DEFAULTS = {
  preferredLanguage: "ja",
  spokenLanguages: ["ja", "en"],
  localTranscriptionProvider: "whisper",
  whisperModel: "turbo",
  fallbackWhisperModel: "turbo",
  allowLocalFallback: true,
  useCleanupModel: true,
  cleanupProviderOrder: DEFAULT_CLEANUP_ORDER,
  // The idle pill sits over other apps all day; show it only while dictating.
  floatingIconAutoHide: true,
};

// Capture before upstream migrations synthesize mode keys for a fresh profile.
export function captureMyvoiceSettings(storage) {
  return Object.fromEntries(
    [...new Set([...TRANSCRIPTION_KEYS, ...CLEANUP_KEYS, ...Object.keys(DEFAULTS)])].map((key) => [
      key,
      storage.getItem(key),
    ])
  );
}

export function myvoiceDefaults(saved, hasSonioxKey) {
  const patch = Object.fromEntries(Object.entries(DEFAULTS).filter(([key]) => saved[key] == null));
  const freshTranscription = !TRANSCRIPTION_KEYS.some((key) => saved[key] != null);
  if (hasSonioxKey && freshTranscription)
    Object.assign(patch, {
      transcriptionMode: "providers",
      useLocalWhisper: false,
      cloudTranscriptionMode: "byok",
      cloudTranscriptionProvider: "soniox",
      cloudTranscriptionModel: "stt-rt-v5",
    });
  if (!CLEANUP_KEYS.some((key) => saved[key] != null))
    Object.assign(patch, {
      cleanupMode: "providers",
      cleanupCloudMode: "byok",
      cleanupProvider: "openai",
      cleanupModel: CLEANUP_MODELS.openai,
    });
  return { patch, preconfigured: Boolean(hasSonioxKey && freshTranscription) };
}
