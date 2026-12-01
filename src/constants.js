// Values shared by the background worker and the Settings page.

/**
 * The AI services Card Fill can ask. The user picks a model; its provider follows from
 * it. Each provider keeps its own API key in storage.local (`keyField`).
 *
 * `models` is only the starting list. Once a key is entered, Settings fetches the
 * provider's current models and keeps them in storage.local (`modelLists`), so new
 * models show up without an update. Per model:
 * - effort: the Claude request may set `effort: "low"`
 * - fallback: the Claude request may ask for a fallback model if it is refused
 */
export const PROVIDERS = {
  anthropic: {
    company: "Anthropic",
    keyField: "apiKey",
    keyUrl: "https://console.anthropic.com/settings/keys",
    keyPlaceholder: "sk-ant-…",
    models: [
      { id: "claude-opus-5-5", name: "Claude Opus 5.5", effort: true, fallback: true },
      { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", effort: true, fallback: true },
      { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", effort: true, fallback: false },
    ],
  },
  openai: {
    company: "OpenAI",
    keyField: "openaiApiKey",
    keyUrl: "https://platform.openai.com/api-keys",
    keyPlaceholder: "sk-…",
    models: [
      { id: "gpt-6.2-astra", name: "GPT-6.2 Astra" },
      { id: "gpt-6.2-sol", name: "GPT-6.2 Sol" },
      { id: "gpt-6.1-terra", name: "GPT-6.1 Terra" },
      { id: "gpt-6-luna", name: "GPT-6 Luna" },
    ],
  },
};

export const DEFAULT_MODEL = "claude-opus-5-5";

/** Every storage.local key the settings use. */
export const SETTINGS_KEYS = ["model", "modelLists", ...Object.values(PROVIDERS).map((p) => p.keyField)];

/** The models offered for `provider`: the last list fetched, or the starting list. */
export const offeredModels = (stored, provider) =>
  stored.modelLists?.[provider]?.length ? stored.modelLists[provider] : PROVIDERS[provider].models;

/** The provider offering model `id`, and its entry, or undefined. */
export function findModel(stored, id) {
  for (const provider of Object.keys(PROVIDERS)) {
    const model = offeredModels(stored, provider).find((m) => m.id === id);
    if (model) return { provider, model };
  }
  return undefined;
}

/**
 * The model to use, its provider and that provider's key, from what storage.local
 * holds. A model no longer offered (or typed freely in 1.0.0) falls back to the
 * default, or to the first model offered if the default is gone too.
 */
export function activeSettings(stored) {
  const found = findModel(stored, stored.model) ?? findModel(stored, DEFAULT_MODEL)
    ?? { provider: "anthropic", model: offeredModels(stored, "anthropic")[0] };
  const { provider, model } = found;
  return { provider, model, apiKey: stored[PROVIDERS[provider].keyField] || "" };
}

/** "gpt-6.2-astra" → "GPT-6.2 Astra" (OpenAI's model list has ids only). */
export function openaiModelName(id) {
  const [, version, rest = ""] = id.match(/^gpt-([^-]+)(.*)$/) ?? [, id];
  return `GPT-${version}${rest.replace(/-(\w)/g, (_, c) => ` ${c.toUpperCase()}`)}`;
}
