#!/usr/bin/env node
// Node 24. Personal inputs, dictionaries and reports belong outside the repo.
// node scripts/myvoice/compare-cleanup.mjs [inputs.json] [out.md]
//   --openai-models gpt-5-mini,gpt-5-nano --gemini-models gemini-3.8-flash
//   --dictionary ../dictionary/initial_dictionary.json --timeout-ms 30000
// Inputs: ["raw transcript", ...] or {inputs: [...], dictionary: ["term", ...]}.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import registry from "../../src/models/modelRegistryData.json" with { type: "json" };
import prompts from "../../src/locales/ja/prompts.json" with { type: "json" };
import { dictionaryTerms } from "../../src/helpers/dictionaryGuards.js";
import { providerHttpError, asProviderError } from "../../src/helpers/providerHttpErrors.js";
import { CLEANUP_MODELS } from "../../src/helpers/cleanupFailover.js";
import {
  OPENAI_CLEANUP_EFFORT,
  fetchCleanupEffortFallback,
} from "../../src/helpers/cleanupOpenai.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const evalDir = path.resolve(root, "../eval");
// Match the native cleanup provider's supported controls, not a generic
// "minimal" setting (3.8 Flash rejects it with HTTP 400).
const geminiThinking = {
  "gemini-3.8-flash": { thinkingLevel: "low" },
  "gemini-3.5-flash": { thinkingLevel: "minimal" },
  "gemini-3.5-flash-lite": { thinkingLevel: "minimal" },
  "gemini-3.1-flash-lite": { thinkingLevel: "minimal" },
  "gemini-3-flash-preview": { thinkingLevel: "minimal" },
  "gemini-3.1-pro-preview": { thinkingLevel: "low" },
  "gemini-2.5-flash": { thinkingBudget: 0 },
  "gemini-2.5-flash-lite": { thinkingBudget: 0 },
  "gemini-2.5-pro": { thinkingBudget: 128 },
};
const cell = (value) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\|/g, "&#124;")
    .replace(/\r?\n/g, "<br>");

export function parseArgs(args) {
  const options = {
    openai: [CLEANUP_MODELS.openai],
    gemini: [CLEANUP_MODELS.gemini],
    timeoutMs: 30000,
  };
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flag === "--help") return { help: true };
    if (!flag.startsWith("--")) {
      positional.push(flag);
      continue;
    }
    const value = args[++i];
    if (!value || value.startsWith("--")) throw Error("Missing option value");
    if (flag === "--openai-models" || flag === "--gemini-models") {
      options[flag === "--openai-models" ? "openai" : "gemini"] = [
        ...new Set(
          value
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        ),
      ];
    } else if (flag === "--dictionary") options.dictionary = path.resolve(value);
    else if (flag === "--timeout-ms") options.timeoutMs = Number(value);
    else throw Error("Unknown option");
  }
  if (positional.length > 2 || !Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) {
    throw Error("Invalid arguments");
  }
  options.input = path.resolve(positional[0] || path.join(evalDir, "inputs.json"));
  options.output = path.resolve(positional[1] || path.join(evalDir, "comparison.md"));
  for (const provider of ["openai", "gemini"]) {
    const models = registry.cloudProviders.find((p) => p.id === provider).models;
    if (
      !options[provider].length ||
      options[provider].some((id) => !models.some((m) => m.id === id))
    ) {
      throw Error("Choose models present in the provider registry");
    }
  }
  return options;
}

export function cleanupPrompt(dictionary = []) {
  const terms = dictionaryTerms(dictionary);
  return (
    prompts.cleanupPrompt.replace(/\{\{agentName\}\}/g, "Assistant") +
    (terms.length ? prompts.dictionarySuffix + terms.join(", ") : "")
  );
}

async function requestCleanup(provider, model, text, systemPrompt, key, fetchImpl, timeoutMs) {
  const started = performance.now();
  const context = { provider, model, surface: "llm" };
  try {
    const openai = provider === "openai";
    const modelInfo = registry.cloudProviders
      .find((p) => p.id === provider)
      .models.find((m) => m.id === model);
    const url = openai
      ? "https://api.openai.com/v1/chat/completions"
      : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const input = `<transcript>\n${text}\n</transcript>\n\nOutput only the cleaned transcript.`;
    const body = openai
      ? {
          model,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: input },
          ],
          // Match the app's allowance for known OpenAI reasoning models;
          // hidden thinking shares this limit with the visible cleanup.
          [modelInfo.tokenParam || "max_tokens"]:
            modelInfo.supportsTemperature === false ? 25000 : 4096,
          ...(modelInfo.supportsTemperature === false ? {} : { temperature: 0 }),
          ...(model === "gpt-5.6-luna" ? { reasoning_effort: OPENAI_CLEANUP_EFFORT } : {}),
        }
      : {
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: "user", parts: [{ text: input }] }],
          generationConfig: {
            temperature: /^gemini-3[.-]/.test(model) ? 1 : 0,
            // Like the app, leave output uncapped: thinking consumes that cap.
            // The request timeout still bounds each comparison attempt.
            ...(geminiThinking[model]
              ? { thinkingConfig: { ...geminiThinking[model], includeThoughts: false } }
              : {}),
          },
        };
    const signal = AbortSignal.timeout(timeoutMs);
    const response = await fetchCleanupEffortFallback(
      () =>
        fetchImpl(url, {
          method: "POST",
          signal,
          headers: {
            "Content-Type": "application/json",
            ...(openai ? { Authorization: `Bearer ${key}` } : { "x-goog-api-key": key }),
          },
          body: JSON.stringify(body),
        }),
      body,
      (details) => console.debug("Cleanup effort rejected; retrying without it", details)
    );
    if (!response.ok)
      throw providerHttpError({ ...context, status: response.status, body: await response.text() });
    const data = await response.json();
    const choice = openai ? data.choices?.[0] : data.candidates?.[0];
    const content = openai
      ? choice?.message?.content
      : choice?.content?.parts
          ?.filter((p) => !p.thought)
          .map((p) => p.text || "")
          .join("");
    const finish = openai ? choice?.finish_reason : choice?.finishReason;
    if (typeof content !== "string" || !["stop", "STOP"].includes(finish)) {
      return {
        error: "INVALID_OR_INCOMPLETE_RESPONSE",
        ms: Math.round(performance.now() - started),
      };
    }
    return { text: content.trim(), ms: Math.round(performance.now() - started) };
  } catch (error) {
    // Never copy response bodies, messages, URLs or request headers into output.
    const classified = asProviderError(error, context);
    return {
      error: classified.messageKey ? classified.code : "REQUEST_FAILED",
      ms: Math.round(performance.now() - started),
    };
  }
}

