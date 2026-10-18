import registry from "./modelRegistryData.json" with { type: "json" };
import { CLEANUP_MODELS } from "../helpers/cleanupFailover.js";

/** Small, low-latency registry models; a suggestion never changes saved choices. */
export function suggestCleanupModel(
  keys: { openaiApiKey?: string; geminiApiKey?: string },
  allowedProviders: string[] = ["openai", "gemini"]
) {
  const preferences = [
    { provider: "openai", model: CLEANUP_MODELS.openai, key: keys.openaiApiKey },
    { provider: "gemini", model: CLEANUP_MODELS.gemini, key: keys.geminiApiKey },
  ];
  for (const choice of preferences) {
    if (!choice.key?.trim() || !allowedProviders.includes(choice.provider)) continue;
    const provider = registry.cloudProviders.find((entry) => entry.id === choice.provider);
    const model = provider?.models.find((entry) => entry.id === choice.model);
    if (provider && model)
      return {
        provider: provider.id,
        providerName: provider.name,
        model: model.id,
        modelName: model.name,
      };
  }
  return null;
}
