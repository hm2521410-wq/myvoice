const { extractCorrectionCandidates, editDistance } = require("../utils/correctionLearner");
const { isTypedCandidate, rejectionReason } = require("./correctionJudge");

function supersedes(earlier, later) {
  const a = earlier.normalize("NFKC").toLowerCase();
  const b = later.normalize("NFKC").toLowerCase();
  if (b.includes(a) || (a.startsWith(b) && a.length - b.length <= 2)) return true;
  const distance = Math.min(a.length, b.length) >= 5 ? 2 : 1;
  return Math.max(a.length, b.length) <= 30 && Math.abs(a.length - b.length) <= distance &&
    editDistance(a, b) <= distance;
}

function monitorCorrections(monitor, { judge, getDictionary, save, log }) {
  let session = null;
  let generation = 0;

  function start(originalText) {
    session = { originalText, finalText: null, fragments: [], skipped: [], generation };
  }

  function typed({ fragment, reading, originalText } = {}) {
    if (!session || originalText !== session.originalText || typeof fragment !== "string") return;
    const term = fragment.trim();
    if (!term) return;
    session.fragments = session.fragments.filter((previous) => {
      if (!supersedes(previous.term, term)) return true;
      session.skipped.push({ term: previous.term, reason: "superseded" });
      return false;
    });
    if (isTypedCandidate(originalText, term)) {
      session.fragments.push({ replaced: null, term, ...(typeof reading === "string" && reading ? { reading: reading.slice(0, 80) } : {}) });
    } else {
      session.skipped.push({ term: term.slice(0, 80), reason: "ineligible fragment" });
    }
  }

  function edited({ originalText, newFieldValue } = {}) {
    if (!session || originalText !== session.originalText || typeof newFieldValue !== "string") return;
    if (!newFieldValue.trim()) return finish();
    session.finalText = newFieldValue;
  }

  async function finish(cancelReason) {
    if (!session) return;
    // Detach synchronously: a clear followed by stop must not judge twice,
    // and the next paste can start while this batch is awaiting HTTP.
    const batch = session;
    session = null;
    const { originalText, finalText, fragments, skipped } = batch;
    const decision = { candidates: [], skipped, verdicts: [], saved: [] };
    try {
      if (cancelReason) {
        decision.reason = cancelReason;
        return;
      }
      const candidates = [...extractCorrectionCandidates(originalText, finalText), ...fragments];
      decision.candidates = candidates;
      if (!candidates.length) {
        decision.reason = "no eligible final correction";
        return;
      }
      const result = await judge({ originalText, finalText, candidates });
      Object.assign(decision, result);
      if (result.reason) return;
      if (batch.generation !== generation) {
        decision.reason = "learning cancelled";
        return;
      }
      // Read and write synchronously after HTTP. Other sessions or the user
      // may have added terms while the verdict was in flight.
      const known = new Set(getDictionary().map((word) => word.toLowerCase()));
      const terms = [];
      for (const verdict of result.verdicts) {
        if (!verdict.keep) continue;
        const reason = rejectionReason(originalText, finalText, candidates[verdict.id], verdict, known);
        if (reason || terms.length >= 2) {
          verdict.skipped = reason || "session limit";
          continue;
        }
        terms.push(verdict.term);
        known.add(verdict.term.toLowerCase());
      }
      if (!terms.length) decision.reason = "no accepted new terms";
      else if (save(terms)) decision.saved = terms;
      else decision.reason = "dictionary save failed";
    } catch {
      decision.reason = "decision failed";
    } finally {
      log(decision);
    }
  }

  function cancel() {
    generation++;
    finish("learning cancelled");
  }
  monitor.on("monitoring-started", start);
  monitor.on("text-typed", typed);
  monitor.on("text-edited", edited);
  monitor.on("monitoring-stopped", finish);
  return {
    cancel,
    dispose() {
      cancel();
      monitor.off("monitoring-started", start);
      monitor.off("text-typed", typed);
      monitor.off("text-edited", edited);
      monitor.off("monitoring-stopped", finish);
    },
  };
}

module.exports = { monitorCorrections };