export async function compareCleanup({
  inputs,
  dictionary = [],
  openai = [CLEANUP_MODELS.openai],
  gemini = [CLEANUP_MODELS.gemini],
  env = process.env,
  fetchImpl = fetch,
  timeoutMs = 30000,
}) {
  if (!Array.isArray(inputs) || !inputs.length || inputs.some((t) => typeof t !== "string")) {
    throw Error("Inputs must be a nonempty array of transcript strings");
  }
  const choices = [
    ...openai.map((model) => ({ provider: "openai", model, key: env.OPENAI_API_KEY?.trim() })),
    ...gemini.map((model) => ({ provider: "gemini", model, key: env.GEMINI_API_KEY?.trim() })),
  ];
  const labels = choices.map(
    (c) => `${c.provider === "openai" ? "OpenAI" : "Gemini"} / ${c.model}`
  );
  const skippedProviders = [...new Set(choices.filter((c) => !c.key).map((c) => c.provider))];
  const lines = [
    "# Japanese cleanup comparison",
    "",
    ...skippedProviders.map((p) => `${p}: skipped (environment API key is unset).`),
    "",
    `| Input | ${labels.map(cell).join(" | ")} | Latency ms |`,
    `| --- | ${labels.map(() => "---").join(" | ")} | --- |`,
  ];
  let passed = 0,
    failed = 0,
    skipped = 0;
  for (const input of inputs) {
    const results = await Promise.all(
      choices.map((c) =>
        c.key
          ? requestCleanup(
              c.provider,
              c.model,
              input,
              cleanupPrompt(dictionary),
              c.key,
              fetchImpl,
              timeoutMs
            )
          : { skipped: true }
      )
    );
    for (const result of results) {
      if (result.skipped) skipped++;
      else if (result.error) failed++;
      else passed++;
    }
    lines.push(
      `| ${cell(input)} | ${results.map((r) => cell(r.skipped ? "Skipped: missing key" : r.error ? `Failed: ${r.error}` : r.text)).join(" | ")} | ${results.map((r, i) => `${cell(labels[i])}: ${r.ms ?? "—"}`).join("<br>")} |`
    );
  }
  return { markdown: lines.join("\n") + "\n", passed, failed, skipped };
}

export async function main(args) {
  const options = parseArgs(args);
  if (options.help) {
    console.log(
      "Usage: node scripts/myvoice/compare-cleanup.mjs [inputs.json] [out.md] [--openai-models id,id] [--gemini-models id,id] [--dictionary words.json] [--timeout-ms 30000]\nDefaults: ../eval/inputs.json and ../eval/comparison.md. JSON: [transcript strings] or {inputs, dictionary}. Without dictionary, reads ../dictionary/initial_dictionary.json if present. Output must be outside the repository."
    );
    return;
  }
  const relative = path.relative(root, options.output);
  if (!relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
    throw Error("Write personal comparison output outside the repository");
  const parsed = JSON.parse((await fs.readFile(options.input, "utf8")).replace(/^\uFEFF/, ""));
  let dictionary = parsed.dictionary;
  if (options.dictionary || !dictionary) {
    try {
      const data = JSON.parse(
        (
          await fs.readFile(
            options.dictionary || path.resolve(root, "../dictionary/initial_dictionary.json"),
            "utf8"
          )
        ).replace(/^\uFEFF/, "")
      );
      dictionary = Array.isArray(data) ? data : data.words;
      if (!Array.isArray(dictionary)) throw Error("Invalid dictionary");
    } catch (error) {
      if (options.dictionary || error.code !== "ENOENT") throw error;
    }
  }
  const result = await compareCleanup({
    ...options,
    inputs: Array.isArray(parsed) ? parsed : parsed.inputs,
    dictionary,
  });
  await fs.mkdir(path.dirname(options.output), { recursive: true });
  await fs.writeFile(options.output, result.markdown, { mode: 0o600 });
  console.log(
    JSON.stringify({
      output: options.output,
      passed: result.passed,
      failed: result.failed,
      skipped: result.skipped,
    })
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch(() => {
    console.error(
      "Comparison failed. Check arguments, input JSON and file permissions; no credentials or input data were logged."
    );
    process.exitCode = 1;
  });
}
