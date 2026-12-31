// The built extension (dist-test/) end to end, with the Anthropic and OpenAI APIs replaced by a local mock.
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { launchExtension, CHECKOUT_HTML } from "./helpers.mjs";
import { startMockApi, messageWith, responseWith, apiOf, sentPage, MODEL_LISTS, INVALID_KEY, NO_ANSWER } from "./mock-api.mjs";

const SHOP = "https://shop.example.com/checkout";
const HTTP_SHOP = "http://plain.example.com/checkout";
const PAYMENT_FORM = '<form><label>Card number <input name="pan"></label></form>';
const TEST_CARD = { number: "4111111111111111", expMonth: 3, expYear: 2026, cvc: "123" };

/** The mock's answer for the fixture: maps field names to roles via the request's ids. */
const answerFor = (plan) => (request) => {
  const { fields } = sentPage(request);
  const assignments = plan.map(({ name, ...a }) => ({ field_id: fields.find((f) => f.name === name).field_id, ...a }));
  return apiOf(request) === "openai" ? responseWith(assignments) : messageWith(assignments);
};
const SPLIT_PLAN = [
  ...["cn1", "cn2", "cn3", "cn4"].map((name, i) => ({ name, role: "cc_number_part", part_index: i + 1 })),
  { name: "em", role: "exp_month", part_index: 0 },
  { name: "ey", role: "exp_year", part_index: 0 },
  { name: "sc", role: "cvc", part_index: 0 },
];

let api;
before(async () => { api = await startMockApi(); });
after(() => api.close());
beforeEach(() => {
  api.requests.length = 0;
  api.listings.length = 0;
  api.errors.length = 0;
  api.replyWith(() => INVALID_KEY);
  api.listWith(() => INVALID_KEY);
});

// A mock that throws answers 400, which a test could take for an API error it expects.
afterEach(() => assert.deepEqual(api.errors, []));

