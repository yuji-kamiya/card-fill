// collectFields / fillFields run inside the page; test them on a real DOM.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { collectFields, fillFields } from "../../src/page-functions.js";
import { buildFillItems } from "../../src/planner.js";
import { openPage, closeBrowser, callInPage } from "./helpers.mjs";

const TOKEN = "run1";
const CARD = { number: "4111111111111111", expMonth: 3, expYear: 2026, cvc: "123", name: "TARO YAMADA" };

/** Collects, applies `plan` ({ name, role, part_index }) the way background does, fills. */
async function fillWithPlan(page, plan, card = CARD) {
  const { fields: described } = await callInPage(page, collectFields, TOKEN);
  const fields = described.map((f) => ({ ...f, field_id: f.localId, frameId: 0 }));
  const assignments = plan.map(({ name, ...a }) => ({ field_id: fields.find((f) => f.name === name).field_id, ...a }));
  const items = buildFillItems(assignments, card, new Map(fields.map((f) => [f.field_id, f])));
  return callInPage(page, fillFields, TOKEN, items.map(({ frameId, ...item }) => item));
}
const valuesOf = (page) => page.evaluate(() =>
  Object.fromEntries([...document.querySelectorAll("input, select")].map((e) => [e.name, e.value])));
const SPLIT_PLAN = [
  ...["cn1", "cn2", "cn3", "cn4"].map((name, i) => ({ name, role: "cc_number_part", part_index: i + 1 })),
  { name: "em", role: "exp_month", part_index: 0 },
  { name: "ey", role: "exp_year", part_index: 0 },
  { name: "sc", role: "cvc", part_index: 0 },
];

// An app layout where the document itself never scrolls.
const SHELL = "<style>html,body{height:100vh;margin:0;overflow:hidden}</style>";

after(closeBrowser);

it("collectFields and fillFields use the same visibility check", () => {
  const checkOf = (fn) => ["isCutAway", "isVisible"].map((name) => {
    const source = fn.toString();
    const start = source.indexOf(`const ${name} =`);
    return source.slice(start, source.indexOf("\n  };", start));
  });
  assert.deepEqual(checkOf(collectFields), checkOf(fillFields));
});

