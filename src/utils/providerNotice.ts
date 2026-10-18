import i18n from "../i18n";

/** Only state transitions call this; both notification surfaces use identical copy. */
export function providerNotice(key: string, params: Record<string, string> = {}) {
  const message = String(i18n.t(`myvoice.${key}`, params));
  window.dispatchEvent?.(new CustomEvent("myvoice-provider-notice", { detail: message }));
  window.electronAPI?.showProviderNotice?.(message);
}