describe("overlay", () => {
  let ext, shop;
  const overlay = (selector = "") => `#ccfill-overlay ${selector}`;
  const submitAndWait = async () => {
    await shop.click(overlay(".cf-submit"));
    await shop.waitForFunction(() => !document.querySelector("#ccfill-overlay .cf-submit")?.disabled);
  };
  const invalid = () => shop.$$eval(overlay("[aria-invalid=true]"), (els) => els.map((e) => e.id));
  before(async () => {
    ext = await launchExtension({ lang: "ja", pages: { "https://shop.example.com": CHECKOUT_HTML } });
    shop = await ext.open(SHOP);
    await ext.setApiKey("sk-ant-test");
    await ext.showOverlay(SHOP);
    await shop.bringToFront();
  });
  after(() => ext.close());
  // On first install Settings opens in a tab of its own, which can come up late and take the front.
  beforeEach(() => shop.bringToFront());

  it("appears once, focused on the card number, even if opened twice", async () => {
    await ext.showOverlay(SHOP);
    assert.equal(await shop.locator("#ccfill-overlay").count(), 1);
    assert.equal(await shop.evaluate(() => document.activeElement?.id), "ccfill-number");
  });

  it("uses the browser's card autofill tokens", async () => {
    const tokens = await shop.$$eval(overlay("[autocomplete]:is(input, select)"), (els) => els.map((e) => e.autocomplete));
    assert.deepEqual(tokens, ["cc-number", "cc-exp-month", "cc-exp-year", "cc-csc", "cc-name"]);
  });

  it("shows labels in the browser's language", async () => {
    assert.equal(await shop.textContent('label[for="ccfill-number"]'), "カード番号");
    assert.equal(await shop.textContent(overlay(".cf-submit")), "入力");
  });

  it("marks missing fields instead of explaining, and sends nothing", async () => {
    await shop.click(overlay(".cf-submit"));
    assert.deepEqual(await invalid(), ["ccfill-number", "ccfill-month", "ccfill-year"]);
    assert.equal(await shop.textContent(overlay(".cf-msg")), "");
    assert.equal(api.requests.length, 0);
  });

  it("groups the card number in fours as it is typed", async () => {
    await shop.fill("#ccfill-number", "4111111111111111");
    assert.equal(await shop.inputValue("#ccfill-number"), "4111 1111 1111 1111");
  });

  it("shows API errors as one localized line, leaves the shop alone, and never sends the card", async () => {
    await shop.selectOption("#ccfill-month", "3");
    await shop.fill("#ccfill-year", "26");
    await shop.fill("#ccfill-cvc", "123");
    await shop.check("#ccfill-remember");
    await submitAndWait();
    assert.equal(await shop.textContent(overlay(".cf-msg")), "APIキーが無効です");
    assert.equal(await shop.inputValue('input[name="cn1"]'), "");

    // What went to Claude: field descriptions and the hostname, never the card.
    assert.equal(api.requests.length, 1);
    const sent = JSON.stringify(api.requests[0]);
    for (const secret of ["4111", "1111", '"123"']) assert.ok(!sent.includes(secret), `request contains ${secret}`);
    assert.equal(sentPage(api.requests[0]).page_host, "shop.example.com");
  });

  it("fills the shop's split form and closes when every field went in", async () => {
    api.replyWith(answerFor(SPLIT_PLAN));
    await submitAndWait();
    assert.equal(await shop.locator("#ccfill-overlay").count(), 0);
    const values = await shop.$$eval("table input, table select", (els) => els.map((e) => e.value));
    assert.deepEqual(values, ["4111", "1111", "1111", "1111", "03", "2026", "123", "1回"]);
  });

  it("remembers the card for the session, showing only its last four digits", async () => {
    await ext.showOverlay(SHOP);
    await shop.waitForFunction(() => document.querySelector("#ccfill-number")?.placeholder !== "");
    assert.equal(await shop.getAttribute("#ccfill-number", "placeholder"), "•••• 1111");
    assert.equal(await shop.inputValue("#ccfill-number"), "", "the number itself never enters the page");
    assert.equal(await shop.inputValue("#ccfill-cvc"), "", "the CVC is never remembered");
    assert.ok(await shop.isChecked("#ccfill-remember"));
  });

  it("marks the bad half of a new expiry for the remembered card, and sends nothing", async () => {
    for (const [month, year, bad] of [
      ["3", "", "ccfill-year"],
      ["", "2027", "ccfill-month"],
      ["3", "202", "ccfill-year"],
    ]) {
      await shop.selectOption("#ccfill-month", month);
      await shop.fill("#ccfill-year", year);
      await submitAndWait();
      assert.deepEqual(await invalid(), [bad], `month "${month}", year "${year}"`);
    }
    assert.equal(api.requests.length, 0);
  });

  it("clears old marks when the expiry is left to the remembered card again", async () => {
    await shop.selectOption("#ccfill-month", "3");
    await shop.fill("#ccfill-year", "");
    await submitAndWait();
    await shop.selectOption("#ccfill-month", "");
    await submitAndWait();
    assert.equal(api.requests.length, 1);
    assert.deepEqual(await invalid(), []);
  });

  it("fills from the remembered card when the number is left empty", async () => {
    await shop.evaluate(() => document.querySelectorAll("table input").forEach((e) => { e.value = ""; }));
    api.replyWith(answerFor(SPLIT_PLAN.filter((a) => a.name !== "sc")));
    await submitAndWait();
    assert.equal(await shop.locator("#ccfill-overlay").count(), 0);
    assert.equal(await shop.inputValue('input[name="cn4"]'), "1111");
  });

  it("lists the fields it couldn't fill", async () => {
    await ext.showOverlay(SHOP);
    await shop.fill("#ccfill-number", "4111111111111111");
    await shop.selectOption("#ccfill-month", "3");
    await shop.fill("#ccfill-year", "2099"); // the fixture's year menu has no 2099
    api.replyWith(answerFor([{ name: "ey", role: "exp_year", part_index: 0 }]));
    await submitAndWait();
    assert.equal(await shop.textContent(overlay(".cf-msg")), "未入力：有効期限の年");
  });

  it("closes with Escape", async () => {
    await shop.focus("#ccfill-number");
    await shop.keyboard.press("Escape");
    assert.equal(await shop.locator("#ccfill-overlay, #ccfill-overlay-style").count(), 0);
  });

  it("uses the remembered card once with Remember unticked, then forgets it", async () => {
    await ext.showOverlay(SHOP);
    await shop.waitForFunction(() => document.querySelector("#ccfill-remember")?.checked);
    await shop.uncheck("#ccfill-remember");
    // The remembered card expires in 2099 (previous test); a typed expiry wins.
    await shop.selectOption("#ccfill-month", "3");
    await shop.fill("#ccfill-year", "2026");
    await shop.evaluate(() => document.querySelectorAll("table input").forEach((e) => { e.value = ""; }));
    api.replyWith(answerFor(SPLIT_PLAN.filter((a) => a.name !== "sc")));
    await submitAndWait();
    assert.equal(await shop.locator("#ccfill-overlay").count(), 0);
    assert.equal(await shop.inputValue('input[name="cn1"]'), "4111");
    assert.deepEqual(await ext.sendFromTab(SHOP, { type: "getRemembered" }), { ok: true, remembered: null });
  });

  it("stops offering the remembered card once a failed fill has forgotten it", async () => {
    await ext.sendFromTab(SHOP, { type: "remember", card: TEST_CARD });
    await ext.showOverlay(SHOP);
    await shop.waitForFunction(() => document.querySelector("#ccfill-remember")?.checked);
    await shop.uncheck("#ccfill-remember");
    await submitAndWait();
    assert.equal(await shop.textContent(overlay(".cf-msg")), "APIキーが無効です");
    assert.deepEqual(await ext.sendFromTab(SHOP, { type: "getRemembered" }), { ok: true, remembered: null });
    assert.equal(await shop.getAttribute("#ccfill-number", "placeholder"), "");

    await submitAndWait();
    assert.deepEqual(await invalid(), ["ccfill-number", "ccfill-month", "ccfill-year"]);
    assert.equal(await shop.textContent(overlay(".cf-msg")), "");
    assert.equal(api.requests.length, 1);
  });

  it("treats a fill the worker never answered as failed: one localized line, and the card is forgotten", async () => {
    await shop.keyboard.press("Escape");
    await ext.sendFromTab(SHOP, { type: "remember", card: TEST_CARD });
    await ext.showOverlay(SHOP);
    await shop.waitForFunction(() => document.querySelector("#ccfill-remember")?.checked);
    await shop.uncheck("#ccfill-remember");
    const asked = new Promise((resolve) => api.replyWith(() => { resolve(); return NO_ANSWER; }));
    const settled = submitAndWait();
    await asked;
    await ext.stopWorker();
    await settled;
    assert.equal(await shop.textContent(overlay(".cf-msg")), "入力できませんでした");
    assert.deepEqual(await ext.sendFromTab(SHOP, { type: "getRemembered" }), { ok: true, remembered: null });
    assert.equal(await shop.getAttribute("#ccfill-number", "placeholder"), "");
  });

  it("forgets the card with Remember unticked even if the page navigates before the fill is done", async () => {
    await shop.reload();
    await ext.sendFromTab(SHOP, { type: "remember", card: TEST_CARD });
    await ext.showOverlay(SHOP);
    await shop.waitForFunction(() => document.querySelector("#ccfill-remember")?.checked);
    await shop.uncheck("#ccfill-remember");
    const asked = new Promise((resolve) => api.replyWith(() => { resolve(); return NO_ANSWER; }));
    await shop.click(overlay(".cf-submit"));
    await asked;
    assert.ok(await shop.isDisabled("#ccfill-remember"), "it can't change under a fill in progress");
    await shop.reload();
    assert.deepEqual(await ext.sendFromTab(SHOP, { type: "getRemembered" }), { ok: true, remembered: null });
    await ext.stopWorker(); // drops the request still open
  });

  it("replaces a look-alike that the page put up under its ids", async () => {
    await shop.evaluate(() => document.querySelector("#ccfill-overlay")?.remove());
    await shop.evaluate(() => document.body.insertAdjacentHTML("beforeend",
      '<div id="ccfill-overlay"><input autocomplete="cc-number" id="fake"></div>'));
    await ext.showOverlay(SHOP);
    assert.equal(await shop.locator("#fake").count(), 0);
    assert.equal(await shop.locator("#ccfill-overlay .cf-submit").count(), 1);
  });
});

