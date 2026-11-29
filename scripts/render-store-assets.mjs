// Renders store screenshots (1280x800) and the small promo tile (440x280), in Japanese
// and English, from the real extension (test build) on the fictional demo checkout page.
// Run: npm run build:test && npm run store-assets
import { chromium } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { collectFields, fillFields } from "../src/page-functions.js";
import { buildFillItems } from "../src/planner.js";
import { callInPage } from "../test/browser/helpers.mjs";

const root = new URL("..", import.meta.url);
const p = (rel) => fileURLToPath(new URL(rel, root));
const ext = p("dist-test");
const demo = readFileSync(p("store/demo/checkout.html"), "utf8");
const icon = readFileSync(p("src/icons/icon.svg")).toString("base64");
const outDir = p("store/assets/");
const rawDir = p("store/assets/raw/");
mkdirSync(rawDir, { recursive: true });

const COPY = {
  ja: {
    headlines: ["決済ページの上に、そのまま出る", "分割された番号欄も、まとめて入力", "API キーを入れるだけ"],
    tagline: "保存済みカードを、\nどの決済フォームにも",
  },
  en: {
    headlines: ["Shows up right on the checkout page", "Fills split number boxes in one go", "Just add your API key"],
    tagline: "Your saved card,\nin any checkout form",
  },
};
// Card number fields in the demo, as Claude would map them.
const PLAN = [
  ...["cn1", "cn2", "cn3", "cn4"].map((n, i) => ({ name: n, role: "cc_number_part", part_index: i + 1 })),
  { name: "em", role: "exp_month", part_index: 0 },
  { name: "ey", role: "exp_year", part_index: 0 },
  { name: "sc", role: "cvc", part_index: 0 },
];
const TEST_CARD = { number: "4111111111111111", expMonth: 3, expYear: 2028, cvc: "123" };

async function shoot(lang) {
  const ctx = await chromium.launchPersistentContext("", {
    headless: false, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1,
    args: ["--headless=new", `--lang=${lang}`, `--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  await ctx.route("https://shop.example.com/**", (r) => r.fulfill({ contentType: "text/html; charset=utf-8", body: demo }));
  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent("serviceworker");
  const id = sw.url().split("/")[2];

  // 1. The overlay on the checkout page, filled with a test card.
  const shop = await ctx.newPage(); await shop.goto("https://shop.example.com/checkout");
  const opts = await ctx.newPage(); await opts.goto(`chrome-extension://${id}/options.html`);
  await opts.evaluate(async () => {
    const [t] = await chrome.tabs.query({ url: "https://shop.example.com/*" });
    await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ["overlay.js"] });
  });
  await shop.bringToFront();
  await shop.fill("#ccfill-number", "4111111111111111");
  await shop.selectOption("#ccfill-month", "3");
  await shop.fill("#ccfill-year", "2028");
  await shop.fill("#ccfill-cvc", "123");
  await shop.fill("#ccfill-name", "TARO YAMADA");
  await shop.locator("#ccfill-overlay .cf-title").click();
  await shop.waitForTimeout(300);
  await shop.screenshot({ path: `${rawDir}${lang}-1.png` });

  // 2. The shop's own fields after filling (plan applied locally), with the filled ones marked.
  const after = await ctx.newPage(); await after.goto("https://shop.example.com/checkout");
  const { fields: raw } = await callInPage(after, collectFields, "shot");
  const fields = raw.map((f) => ({ ...f, field_id: f.localId, frameId: 0 }));
  const byName = new Map(fields.map((f) => [f.name, f]));
  const plan = PLAN.map((a) => ({ field_id: byName.get(a.name).field_id, role: a.role, part_index: a.part_index }));
  const items = buildFillItems(plan, TEST_CARD, new Map(fields.map((f) => [f.field_id, f])));
  await callInPage(after, fillFields, "shot", items.map(({ frameId, ...item }) => item));
  await after.addStyleTag({ content: ":is([name^=cn],[name=em],[name=ey],[name=sc]){outline:3px solid #2fa86b;outline-offset:1px;background:#eefaf3}" });
  await after.evaluate(() => document.activeElement?.blur());
  await after.screenshot({ path: `${rawDir}${lang}-2.png` });

  // 3. Settings.
  await opts.evaluate(() => chrome.storage.local.set({ apiKey: "example-api-key-for-screenshot", model: "" }));
  await opts.reload(); await opts.bringToFront();
  await opts.addStyleTag({ content: "html{overflow:hidden}body{zoom:1.45;padding-top:70px}" });
  await opts.evaluate(() => document.activeElement?.blur());
  await opts.screenshot({ path: `${rawDir}${lang}-3.png` });
  await ctx.close();
}

async function compose(lang) {
  const b = await chromium.launch();
  const page = await b.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const font = `"Noto Sans JP", "Hiragino Sans", "Segoe UI", system-ui, sans-serif`;
  const urls = ["shop.example.com/checkout", "shop.example.com/checkout", "Card Fill"];
  for (let i = 0; i < 3; i++) {
    const img = readFileSync(`${rawDir}${lang}-${i + 1}.png`).toString("base64");
    await page.setContent(`<style>
      body{margin:0;width:1280px;height:800px;overflow:hidden;background:linear-gradient(160deg,#e9f4ee,#d4e8dc);font-family:${font}}
      h1{margin:0;position:absolute;top:44px;left:0;right:0;text-align:center;font-size:40px;font-weight:700;color:#14301f;letter-spacing:.01em}
      .win{position:absolute;left:120px;top:128px;width:1040px;border-radius:12px;overflow:hidden;box-shadow:0 24px 60px rgba(20,48,31,.28);background:#fff}
      .bar{height:36px;background:#f1f3f2;display:flex;align-items:center;gap:8px;padding:0 14px;border-bottom:1px solid #dde2df}
      .dot{width:11px;height:11px;border-radius:50%;background:#d0d6d2}
      .url{margin-left:12px;flex:1;height:22px;border-radius:11px;background:#fff;color:#55615a;font:13px/22px ${font};padding:0 12px}
      .win img{display:block;width:1040px;height:650px}
    </style>
    <h1>${COPY[lang].headlines[i]}</h1>
    <div class="win"><div class="bar"><span class="dot"></span><span class="dot"></span><span class="dot"></span><span class="url">${urls[i]}</span></div>
    <img src="data:image/png;base64,${img}"></div>`);
    await page.screenshot({ path: `${outDir}screenshot-${lang}-${i + 1}.png` });
  }
  // Small promo tile.
  await page.setViewportSize({ width: 440, height: 280 });
  await page.setContent(`<style>
    body{margin:0;width:440px;height:280px;overflow:hidden;background:linear-gradient(150deg,#2b8a5c,#1a5a3c);font-family:${font};color:#fff;display:flex;align-items:center;gap:22px;padding:0 36px;box-sizing:border-box}
    img{width:104px;height:104px;filter:drop-shadow(0 6px 14px rgba(0,0,0,.25))}
    h1{margin:0 0 6px;font-size:34px;font-weight:700;letter-spacing:.01em}
    p{margin:0;font-size:15px;line-height:1.5;opacity:.92;white-space:pre-line}
  </style><img src="data:image/svg+xml;base64,${icon}"><div><h1>Card Fill</h1><p>${COPY[lang].tagline}</p></div>`);
  await page.screenshot({ path: `${outDir}promo-small-${lang}.png` });
  await b.close();
}

for (const lang of ["ja", "en"]) {
  await shoot(lang);
  await compose(lang);
}
console.log(`Store assets written to ${outDir}`);
