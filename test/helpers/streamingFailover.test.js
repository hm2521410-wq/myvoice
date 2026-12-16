const test = require("node:test");
const assert = require("node:assert/strict");
const { StreamingFailover } = require("../../src/helpers/streamingFailover.js");
const { fetchSonioxBalance } = require("../../src/helpers/sonioxBalance.js");
const { PROVIDER_ERROR_CODES: C } = require("../../src/helpers/providerHttpErrors.js");
const { SonioxStreaming } = require("../../src/helpers/sonioxStreaming.js");

test("Soniox quota skips connections for 30 minutes and reports state changes once", () => {
  let now = 0;
  const notices = [];
  const state = new StreamingFailover({ now: () => now, notify: (key) => notices.push(key) });
  state.failed({ code: C.QUOTA_EXHAUSTED });
  state.failed({ code: C.UNREACHABLE });
  now = 60_000;
  state.failed({ code: C.QUOTA_EXHAUSTED });
  assert.equal(state.retryAfter, 30 * 60_000);
  assert.equal(state.coolingDown, true);
  assert.deepEqual(notices, ["sonioxExhausted"]);
  now = 30 * 60_000;
  assert.equal(state.coolingDown, false);
  state.recovered();
  state.recovered();
  assert.deepEqual(notices, ["sonioxExhausted", "sonioxRecovered"]);
});

for (const code of [C.AUTH_FAILED, C.KEY_MISSING, C.UNREACHABLE, C.UNAVAILABLE, C.TIMEOUT]) {
  test(`Soniox ${code} retries next dictation, notifying once`, () => {
    const notices = [];
    const state = new StreamingFailover({ notify: (key) => notices.push(key) });
    state.failed({ code }); state.failed({ code });
    assert.equal(state.coolingDown, false);
    assert.deepEqual(notices, ["sonioxLocal"]);
    state.recovered();
    assert.deepEqual(notices, ["sonioxLocal", "sonioxRecovered"]);
  });
}

test("balance threshold warns once, rearms after top-up, ignores invoice billing", () => {
  const notices = [];
  const state = new StreamingFailover({ notify: (key) => notices.push(key) });
  for (const balanceUsd of [1, 0.99, 0.5, 2, 0.99]) state.balance({ success: true, balanceUsd });
  state.balance({ success: true, balanceUsd: 0, invoiceBilling: true });
  assert.deepEqual(notices, ["sonioxLowBalance", "sonioxLowBalance"]);
});

test("organization balance uses the documented endpoint and never falls back to the STT key", async () => {
  assert.deepEqual(await fetchSonioxBalance(), { success: false, reason: "organization_key_missing" });
  const result = await fetchSonioxBalance({ key: "test-only", fetchImpl: async (url, options) => {
    assert.equal(url, "https://api.soniox.com/v1/organization/balance");
    assert.equal(options.headers.Authorization, "Bearer test-only");
    return { ok: true, json: async () => ({ available_balance_usd: "0.75", invoice_billing_enabled: false }) };
  } });
  assert.deepEqual(result, { success: true, balanceUsd: 0.75, invoiceBilling: false });
});

test("Soniox typed balance and budget errors classify as quota exhaustion", () => {
  for (const error_type of ["organization_balance_exhausted", "organization_monthly_budget_exhausted", "project_monthly_budget_exhausted"]) {
    const stream = new SonioxStreaming();
    stream.handleMessage({ error_type });
    assert.equal(stream.failure.code, C.QUOTA_EXHAUSTED);
  }
});

test("Gemini announces its own outage and recovery once and never cools down", () => {
  const notices = [];
  const state = new StreamingFailover({ provider: "gemini", notify: (key) => notices.push(key) });
  state.failed({ code: C.QUOTA_EXHAUSTED });
  state.failed("socket closed");
  assert.equal(state.coolingDown, false);
  state.recovered();
  assert.deepEqual(notices, ["geminiLocal", "geminiRecovered"]);
});
