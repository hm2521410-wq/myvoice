import { useTranslation } from "react-i18next";
import { useSettingsStore } from "../stores/settingsStore";
import { cleanupOrder, usesCleanupFailover } from "../helpers/cleanupFailover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

export default function CleanupProviderOrder() {
  const { t } = useTranslation();
  const order = useSettingsStore((s) => s.cleanupProviderOrder);
  const mode = useSettingsStore((s) => s.cleanupMode);
  const provider = useSettingsStore((s) => s.cleanupProvider);
  if (!usesCleanupFailover({ cleanupMode: mode, cleanupProvider: provider })) return null;
  const current = cleanupOrder(order);
  const change = (index: number, id: string) => {
    const next = [...current];
    const previousIndex = next.indexOf(id);
    if (previousIndex >= 0) [next[index], next[previousIndex]] = [next[previousIndex], next[index]];
    useSettingsStore.getState().setCleanupProviderOrder(next.join(","));
    // Keep the main model picker in sync with the selected primary.
    if (index === 0) {
      useSettingsStore.getState().setCleanupProvider(id === "openai" ? "openai" : "gemini");
      useSettingsStore.getState().setCleanupModel("");
    }
  };
  return (
    <div className="flex gap-3">
      {[0, 1].map((index) => (
        <label key={index} className="flex-1 text-sm">
          {t(index === 0 ? "myvoice.primary" : "myvoice.fallback")}
          <Select value={current[index]} onValueChange={(id) => change(index, id)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="openai">OpenAI</SelectItem>
              <SelectItem value="gemini">Gemini Flash</SelectItem>
              <SelectItem value="gemini-lite">Gemini Flash-Lite</SelectItem>
            </SelectContent>
          </Select>
        </label>
      ))}
    </div>
  );
}
