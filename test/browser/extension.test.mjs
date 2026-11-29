// The built extension (dist-test/) end to end, with Claude replaced by a local mock API.
import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { launchExtension, CHECKOUT_HTML } from "./helpers.mjs";
import { startMockApi, messageWith, INVALID_KEY } from "./mock-api.mjs";

const SHOP = "https://shop.example.com/checkout";
const HTTP_SHOP = "http://plain.example.com/checkout";
const PAYMENT_FORM = '<form><label>Card number <input name="pan"></label></form>';
const TEST_CARD = { number: "4111111111111111", expMonth: 3, expYear: 2026, cvc: "123" };

/** The mock's answer for the fixture: maps field names to roles via the request's ids. */
const answerFor = (plan) => (request) => {
  const { fields } = JSON.parse(request.messages[0].content);
  return messageWith(plan.map(({ name, ...a }) => ({ field_id: fields.find((f) => f.name === name).field_id, ...a })));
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
beforeEach(() => { api.requests.length = 0; api.replyWith(() => INVALID_KEY); });

describe("overlay", () => {
  let ext, shop;
  const overlay = (selector = "") => `#ccfill-overlay ${selector}`;
  const submitAndWait = async () => {
    await shop.click(overlay(".cf-submit"));
    await shop.waitForFunction(() => !document.querySelector("#ccfill-overlay .cf-submit")?.disabled);
  };
  before(async () => {
    ext = await launchExtension({ lang: "ja", pages: { "https://shop.example.com": CHECKOUT_HTML } });
    shop = await ext.open(SHOP);
    await ext.setApiKey("sk-ant-test");
    await ext.showOverlay(SHOP);
    await shop.bringToFront();
  });
  after(() => ext.close());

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
    const invalid = await shop.$$eval(overlay("[aria-invalid=true]"), (els) => els.map((e) => e.id));
    assert.deepEqual(invalid, ["ccfill-number", "ccfill-month", "ccfill-year"]);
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
    assert.equal(await shop.textContent(overlay(".cf-msg")), "API キーが無効です");
    assert.equal(await shop.inputValue('input[name="cn1"]'), "");

    // What went to Claude: field descriptions and the hostname, never the card.
    assert.equal(api.requests.length, 1);
    const sent = JSON.stringify(api.requests[0]);
    for (const secret of ["4111", "1111", '"123"']) assert.ok(!sent.includes(secret), `request contains ${secret}`);
    assert.equal(JSON.parse(api.requests[0].messages[0].content).page_host, "shop.example.com");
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
    assert.equal(await shop.textContent(overlay(".cf-msg")), "未入力: 有効期限(年)");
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

  it("replaces a look-alike that the page put up under its ids", async () => {
    await shop.evaluate(() => document.querySelector("#ccfill-overlay")?.remove());
    await shop.evaluate(() => document.body.insertAdjacentHTML("beforeend",
      '<div id="ccfill-overlay"><input autocomplete="cc-number" id="fake"></div>'));
    await ext.showOverlay(SHOP);
    assert.equal(await shop.locator("#fake").count(), 0);
    assert.equal(await shop.locator("#ccfill-overlay .cf-submit").count(), 1);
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
    const { fields } = JSON.parse(api.requests[0].messages[0].content);
    assert.deepEqual([...new Set(fields.map((f) => f.frame))].sort(), ["pay.example.net", "shop.example.com"]);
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
