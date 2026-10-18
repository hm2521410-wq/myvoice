import { PROVIDER_ERROR_CODES as C } from "./providerHttpErrors.js";

export class SonioxFailover {
  constructor({ now = Date.now, notify = () => {} } = {}) {
    this.now = now;
    this.notify = notify;
    this.retryAfter = 0;
    this.state = "soniox";
    this.lowBalance = false;
  }

  get coolingDown() {
    return this.now() < this.retryAfter;
  }

  failed(error = {}) {
    // A later generic finalize/stop failure must not downgrade an already
    // classified quota failure, repeat its notice, or extend its cooldown.
    const quota = error.code === C.QUOTA_EXHAUSTED || this.coolingDown;
    if (quota && !this.coolingDown) this.retryAfter = this.now() + 30 * 60_000;
    const state = quota ? "local-quota" : "local";
    if (state !== this.state) {
      this.state = state;
      this.notify(quota ? "sonioxExhausted" : "sonioxLocal", {
        reasonCode: error.code || C.UNREACHABLE,
      });
    }
  }

  recovered() {
    this.retryAfter = 0;
    if (this.state !== "soniox") {
      this.state = "soniox";
      this.notify("sonioxRecovered");
    }
  }

  balance(result) {
    if (!result?.success || result.invoiceBilling) return;
    const low = Number.isFinite(result.balanceUsd) && result.balanceUsd < 1;
    if (low && !this.lowBalance) this.notify("sonioxLowBalance");
    this.lowBalance = low;
  }
}
