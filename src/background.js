import { collectFields, fillFields } from "./page-functions.js";
import { planAssignments, listModels, buildFillItems, hideCard, FillError } from "./planner.js";
import { PROVIDERS, SETTINGS_KEYS, activeSettings } from "./constants.js";

const BADGE_MS = 2500;
const FRAMES_LOAD_MS = 3000;
// Defined only in the test build (build.mjs --test), which talks to a local mock API.
const API_BASE_URLS = typeof __TEST_API_BASE_URLS__ === "undefined" ? {} : __TEST_API_BASE_URLS__;
const t = (key, subs) => chrome.i18n.getMessage(key, subs) || key;
const isHttps = (url) => {
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
};

// First install: open Settings so the API key can be added.
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === chrome.runtime.OnInstalledReason.INSTALL) chrome.runtime.openOptionsPage();
});

// Toolbar button / shortcut: show the card form on top of the page itself. It has to
// live in the page's DOM because browsers don't offer saved cards on extension pages.
chrome.action.onClicked.addListener(async (tab) => {
  if (!isHttps(tab.url)) {
    flashBadge(tab.id);
    return;
  }
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["overlay.js"] });
  } catch (err) {
    console.error("Card Fill: could not show the form on this page",
      { tabId: tab.id, error: String(err?.message || err) });
    flashBadge(tab.id);
  }
});

function flashBadge(tabId) {
  chrome.action.setBadgeBackgroundColor({ tabId, color: "#c62b3b" });
  chrome.action.setBadgeText({ tabId, text: "!" });
  setTimeout(() => chrome.action.setBadgeText({ tabId, text: "" }), BADGE_MS);
}

// Messages come only from the overlay: a content script of this extension running in a
// web page. Extension pages (Settings) can't ask for a fill.
// The one exception: Settings asks for the model lists.
const fromOverlay = (sender) =>
  sender.id === chrome.runtime.id && sender.tab !== undefined && !sender.url?.startsWith(chrome.runtime.getURL(""));
const fromSettings = (sender) =>
  sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL("options.html"));

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "listModels" && fromSettings(sender)) {
    refreshModels(msg.provider, msg.apiKey).then(
      (models) => sendResponse({ ok: true, models }),
      (err) => sendResponse({ ok: false, error: err instanceof FillError ? t(err.key, err.subs) : t("errGeneric") }));
    return true;
  }
  if (!fromOverlay(sender)) return false;
  const tabId = sender.tab.id;

  const reply = (promise) => {
    promise
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((err) => {
        const error = err instanceof FillError ? t(err.key, err.subs) : t("errGeneric");
        console.error(`Card Fill: ${msg.type} failed`,
          { tabId, key: err?.key, error: String(err?.message || err), cause: err?.cause });
        sendResponse({ ok: false, error });
      });
    return true; // keep the channel open for the async reply
  };

  switch (msg?.type) {
    case "fill":
      return reply(fillTab(tabId, msg.card, msg));
    case "getRemembered":
      return reply(getRemembered());
    case "remember":
      return reply(remember(msg.card));
    case "forget":
      return reply(chrome.storage.session.remove("card").then(() => ({})));
    case "openOptions":
      return reply(chrome.runtime.openOptionsPage().then(() => ({})));
    default:
      return false;
  }
});

// Settings asks for both providers at once. Their lists share one storage entry, so it is
// updated one at a time; otherwise one list would overwrite the other.
let modelListsQueue = Promise.resolve();

// Fetches the provider's current models with the key typed in Settings and keeps them, so
// new models are offered without an update of the extension.
async function refreshModels(provider, apiKey) {
  if (!PROVIDERS[provider] || !apiKey) throw new FillError("errNoKey");
  const models = await listModels({ provider, apiKey, baseURL: API_BASE_URLS[provider] });
  const saved = modelListsQueue.then(async () => {
    const { modelLists = {} } = await chrome.storage.local.get("modelLists");
    await chrome.storage.local.set({ modelLists: { ...modelLists, [provider]: models } });
  });
  modelListsQueue = saved.catch(() => {}); // a failed save must not block the next one
  await saved;
  return models;
}

// "Remember" keeps the card in memory (storage.session) until the browser closes. The CVC
// is never kept, and only the last four digits ever go back to the page.
async function remember({ number, expMonth, expYear, name }) {
  await chrome.storage.session.set({ card: { number, expMonth, expYear, name } });
  return {};
}

async function getRemembered() {
  const { card } = await chrome.storage.session.get("card");
  return { remembered: card ? { last4: card.number.slice(-4) } : null };
}

async function fillTab(tabId, typed, { useRemembered, forget }) {
  // With "Remember" unticked, forget the card before anything slow or that can fail: the
  // page may navigate, or this worker stop, before the fill is done.
  const { card: saved } = await chrome.storage.session.get("card");
  if (forget) await chrome.storage.session.remove("card");

  const { provider, apiKey, model } = activeSettings(await chrome.storage.local.get(SETTINGS_KEYS));
  if (!apiKey) throw new FillError("errNoKey");

  let card = typed;
  if (useRemembered) {
    if (!saved) throw new FillError("errNoRemembered");
    // What was typed this time (expiry, CVC, name) wins over what was remembered.
    const typedValues = Object.fromEntries(Object.entries(typed).filter(([, v]) => v !== "" && v !== undefined));
    card = { ...saved, ...typedValues };
  }

  const tab = await chrome.tabs.get(tabId);
  if (!isHttps(tab.url)) throw new FillError("errNotSecure");

  // 1. Describe the fields in every frame we may enter: the page itself (activeTab), plus
  //    payment frames from other sites when that option is allowed in Settings.
  //    A payment frame may still be loading, so give the frames a moment, but no more: one
  //    stuck ad frame would otherwise block the fill for as long as it hangs.
  await Promise.race([
    chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => {} }).catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, FRAMES_LOAD_MS)),
  ]);
  const runToken = crypto.randomUUID();
  const frameResults = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    injectImmediately: true,
    func: collectFields,
    args: [runToken],
  });
  const fields = [];
  for (const { frameId, result } of frameResults) {
    if (!result?.secure) continue; // never offer non-https frames
    for (const field of result.fields) {
      fields.push({ ...field, frame: result.host, field_id: `${frameId}:${field.localId}`, frameId });
    }
  }
  if (fields.length === 0) throw new FillError("errNoFields");

  // 2. Ask the AI which field is which. Only descriptions and hostnames are sent.
  const assignments = await planAssignments({
    provider,
    apiKey,
    baseURL: API_BASE_URLS[provider],
    model,
    pageHost: new URL(tab.url).host,
    fields: hideCard(fields.map(({ frameId, localId, ...described }) => described), card),
  });
  if (assignments.length === 0) throw new FillError("errNoCardFields");

  // 3. Fill, frame by frame.
  const fieldsById = new Map(fields.map((f) => [f.field_id, f]));
  const itemsByFrame = Map.groupBy(buildFillItems(assignments, card, fieldsById), (item) => item.frameId);
  const results = [];
  for (const [frameId, items] of itemsByFrame) {
    const [filled] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId] },
      injectImmediately: true,
      func: fillFields,
      args: [runToken, items.map(({ frameId: _, ...item }) => item)],
    });
    results.push(...(filled?.result ?? []));
  }
  if (results.length === 0) throw new FillError("errNoCardFields");
  return { results };
}
