import { PROVIDER_ERROR_CODES as C } from "./providerHttpErrors.js";

// Tracks one streaming provider (soniox, gemini) whose recordings fall back to
// local Whisper, so each change of state is announced once.
export class StreamingFailover {
  constructor({ provider = "soniox", now = Date.now, notify = () => {} } = {}) {
    this.provider = provider;
    this.now = now;
    this.notify = notify;
    this.retryAfter = 0;
    this.state = "streaming";
    this.lowBalance = false;
  }

  get coolingDown() {
    return this.now() < this.retryAfter;
  }

  failed(error = {}) {
    // A later generic finalize/stop failure must not downgrade an already
    // classified quota failure, repeat its notice, or extend its cooldown.
    // Only Soniox runs on a prepaid balance; Gemini is tried again every time.
    const quota =
      this.provider === "soniox" && (error.code === C.QUOTA_EXHAUSTED || this.coolingDown);
    if (quota && !this.coolingDown) this.retryAfter = this.now() + 30 * 60_000;
    const state = quota ? "local-quota" : "local";
    if (state !== this.state) {
      this.state = state;
      this.notify(`${this.provider}${quota ? "Exhausted" : "Local"}`, {
        reasonCode: error.code || C.UNREACHABLE,
      });
    }
  }

  recovered() {
    this.retryAfter = 0;
    if (this.state !== "streaming") {
      this.state = "streaming";
      this.notify(`${this.provider}Recovered`);
    }
  }

  balance(result) {
    if (!result?.success || result.invoiceBilling) return;
    const low = Number.isFinite(result.balanceUsd) && result.balanceUsd < 1;
    if (low && !this.lowBalance) this.notify("sonioxLowBalance");
    this.lowBalance = low;
  }
}
