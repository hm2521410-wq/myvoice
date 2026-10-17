import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { useSettingsStore, setResolvedLLMConfig } from "../stores/settingsStore";
import { usePolicySnapshot } from "../hooks/usePolicy";
import { isModeAllowedByPolicy, isProviderAllowedByPolicy } from "../stores/policyRules";
import { suggestCleanupModel } from "../models/cleanupModelSuggestion";
import { Button } from "./ui/button";

export default function CleanupModelSuggestion() {
  const { t } = useTranslation();
  const settings = useSettingsStore(
    useShallow((s) => ({
      uiLanguage: s.uiLanguage,
      cloudTranscriptionProvider: s.cloudTranscriptionProvider,
      cleanupModel: s.cleanupModel,
      openaiApiKey: s.openaiApiKey,
      geminiApiKey: s.geminiApiKey,
    }))
  );
  const policy = usePolicySnapshot();
  if (
    settings.uiLanguage !== "ja" ||
    settings.cloudTranscriptionProvider !== "soniox" ||
    settings.cleanupModel ||
    !isModeAllowedByPolicy(policy, "llm", "providers")
  )
    return null;
  const suggestion = suggestCleanupModel(
    settings,
    ["openai", "gemini"].filter((provider) => isProviderAllowedByPolicy(policy, "llm", provider))
  );
  if (!suggestion) return null;
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() =>
        setResolvedLLMConfig("dictationCleanup", {
          mode: "providers",
          cloudMode: "byok",
          provider: suggestion.provider,
          model: suggestion.model,
        })
      }
    >
      {t("settingsPage.aiModels.useSuggestedCleanup", {
        provider: suggestion.providerName,
        model: suggestion.modelName,
      })}
    </Button>
  );
}