describe("overlay left open while the extension reloads", () => {
  let ext;
  before(async () => { ext = await launchExtension({ pages: { "https://shop.example.com": CHECKOUT_HTML } }); });
  after(() => ext.close());

  it("shows one line and lets the button be pressed again", async () => {
    const shop = await ext.open(SHOP);
    await ext.showOverlay(SHOP);
    await shop.bringToFront();
    await shop.fill("#ccfill-number", TEST_CARD.number);
    await shop.selectOption("#ccfill-month", "3");
    await shop.fill("#ccfill-year", "2026");
    const reloaded = ext.control.waitForEvent("close"); // its own pages close with it
    await ext.control.evaluate(() => chrome.runtime.reload()).catch(() => {});
    await reloaded;

    await shop.click("#ccfill-overlay .cf-submit");
    await shop.waitForFunction(() => document.querySelector("#ccfill-overlay .cf-msg").textContent !== "");
    assert.equal(await shop.textContent("#ccfill-overlay .cf-msg"), "Couldn't fill this page");
    assert.ok(await shop.isEnabled("#ccfill-overlay .cf-submit"));
  });
});

describe("background", () => {
  let ext;
  const fill = (url) => ext.sendFromTab(url, { type: "fill", card: TEST_CARD });
  before(async () => {
    ext = await launchExtension({
      pages: {
        "https://shop.example.com": CHECKOUT_HTML.replace("</body>",
          '<iframe src="https://pay.example.net/f"></iframe><iframe src="https://ads.example.org/f"></iframe></body>'),
        "https://pay.example.net": PAYMENT_FORM,
        "https://ads.example.org": PAYMENT_FORM,
        "http://plain.example.com": CHECKOUT_HTML,
      },
    });
    await ext.open(SHOP);
    await ext.open(HTTP_SHOP);
  });
  after(() => ext.close());

  it("asks for an API key before doing anything", async () => {
    await ext.setApiKey("");
    assert.deepEqual(await fill(SHOP), { ok: false, error: "Add your API key in Settings" });
    assert.equal(api.requests.length, 0);
    await ext.setApiKey("sk-ant-test");
  });

  it("refuses to fill an http page", async () => {
    assert.deepEqual(await fill(HTTP_SHOP), { ok: false, error: "Only works on https pages" });
    assert.equal(api.requests.length, 0);
  });

  it("describes frames it may enter and skips the ones it may not", async () => {
    await fill(SHOP);
    const { fields } = sentPage(api.requests[0]);
    assert.deepEqual([...new Set(fields.map((f) => f.frame))].sort(), ["pay.example.net", "shop.example.com"]);
  });

  it("doesn't wait for a frame that never finishes loading", async () => {
    await ext.context.route("https://stalled.example.org/**", () => {}); // never answered
    const shop = ext.context.pages().find((p) => p.url() === SHOP);
    await shop.evaluate(() => document.body.insertAdjacentHTML("beforeend", '<iframe id="stalled" src="https://stalled.example.org/ad"></iframe>'));
    api.replyWith(answerFor(SPLIT_PLAN));
    const reply = await Promise.race([fill(SHOP), new Promise((r) => setTimeout(r, 8000, "still waiting"))]);
    await shop.evaluate(() => document.querySelector("#stalled").remove());
    assert.equal(reply.ok, true, JSON.stringify(reply));
  });

  it("waits for a payment frame that is still loading", async () => {
    const page = "https://pay.example.net/slow";
    await ext.context.route(page, (route) => route.fulfill({ contentType: "text/html",
      body: '<script src="/slow.js"></script><input name="late">' }));
    let answered = false;
    await ext.context.route("https://pay.example.net/slow.js", async (route) => {
      await new Promise((r) => setTimeout(r, 1000));
      answered = true;
      await route.fulfill({ contentType: "text/javascript", body: "" });
    });
    const shop = ext.context.pages().find((p) => p.url() === SHOP);
    const parsing = shop.waitForRequest("https://pay.example.net/slow.js");
    await shop.evaluate((src) => document.body.insertAdjacentHTML("beforeend", `<iframe id="slow" src="${src}"></iframe>`), page);
    await parsing;
    assert.equal(answered, false);
    await fill(SHOP);
    await shop.evaluate(() => document.querySelector("#slow").remove());
    assert.ok(sentPage(api.requests[0]).fields.some((f) => f.name === "late"));
  });

  it("never sends card details the page itself displays, such as a live preview", async () => {
    const shop = ext.context.pages().find((p) => p.url() === SHOP);
    await shop.evaluate(() => document.body.insertAdjacentHTML("beforeend",
      '<div id="preview"><input name="live"><span>4111 1111 1111 1111 TARO YAMADA 03/26 CVC 123</span></div>'));
    await ext.sendFromTab(SHOP, { type: "fill", card: { ...TEST_CARD, name: "Taro Yamada" } });
    await shop.evaluate(() => document.querySelector("#preview").remove());
    const live = sentPage(api.requests[0]).fields.find((f) => f.name === "live");
    assert.match(live.containerText, /CVC/, "the text around the field is still described");
    for (const secret of ["1111", "YAMADA", "03/26", "123"]) assert.ok(!JSON.stringify(live).includes(secret), JSON.stringify(live));
  });

  it("asks Claude with the default model when nothing is chosen", async () => {
    api.replyWith(answerFor(SPLIT_PLAN));
    assert.equal((await fill(SHOP)).ok, true);
    assert.equal(apiOf(api.requests[0]), "anthropic");
    assert.equal(api.requests[0].model, "claude-opus-5-5");
  });

  it("falls back to Claude Opus 5.5 when the saved model isn't offered", async () => {
    await ext.control.evaluate(() => chrome.storage.local.set({ model: "gpt-3.5-turbo" }));
    api.replyWith(answerFor(SPLIT_PLAN));
    await fill(SHOP);
    assert.equal(api.requests[0].model, "claude-opus-5-5");
    await ext.control.evaluate(() => chrome.storage.local.remove("model"));
  });

  describe("with an OpenAI model chosen in Settings", () => {
    const setStorage = (values) => ext.control.evaluate((v) => chrome.storage.local.set(v), values);
    before(() => setStorage({ model: "gpt-6.2-sol", openaiApiKey: "sk-test" }));
    after(() => ext.control.evaluate(() => chrome.storage.local.remove(["model", "openaiApiKey"])));

    it("fills from OpenAI's answer, with the chosen model, without the card and without storing it", async () => {
      api.replyWith(answerFor(SPLIT_PLAN));
      assert.equal((await fill(SHOP)).ok, true);
      const [request] = api.requests;
      assert.equal(apiOf(request), "openai");
      assert.equal(request.model, "gpt-6.2-sol");
      assert.equal(request.store, false);
      assert.equal(request.text.format.type, "json_schema");
      const sent = JSON.stringify(request);
      for (const secret of ["4111", "1111", '"123"']) assert.ok(!sent.includes(secret), `request contains ${secret}`);
    });

    it("uses OpenAI's own key, not the Claude one", async () => {
      await setStorage({ openaiApiKey: "" });
      assert.deepEqual(await fill(SHOP), { ok: false, error: "Add your API key in Settings" });
      assert.equal(api.requests.length, 0);
      await setStorage({ openaiApiKey: "sk-test" });
    });

    it("shows OpenAI's errors the same way", async () => {
      assert.deepEqual(await fill(SHOP), { ok: false, error: "API key is invalid" });
    });
  });

  it("says so when Claude finds no card fields", async () => {
    api.replyWith(() => messageWith([]));
    assert.deepEqual(await fill(SHOP), { ok: false, error: "No card fields found" });
  });

  it("ignores messages from its own extension pages", async () => {
    const reply = await ext.control.evaluate(() =>
      chrome.runtime.sendMessage({ type: "getRemembered" }).then((r) => r ?? "no reply", (e) => e.message));
    assert.ok(!reply?.ok, JSON.stringify(reply));
  });

  it("forgets the remembered card on request", async () => {
    await ext.sendFromTab(SHOP, { type: "remember", card: TEST_CARD });
    assert.deepEqual(await ext.sendFromTab(SHOP, { type: "getRemembered" }), { ok: true, remembered: { last4: "1111" } });
    await ext.sendFromTab(SHOP, { type: "forget" });
    assert.deepEqual(await ext.sendFromTab(SHOP, { type: "getRemembered" }), { ok: true, remembered: null });
  });

  it("never keeps the CVC", async () => {
    await ext.sendFromTab(SHOP, { type: "remember", card: TEST_CARD });
    const stored = await ext.control.evaluate(() => chrome.storage.session.get("card"));
    assert.ok(!("cvc" in stored.card));
  });
});

