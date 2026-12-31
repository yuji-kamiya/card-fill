// Shared setup for the browser tests (Playwright + Chromium).
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (rel) => fileURLToPath(new URL(rel, import.meta.url));

export const CHECKOUT_HTML = readFileSync(here("../fixtures/checkout.html"), "utf8");
export const html = (body) => ({ contentType: "text/html; charset=utf-8", body });

/**
 * Runs a self-contained function (like the ones in src/page-functions.js) in the page
 * with several arguments, the way chrome.scripting.executeScript({ func, args }) does.
 */
export const callInPage = (page, fn, ...args) =>
  page.evaluate(`(${fn.toString()})(...${JSON.stringify(args)})`);

// Fail well before the runner's --test-timeout, so the error names the step that got stuck.
const STEP_TIMEOUT_MS = 10_000;

// Launching Chromium is the slow part, so a test file launches it once.
let browser;

/**
 * A plain browser page (no extension) showing `body` at `url`, in a context of its own.
 * A file that uses this must call closeBrowser() in a top-level after().
 */
export async function openPage(url, body = CHECKOUT_HTML) {
  browser ??= await chromium.launch();
  const context = await browser.newContext();
  context.setDefaultTimeout(STEP_TIMEOUT_MS);
  const page = await context.newPage();
  await page.route(`${new URL(url).origin}/**`, (route) => route.fulfill(html(body)));
  await page.goto(url);
  return { page, close: () => context.close() };
}

export const closeBrowser = () => browser?.close();

/**
 * Chromium with the test build of the extension (dist-test/), which has host access to
 * the test domains only and calls the local mock API. `npm test` builds it first.
 * `pages` maps origins to the HTML they serve.
 */
export async function launchExtension({ lang = "en", pages = {} } = {}) {
  const ext = here("../../dist-test");
  const context = await chromium.launchPersistentContext("", {
    headless: false,
    args: ["--headless=new", `--lang=${lang}`, `--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  context.setDefaultTimeout(STEP_TIMEOUT_MS);
  for (const [origin, body] of Object.entries(pages)) {
    await context.route(`${origin}/**`, (route) => route.fulfill(html(body)));
  }
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent("serviceworker");

  // An extension page gives the test chrome.* APIs to drive the extension with.
  const control = await context.newPage();
  await control.goto(`chrome-extension://${new URL(worker.url()).host}/options.html`);

  return {
    context,
    worker,
    control,
    open: async (url) => {
      const page = await context.newPage();
      await page.goto(url);
      return page;
    },
    setApiKey: (apiKey) => control.evaluate((key) => chrome.storage.local.set({ apiKey: key }), apiKey),
    /** Shows the card form on the tab at `url`, the way the toolbar button does. */
    showOverlay: (url) => control.evaluate(async (u) => {
      const [tab] = await chrome.tabs.query({ url: `${u}*` });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["overlay.js"] });
    }, url),
    /** Sends a message to the background from the tab at `url`, as the overlay does. */
    sendFromTab: (url, message) => control.evaluate(async ({ url, message }) => {
      const [tab] = await chrome.tabs.query({ url: `${url}*` });
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id }, func: (m) => chrome.runtime.sendMessage(m), args: [message],
      });
      return result;
    }, { url, message }),
    /** Stops the background worker, as Chrome does when a message goes unanswered for too long. */
    stopWorker: async () => {
      const cdp = await context.newCDPSession(control);
      await cdp.send("ServiceWorker.enable");
      await cdp.send("ServiceWorker.stopAllWorkers");
      await cdp.detach();
    },
    close: () => context.close(),
  };
}