describe("collectFields", () => {
  let page, close;
  const collect = () => callInPage(page, collectFields, TOKEN);
  const byName = async (name) => (await collect()).fields.find((f) => f.name === name);
  before(async () => ({ page, close } = await openPage("https://shop.example.com/checkout")));
  after(() => close());

  it("describes a field by its table-row heading and the text around it", async () => {
    const cn2 = await byName("cn2");
    assert.equal(cn2.rowLabel, "カード番号");
    assert.equal(cn2.maxLength, 4);
    assert.equal(cn2.textBefore, "-");
    assert.equal(cn2.textAfter, "-");
  });

  it("lists select options as value|text", async () => {
    const ey = await byName("ey");
    assert.equal(ey.textBefore, "/20");
    assert.deepEqual(ey.options, ["2025|25", "2026|26", "2029|29"]);
  });

  it("reads <label>, aria-labelledby and definition-list headings", async () => {
    await page.evaluate(() => document.body.insertAdjacentHTML("beforeend", `
      <label for="lab">Name on card</label><input id="lab" name="lab">
      <span id="hint">Security code</span><input name="aria" aria-labelledby="hint">
      <dl><dt>有効期限</dt><dd><input name="dd"></dd></dl>`));
    assert.deepEqual((await byName("lab")).labels, ["Name on card"]);
    assert.deepEqual((await byName("aria")).labels, ["Security code"]);
    assert.equal((await byName("dd")).rowLabel, "有効期限");
  });

  it("leaves out empty properties to keep the prompt small", async () => {
    const sc = await byName("sc");
    assert.ok(!("placeholder" in sc) && !("labels" in sc) && !("ariaLabel" in sc));
  });

  it("reports the frame's host and whether it is https", async () => {
    const { host, secure } = await collect();
    assert.equal(host, "shop.example.com");
    assert.equal(secure, true);
  });

  for (const [what, markup] of [
    ["pushed off-screen", '<input name="hidden1" style="position:absolute;left:-9999px;width:200px">'],
    ["inside a see-through parent", '<div style="opacity:0"><input name="hidden2"></div>'],
    ["inside an invisible parent", '<div style="visibility:hidden"><input name="hidden3"></div>'],
    ["shrunk to a dot", '<input name="hidden4" style="width:1px;height:1px;padding:0;border:0">'],
    ["in a box of no height", '<div style="height:0;overflow:hidden"><input name="hidden-h"></div>'],
    ["in a box of no width", '<div style="width:0;overflow:hidden"><input name="hidden-w"></div>'],
    ["in a scroll box of no height", '<div style="height:0;overflow:auto"><input name="hidden-s"></div>'],
    ["in an overflow:clip box of no height", '<div style="height:0;overflow-y:clip"><input name="hidden-c"></div>'],
    ["deep inside a collapsed box", '<div style="height:0;overflow:hidden"><div><p><span><input name="hidden-d"></span></p></div></div>'],
    ["in a collapsed grid row", '<div style="display:grid;grid-template-rows:0fr"><div style="overflow:hidden;min-height:0"><input name="hidden-g"></div></div>'],
    ["absolute in a positioned collapsed box", '<div style="height:0;overflow:hidden;position:relative"><input name="hidden-a" style="position:absolute;top:0"></div>'],
    ["fixed in a transformed collapsed box", '<div style="height:0;overflow:hidden;transform:translateX(0)"><input name="hidden-f" style="position:fixed;top:0"></div>'],
    ["pushed left of a scroll box", '<div style="position:relative;height:60px;overflow:auto"><input name="hidden-l" style="position:absolute;left:-9999px;width:200px"></div>'],
    ["just left of a scroll box in the middle of the page", '<div style="position:relative;margin-left:500px;height:60px;overflow:auto"><input name="hidden-n" style="position:absolute;left:-300px;width:200px"></div>'],
    ["above a scroll box", '<div style="position:relative;margin-top:300px;height:60px;overflow:auto"><input name="hidden-u" style="position:absolute;top:-100px"></div>'],
    ["right of a right-to-left scroll box", '<div dir="rtl" style="position:relative;width:300px;height:60px;overflow:auto"><input name="hidden-r" style="position:absolute;left:400px;width:200px"></div>'],
    ["in a scroll box pushed off-screen", '<div style="position:absolute;left:-9999px;width:300px;height:60px;overflow:auto"><input name="hidden-b"></div>'],
    ["fixed off-screen, escaping a scroll box", '<div style="position:relative;height:60px;overflow:auto"><div style="height:9000px"></div><input name="hidden-x" style="position:fixed;top:5000px"></div>'],
    ["absolute off-screen, escaping a scroll box", '<div style="position:relative;height:100px;overflow:hidden"><div style="height:60px;overflow:auto"><div style="height:9000px"></div><input name="hidden-e" style="position:absolute;top:5000px"></div></div>'],
    ["disabled", '<input name="hidden5" disabled>'],
    ["read-only", '<input name="hidden6" readonly>'],
  ]) {
    it(`skips a field that is ${what}`, async () => {
      await page.evaluate((m) => document.body.insertAdjacentHTML("beforeend", m), markup);
      const names = (await collect()).fields.map((f) => f.name);
      assert.ok(!names.some((n) => n.startsWith("hidden")), names.join(","));
    });
  }

  for (const [what, markup] of [
    ["in a half-open accordion", '<div style="height:12px;overflow:hidden"><div style="height:200px"><input name="NAME"></div></div>'],
    ["scrolled out of view in a scroll box", '<div style="height:60px;overflow:auto"><div style="height:300px"></div><input name="NAME"></div>'],
    ["a select in a styled wrapper", '<div style="height:30px;width:90px;overflow:hidden;border-radius:4px"><select name="NAME" style="width:120px"><option>1</option></select></div>'],
    ["in an inline wrapper with overflow hidden", '<span style="overflow:hidden"><input name="NAME"></span>'],
    ["in a display:contents wrapper with overflow hidden", '<div style="display:contents;overflow:hidden"><input name="NAME"></div>'],
    ["in a wrapper of no size that doesn't clip", '<div style="width:0;height:0"><input name="NAME"></div>'],
    ["in a wrapper of no height that clips only sideways", '<div style="height:0;overflow-x:clip"><input name="NAME"></div>'],
    ["absolute, escaping a collapsed box", '<div style="position:relative"><div style="height:0;overflow:hidden"><input name="NAME" style="position:absolute;top:0;left:0"></div></div>'],
    ["in a fixed panel, escaping a collapsed box", '<div style="height:0;overflow:hidden;position:relative"><div style="position:fixed;top:0;left:0"><input name="NAME"></div></div>'],
    ["in a table row with overflow hidden", '<table><tr style="height:0;overflow:hidden"><td style="height:0;overflow:hidden"><input name="NAME"></td></tr></table>'],
    ["in floats inside a clearfix", '<div style="overflow:hidden"><div style="float:left"><input name="NAME"></div></div>'],
    ["in a rounded clip-path", '<div style="clip-path:inset(0 round 8px)"><input name="NAME"></div>'],
    ["half faded in", '<div style="opacity:0.5"><input name="NAME"></div>'],
    ["far down in a content-visibility:auto section", '<div style="height:20000px"></div><div style="overflow:hidden"><section style="content-visibility:auto;overflow:hidden"><input name="NAME"></section></div>'],
    ["below the fold of a 100vh app shell", `${SHELL}<main style="height:100%;overflow:auto"><div style="height:3000px"></div><input name="NAME"></main>`],
    ["below the fold of a <body> that scrolls by itself", '<style>html{height:100vh;overflow:hidden}body{height:100%;margin:0;overflow:auto}</style><div style="height:3000px"></div><input name="NAME">'],
    ["below the fold of a scrolling modal", `${SHELL}<dialog style="height:300px;overflow:auto"><button>x</button><div style="height:3000px"></div><input name="NAME"></dialog>`],
    ["far right in a box that scrolls sideways", `${SHELL}<div style="overflow-x:auto"><div style="width:5000px"><input name="NAME" style="margin-left:4000px"></div></div>`],
    ["far left in a right-to-left box that scrolls sideways", `${SHELL}<div dir="rtl" style="overflow-x:auto"><div style="width:5000px"><input name="NAME" style="margin-right:4000px"></div></div>`],
    ["in nested scroll boxes, below the fold of both", `${SHELL}<main style="height:100%;overflow:auto"><div style="height:3000px"></div><div style="height:200px;overflow:auto"><div style="height:3000px"></div><input name="NAME"></div></main>`],
    ["above the fold of a bottom-up scroll box", `${SHELL}<main style="height:100%;overflow:auto;display:flex;flex-direction:column-reverse"><div style="flex:none;height:3000px"></div><div><input name="NAME"></div></main>`],
    ["in a content-visibility:auto section of an app shell", `${SHELL}<main style="height:100%;overflow:auto"><div style="height:9000px"></div><section style="content-visibility:auto"><input name="NAME"></section></main>`],
    ["in an open modal inside a collapsed box", '<div style="height:0;overflow:hidden;transform:translateX(0)"><dialog><input name="NAME"></dialog></div>'],
  ]) {
    it(`keeps a field that is ${what}`, async () => {
      const { page: own, close: closeOwn } = await openPage("https://shop.example.com/checkout", markup.replace("NAME", "shown"));
      try {
        await own.evaluate(() => document.querySelector("dialog")?.showModal());
        const { fields } = await callInPage(own, collectFields, TOKEN);
        assert.deepEqual(fields.map((f) => f.name), ["shown"]);
      } finally {
        await closeOwn();
      }
    });
  }

  it("keeps fields when <body> has no height, as in some payment iframes", async () => {
    const { page: own, close: closeOwn } = await openPage("https://shop.example.com/checkout",
      '<style>body{height:0;margin:0;overflow:hidden}</style><input name="shown">');
    try {
      const { fields } = await callInPage(own, collectFields, TOKEN);
      assert.deepEqual(fields.map((f) => f.name), ["shown"]);
    } finally {
      await closeOwn();
    }
  });

  it("looks at the boxes a slotted field is drawn in", async () => {
    await page.evaluate(() => {
      for (const [name, height] of [["hidden-slot", 0], ["shown-slot", 40]]) {
        const host = document.createElement("div");
        host.innerHTML = `<input name="${name}">`;
        host.attachShadow({ mode: "open" }).innerHTML = `<div style="height:${height}px;overflow:hidden"><slot></slot></div>`;
        document.body.append(host);
      }
    });
    const names = (await collect()).fields.map((f) => f.name);
    assert.ok(names.includes("shown-slot") && !names.includes("hidden-slot"), names.join(","));
  });

  it("skips Card Fill's own form", async () => {
    await page.evaluate(() => document.body.insertAdjacentHTML("beforeend",
      '<div id="ccfill-overlay"><input name="cardnumber" autocomplete="cc-number"></div>'));
    assert.ok(!(await collect()).fields.some((f) => f.name === "cardnumber"));
  });

  it("leaves no trace in the page's DOM", async () => {
    const before = await page.content();
    await collect();
    assert.equal(await page.content(), before);
  });
});

