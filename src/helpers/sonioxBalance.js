// Organization balance requires a separate organization API key. Project STT
// keys cannot read it (Soniox Organization API docs, verified 2026-10-18).
async function fetchSonioxBalance({ key, fetchImpl = fetch } = {}) {
  if (!key) return { success: false, reason: "organization_key_missing" };
  try {
    const response = await fetchImpl("https://api.soniox.com/v1/organization/balance", {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return { success: false, status: response.status };
    const data = await response.json();
    const balanceUsd = Number(data.available_balance_usd);
    if (!Number.isFinite(balanceUsd)) return { success: false, reason: "invalid_balance" };
    return { success: true, balanceUsd, invoiceBilling: data.invoice_billing_enabled === true };
  } catch {
    return { success: false, reason: "network" };
  }
}

module.exports = { fetchSonioxBalance };
