import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Upload } from "./icons";
import { Button } from "./ui/button";
import { useToast } from "./ui/useToast";
import { useSettingsStore } from "../stores/settingsStore";
import { applyDictionaryFileImport } from "../helpers/dictionaryImport";

export default function DictionaryFileImport() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept=".json,.txt"
        className="hidden"
        aria-label={t("dictionary.importFile")}
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          setPending(true);
          try {
            const count = applyDictionaryFileImport(
              await file.text(),
              file.name,
              useSettingsStore.getState()
            );
            toast({ title: t("dictionary.importFileComplete", { count }) });
          } catch {
            toast({
              title: t("dictionary.importFileFailed"),
              description: t("dictionary.importFileInvalid"),
              variant: "destructive",
            });
          } finally {
            setPending(false);
          }
        }}
      />
      <Button variant="outline" size="sm" disabled={pending} onClick={() => input.current?.click()}>
        <Upload size={14} />
        {t("dictionary.importFile")}
      </Button>
    </>
  );
}
