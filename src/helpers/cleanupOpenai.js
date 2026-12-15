// Shared by the app's family constraints and the standalone comparison tool.
// "low", not "none": without thinking Luna leaves spoken self-corrections in.
export const OPENAI_CLEANUP_EFFORT = "low";

/**
 * @param {() => Promise<Response>} doFetch
 * @param {Record<string, any>} body
 * @param {(details: {status: number, stripped: string[]}) => void} logRejection
 */
export async function fetchCleanupEffortFallback(doFetch, body, logRejection = () => {}) {
  const response = await doFetch();
  if (response.status !== 400 || body.model !== "gpt-5.6-luna") return response;
  const param =
    body.reasoning?.effort === OPENAI_CLEANUP_EFFORT
      ? "reasoning"
      : body.reasoning_effort === OPENAI_CLEANUP_EFFORT
        ? "reasoning_effort"
        : null;
  if (!param) return response;
  logRejection({ status: response.status, stripped: [param] });
  delete body[param];
  void response.body?.cancel();
  return doFetch();
}
