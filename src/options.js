import { DEFAULT_MODEL } from "./constants.js";

const $ = (id) => document.getElementById(id);
const t = (key) => chrome.i18n.getMessage(key) || key;
const FRAMES = { origins: ["https://*/*"] };

document.documentElement.lang = chrome.i18n.getUILanguage();
for (const node of document.querySelectorAll("[data-i18n]")) node.textContent = t(node.dataset.i18n);
$("model").placeholder = DEFAULT_MODEL;

chrome.storage.local.get(["apiKey", "model"]).then(({ apiKey, model }) => {
  $("apiKey").value = apiKey || "";
  $("model").value = model || "";
  if (!apiKey) $("apiKey").focus();
});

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
  await chrome.storage.local.set({ apiKey: $("apiKey").value.trim(), model: $("model").value.trim() });
  $("saved").classList.add("on");
  setTimeout(() => $("saved").classList.remove("on"), 1500);
});