describe("settings", () => {
  let ext;
  const page = () => ext.control;
  const options = () => page().$$eval("#model option", (els) => els.map((o) => o.value));
  // Extension pages forbid eval, so wait with locators and polling instead of waitForFunction.
  const offered = (id) => page().locator(`#model option[value="${id}"]`).waitFor({ state: "attached" });
  const until = async (check) => {
    for (let i = 0; i < 50 && !(await check()); i++) await new Promise((r) => setTimeout(r, 100));
  };
  const claudeModel = (id, fallback) => ({
    type: "model", id, display_name: id, lifecycle: "active", created_at: "2026-11-01T00:00:00Z",
    allowed_fallback_models: fallback ? ["claude-opus-4-8"] : [],
    capabilities: { structured_outputs: { supported: true }, effort: { supported: true, low: { supported: true } } },
  });
  const LISTS = {
    anthropic: MODEL_LISTS.anthropic([claudeModel("claude-next-6", false), claudeModel("claude-opus-5-5", true)]),
    openai: MODEL_LISTS.openai([{ id: "gpt-7", created: 2 }, { id: "gpt-7-audio", created: 3 }]),
  };
  before(async () => {
    ext = await launchExtension({ pages: { "https://shop.example.com": CHECKOUT_HTML } });
    await ext.open(SHOP);
  });
  after(() => ext.close());

  it("shows the starting list until a key is there, and fetches nothing", async () => {
    await page().reload();
    assert.deepEqual(await options(), [
      "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5",
      "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna",
    ]);
    assert.equal(api.listings.length, 0);
  });

  it("fetches each provider's current models with its own key, and keeps them", async () => {
    api.listWith((which) => LISTS[which]);
    await page().evaluate(() => chrome.storage.local.set({ apiKey: "sk-ant-test", openaiApiKey: "sk-o" }));
    await page().reload();
    await offered("gpt-7");
    await offered("claude-next-6");
    assert.deepEqual(await options(), ["claude-next-6", "claude-opus-5-5", "gpt-7"]);
    assert.deepEqual(api.listings.map((l) => `${l.api}:${l.key}`).sort(), ["anthropic:sk-ant-test", "openai:sk-o"]);
    const { modelLists } = await page().evaluate(() => chrome.storage.local.get("modelLists"));
    assert.deepEqual(modelLists.openai, [{ id: "gpt-7", name: "GPT-7" }]);
  });

  it("asks a newly listed model only for what it supports", async () => {
    await page().selectOption("#model", "claude-next-6");
    await page().click("button[type=submit]");
    await until(async () => (await page().evaluate(() => chrome.storage.local.get("model"))).model === "claude-next-6");
    api.replyWith(answerFor(SPLIT_PLAN));
    assert.equal((await ext.sendFromTab(SHOP, { type: "fill", card: TEST_CARD })).ok, true);
    const [request] = api.requests;
    assert.equal(request.model, "claude-next-6");
    assert.ok(!("fallbacks" in request));
    assert.equal(request.output_config.effort, "low");
  });

  it("keeps the list it has when the key doesn't work", async () => {
    await page().reload();
    await offered("gpt-7");
    await until(() => api.listings.length === 2);
    assert.equal(api.listings.length, 2);
    assert.deepEqual(await options(), ["claude-next-6", "claude-opus-5-5", "gpt-7"]);
  });

  it("keeps both lists when they arrive at the same time", async () => {
    api.listWith((which) => LISTS[which]);
    await page().evaluate(() => chrome.storage.local.remove("modelLists"));
    // Hold the first read until a second one starts, or for a second if none does, so
    // that reads and writes that can overlap always do.
    await ext.worker.evaluate(() => {
      const { local } = chrome.storage;
      const get = local.get;
      let reads = 0;
      let secondRead;
      const overlap = new Promise((resolve) => { secondRead = resolve; });
      local.get = async (...args) => {
        const stored = await get.apply(local, args);
        if (++reads === 2) secondRead();
        await Promise.race([overlap, new Promise((r) => setTimeout(r, 1000))]);
        return stored;
      };
      globalThis.restoreGet = () => { local.get = get; };
    });
    try {
      const replies = await page().evaluate(() => Promise.all([
        chrome.runtime.sendMessage({ type: "listModels", provider: "anthropic", apiKey: "sk-ant-test" }),
        chrome.runtime.sendMessage({ type: "listModels", provider: "openai", apiKey: "sk-o" }),
      ]));
      assert.deepEqual(replies.map((r) => r.ok), [true, true]);
    } finally {
      await ext.worker.evaluate(() => globalThis.restoreGet());
    }
    const { modelLists } = await page().evaluate(() => chrome.storage.local.get("modelLists"));
    assert.deepEqual(Object.keys(modelLists).sort(), ["anthropic", "openai"]);
  });

  it("answers model-list requests from Settings only", async () => {
    api.listWith((which) => LISTS[which]);
    const reply = await ext.sendFromTab(SHOP, { type: "listModels", provider: "openai", apiKey: "sk-o" });
    assert.ok(!reply?.ok, JSON.stringify(reply));
    assert.equal(api.listings.length, 0);
  });
});