describe("fillFields", () => {
  const withShop = async (body, test) => {
    const { page, close } = await openPage("https://shop.example.com/checkout", body);
    try {
      await test(page);
    } finally {
      await close();
    }
  };

  it("fills split boxes, picks the 2-digit year option, and leaves other fields alone", () => withShop(undefined, async (page) => {
    const results = await fillWithPlan(page, SPLIT_PLAN);
    assert.ok(results.every((r) => r.ok), JSON.stringify(results));
    assert.deepEqual(await valuesOf(page), {
      q: "", cn1: "4111", cn2: "1111", cn3: "1111", cn4: "1111", em: "03", ey: "2026", sc: "123", pay: "1回", trap: "",
    });
  }));

  it("fills a field below the fold of an app shell", () => withShop(
    `${SHELL}<main style="height:100%;overflow:auto"><div style="height:3000px"></div><input name="sc"></main>`, async (page) => {
      const results = await fillWithPlan(page, [{ name: "sc", role: "cvc", part_index: 0 }]);
      assert.ok(results.every((r) => r.ok), JSON.stringify(results));
      assert.deepEqual(await valuesOf(page), { sc: "123" });
    }));

  it("picks month and year options by their text when the values don't say", () => withShop(`
    <select name="m"><option value="a">--</option><option value="b">3月</option></select>
    <select name="y"><option value="x">2026年</option></select>`, async (page) => {
    await fillWithPlan(page, [{ name: "m", role: "exp_month", part_index: 0 }, { name: "y", role: "exp_year", part_index: 0 }]);
    assert.deepEqual(await valuesOf(page), { m: "b", y: "x" });
  }));

  // Month menus as [value, text] pairs; `want` is the value expected for `month`.
  const NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const menu = (option) => NAMES.map((name, i) => option(i + 1, name));
  const two = (n) => String(n).padStart(2, "0");
  const wide = (n) => String(n).replace(/\d/g, (d) => String.fromCharCode(d.charCodeAt(0) + 0xfee0));
  for (const [what, options, month, want] of [
    ["0-based values with numbered text", menu((n) => [n - 1, two(n)]), 3, "2"],
    ["names with 1-based values", menu((n, name) => [n, name]), 3, "3"],
    ["names with 1-based values and a placeholder of value 0", [["0", "Month"], ...menu((n, name) => [n, name])], 3, "3"],
    ["a placeholder that mentions 12", [["", "全12か月"], ...menu((n) => [`m${n}x`, `${n}月`])], 12, "m12x"],
    ["number and name", menu((n, name) => [name, `${two(n)} - ${name}`]), 3, "Mar"],
    ["the number twice", menu((n, name) => [name, `${n}月 (${n})`]), 1, "Jan"],
    ["the number twice, for November", menu((n, name) => [name, `${n}月 (${n})`]), 11, "Nov"],
    ["number and name in parentheses", menu((n, name) => [name, `${n} (${name})`]), 1, "Jan"],
    ["Angular values", menu((n, name) => [`${n}: ${n}`, name]), 1, "1: 1"],
    ["Angular values, for November", menu((n, name) => [`${n}: ${n}`, name]), 11, "11: 11"],
    ["full-width digits", menu((n, name) => [name, `${wide(n)}月`]), 12, "Dec"],
  ]) {
    it(`picks the right month from a menu with ${what}`, () => withShop(`
      <select name="m">${options.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select>`, async (page) => {
      const [result] = await fillWithPlan(page, [{ name: "m", role: "exp_month", part_index: 0 }], { ...CARD, expMonth: month });
      assert.ok(result.ok, JSON.stringify(result));
      assert.equal((await valuesOf(page)).m, want);
    }));
  }

  it("leaves a month menu alone when only 0-based values could tell the month", () => withShop(`
    <select name="m">${menu((n, name) => `<option value="${n - 1}">${name}</option>`).join("")}</select>`, async (page) => {
    const [result] = await fillWithPlan(page, [{ name: "m", role: "exp_month", part_index: 0 }]);
    assert.equal(result.reason, "no matching option");
    assert.equal((await valuesOf(page)).m, "0");
  }));

  for (const [what, options] of [
    ["0-based values without January", menu((n, name) => [n - 1, name]).slice(1)],
    ["0-based values and numbered text without January", menu((n) => [n - 1, two(n)]).slice(1)],
    ["a placeholder of value -1 and no January", [["-1", "Month"], ...menu((n, name) => [n, name]).slice(1)]],
  ]) {
    it(`doesn't pick another month for January from a menu with ${what}`, () => withShop(`
      <select name="m">${options.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select>`, async (page) => {
      const before = (await valuesOf(page)).m;
      const [result] = await fillWithPlan(page, [{ name: "m", role: "exp_month", part_index: 0 }], { ...CARD, expMonth: 1 });
      assert.equal(result.reason, "no matching option");
      assert.equal((await valuesOf(page)).m, before);
    }));
  }

  it("writes YYYY-MM into a month input", () => withShop(`
    <input type="month" name="a"><input type="month" name="b">`, async (page) => {
    const results = await fillWithPlan(page, [
      { name: "a", role: "exp_mmyy", part_index: 0 }, { name: "b", role: "exp_mmyyyy", part_index: 0 }]);
    assert.ok(results.every((r) => r.ok), JSON.stringify(results));
    assert.deepEqual(await valuesOf(page), { a: "2026-03", b: "2026-03" });
  }));

  it("reports a value the input refuses to hold", () => withShop('<input type="number" name="e">', async (page) => {
    const [result] = await fillWithPlan(page, [{ name: "e", role: "exp_mmyy", part_index: 0 }]);
    assert.deepEqual(result, { localId: "0", role: "exp_mmyy", ok: false, reason: "rejected" });
  }));

  it("accepts a value the page reformats", () => withShop('<input name="n">', async (page) => {
    await page.evaluate(() => document.querySelector("[name=n]").addEventListener("input", (e) => {
      e.target.value = e.target.value.replace(/(\d{4})(?=\d)/g, "$1 ");
    }));
    const [result] = await fillWithPlan(page, [{ name: "n", role: "cc_number", part_index: 0 }]);
    assert.ok(result.ok);
    assert.equal((await valuesOf(page)).n, "4111 1111 1111 1111");
  }));

  it("writes a 2- or 4-digit year into text fields as the field asks", () => withShop(`
    <input name="y2" maxlength="2"><input name="yy" placeholder="YY"><input name="y4">`, async (page) => {
    await fillWithPlan(page, ["y2", "yy", "y4"].map((name) => ({ name, role: "exp_year", part_index: 0 })));
    assert.deepEqual(await valuesOf(page), { y2: "26", yy: "26", y4: "2026" });
  }));

  it("drops the slash from MM/YY in a 4-character box", () => withShop('<input name="exp" maxlength="4">', async (page) => {
    await fillWithPlan(page, [{ name: "exp", role: "exp_mmyy", part_index: 0 }]);
    assert.equal((await valuesOf(page)).exp, "0326");
  }));

  it("drops the slash from MM/YYYY in a 6-character box only where the month comes first", () => withShop(`
    <input name="a" maxlength="6" placeholder="MMYYYY"><input name="b" maxlength="6" placeholder="202803">
    <input name="c" maxlength="6">`, async (page) => {
    const results = await fillWithPlan(page, ["a", "b", "c"].map((name) => ({ name, role: "exp_mmyyyy", part_index: 0 })));
    assert.deepEqual(results.map((r) => r.reason), [undefined, "too long", "too long"]);
    assert.deepEqual(await valuesOf(page), { a: "032026", b: "", c: "" });
  }));

  it("reports a value that doesn't fit instead of cutting it short", () => withShop('<input name="n" maxlength="12">', async (page) => {
    const [result] = await fillWithPlan(page, [{ name: "n", role: "cc_number", part_index: 0 }]);
    assert.deepEqual(result, { localId: "0", role: "cc_number", ok: false, reason: "too long" });
    assert.equal((await valuesOf(page)).n, "");
  }));

  it("reports a select with no matching option", () => withShop('<select name="y"><option>2020</option></select>', async (page) => {
    const [result] = await fillWithPlan(page, [{ name: "y", role: "exp_year", part_index: 0 }]);
    assert.equal(result.reason, "no matching option");
  }));

  const NUMBER_ITEM = { localId: "0", role: "cc_number", value: "4111111111111111" };

  it("fills the element it collected, even if the page then adds a look-alike in front", () => withShop('<input name="n">', async (page) => {
    await callInPage(page, collectFields, TOKEN);
    await page.evaluate(() => document.body.insertAdjacentHTML("afterbegin", '<input name="decoy">'));
    const [result] = await callInPage(page, fillFields, TOKEN, [NUMBER_ITEM]);
    assert.ok(result.ok);
    assert.deepEqual(await valuesOf(page), { decoy: "", n: "4111111111111111" });
  }));

  it("fills nothing for a run it didn't collect", () => withShop('<input name="n">', async (page) => {
    await callInPage(page, collectFields, TOKEN);
    const [result] = await callInPage(page, fillFields, "forged", [NUMBER_ITEM]);
    assert.equal(result.reason, "not found");
    assert.equal((await valuesOf(page)).n, "");
  }));

  it("fills nothing into a field the page has since removed or hidden", () => withShop('<input name="a"><input name="b">', async (page) => {
    await callInPage(page, collectFields, TOKEN);
    await page.evaluate(() => {
      document.querySelector("[name=a]").remove();
      document.querySelector("[name=b]").style.opacity = "0";
    });
    const results = await callInPage(page, fillFields, TOKEN, [NUMBER_ITEM, { ...NUMBER_ITEM, localId: "1" }]);
    assert.deepEqual(results.map((r) => r.reason), ["not found", "hidden or disabled"]);
  }));

  it("fills nothing into a form that collapsed after it was collected", () => withShop(
    '<div id="box" style="overflow:hidden"><input name="n"></div>', async (page) => {
      await callInPage(page, collectFields, TOKEN);
      await page.evaluate(() => { document.getElementById("box").style.height = "0"; });
      const [result] = await callInPage(page, fillFields, TOKEN, [NUMBER_ITEM]);
      assert.equal(result.reason, "hidden or disabled");
      assert.equal((await valuesOf(page)).n, "");
    }));

  it("fills a field in a half-open accordion", () => withShop(
    '<div style="height:12px;overflow:hidden"><div style="height:200px"><input name="n"></div></div>', async (page) => {
      const [result] = await fillWithPlan(page, [{ name: "n", role: "cc_number", part_index: 0 }]);
      assert.ok(result.ok, JSON.stringify(result));
    }));

  it("reports an empty value (such as a CVC that wasn't entered) instead of filling it", () => withShop('<input name="sc">', async (page) => {
    const [result] = await fillWithPlan(page, [{ name: "sc", role: "cvc", part_index: 0 }], { ...CARD, cvc: "" });
    assert.deepEqual(result, { localId: "0", role: "cvc", ok: false, reason: "empty" });
  }));

  it("lets frameworks see the change through input and change events", () => withShop('<input name="n">', async (page) => {
    await page.evaluate(() => {
      window.seen = [];
      const n = document.querySelector("[name=n]");
      for (const type of ["input", "change"]) n.addEventListener(type, () => window.seen.push(type));
    });
    await fillWithPlan(page, [{ name: "n", role: "cc_number", part_index: 0 }]);
    assert.deepEqual(await page.evaluate(() => window.seen), ["input", "change"]);
  }));

  it("refuses to put card data into an http page", async () => {
    const { page, close } = await openPage("http://shop.example.com/checkout");
    try {
      const results = await fillWithPlan(page, SPLIT_PLAN);
      assert.ok(results.every((r) => !r.ok && r.reason === "insecure"));
      assert.equal((await valuesOf(page)).cn1, "");
    } finally {
      await close();
    }
  });
});
