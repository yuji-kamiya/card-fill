import { PROVIDERS, SETTINGS_KEYS, activeSettings, offeredModels } from "./constants.js";

const $ = (id) => document.getElementById(id);
const t = (key, subs) => chrome.i18n.getMessage(key, subs) || key;
const FRAMES = { origins: ["https://*/*"] };

document.documentElement.lang = chrome.i18n.getUILanguage();
for (const node of document.querySelectorAll("[data-i18n]")) node.textContent = t(node.dataset.i18n);

// One list of every model, grouped by provider. The key field follows the chosen model.
// Each provider's list is refreshed from its API once a key is there, so new models
// appear without an update; until then the starting list in constants.js is shown.
const lists = {};
const providerOfSelected = () => $("model").selectedOptions[0]?.parentElement.dataset.provider;

function showModels(selected) {
  $("model").replaceChildren(...Object.entries(PROVIDERS).map(([id, p]) => {
    const group = Object.assign(document.createElement("optgroup"), { label: p.company });
    group.dataset.provider = id;
    group.append(...offeredModels(lists, id).map((m) =>
      Object.assign(document.createElement("option"), { value: m.id, textContent: m.name })));
    return group;
  }));
  $("model").value = selected;
  if (!$("model").value) $("model").value = activeSettings(lists).model.id;
}

// Keys typed for each provider, kept while the model is switched back and forth.
const keys = {};
function showKey() {
  const p = PROVIDERS[providerOfSelected()];
  $("apiKeyLabel").textContent = t("optApiKey", [p.company]);
  $("getKey").href = p.keyUrl;
  $("apiKey").placeholder = p.keyPlaceholder;
  $("apiKey").value = keys[p.keyField] || "";
}

async function refresh(provider) {
  const apiKey = keys[PROVIDERS[provider].keyField]?.trim();
  if (!apiKey) return;
  const reply = await chrome.runtime.sendMessage({ type: "listModels", provider, apiKey });
  if (!reply?.ok || reply.models.length === 0) return; // keep the list shown
  lists.modelLists = { ...lists.modelLists, [provider]: reply.models };
  showModels($("model").value);
  showKey();
}

chrome.storage.local.get(SETTINGS_KEYS).then((stored) => {
  for (const p of Object.values(PROVIDERS)) keys[p.keyField] = stored[p.keyField] || "";
  lists.modelLists = stored.modelLists;
  const { model, apiKey } = activeSettings(stored);
  showModels(model.id);
  showKey();
  if (!apiKey) $("apiKey").focus();
  for (const provider of Object.keys(PROVIDERS)) refresh(provider);
});
$("model").addEventListener("change", showKey);
$("apiKey").addEventListener("input", (e) => { keys[PROVIDERS[providerOfSelected()].keyField] = e.target.value; });
$("apiKey").addEventListener("change", () => refresh(providerOfSelected()));

// Payment frames from other sites need host access; ask only when switched on.
chrome.permissions.contains(FRAMES).then((has) => { $("frames").checked = has; });
$("frames").addEventListener("change", async (e) => {
  const want = e.target.checked;
  const ok = want ? await chrome.permissions.request(FRAMES) : await chrome.permissions.remove(FRAMES);
  if (!ok) e.target.checked = !want;
});

chrome.commands.getAll().then((cmds) => {
  const key = cmds.find((c) => c.name === "_execute_action")?.shortcut;
  $("shortcut").textContent = key || t("optShortcutNone");
});
$("changeShortcut").addEventListener("click", (e) => {
  e.preventDefault();
  const isEdge = navigator.userAgentData?.brands?.some((b) => b.brand === "Microsoft Edge");
  chrome.tabs.create({ url: `${isEdge ? "edge" : "chrome"}://extensions/shortcuts` });
});

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const trimmed = Object.fromEntries(Object.entries(keys).map(([field, key]) => [field, key.trim()]));
  await chrome.storage.local.set({ model: $("model").value, ...trimmed });
  $("saved").classList.add("on");
  setTimeout(() => $("saved").classList.remove("on"), 1500);
});
