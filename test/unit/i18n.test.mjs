// Every message key the code uses exists in every locale, and the locales match.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const src = (path) => readFileSync(new URL(`../../src/${path}`, import.meta.url), "utf8");
const locales = Object.fromEntries(readdirSync(new URL("../../src/_locales", import.meta.url))
  .map((lang) => [lang, Object.keys(JSON.parse(src(`_locales/${lang}/messages.json`)))]));

const used = new Set();
for (const file of ["overlay.js", "background.js", "options.js", "planner.js"]) {
  for (const [, key] of src(file).matchAll(/\bt\("(\w+)"/g)) used.add(key);
  for (const [, key] of src(file).matchAll(/new FillError\("(\w+)"/g)) used.add(key);
  for (const [, key] of src(file).matchAll(/"(err\w+|role\w+)"/g)) used.add(key);
}
for (const [, key] of src("options.html").matchAll(/data-i18n="(\w+)"/g)) used.add(key);
for (const [, key] of src("manifest.json").matchAll(/__MSG_(\w+)__/g)) used.add(key);

describe("locales", () => {
  it("has the same keys in every language", () => {
    const [first, ...rest] = Object.values(locales);
    for (const keys of rest) assert.deepEqual([...keys].sort(), [...first].sort());
  });

  for (const [lang, keys] of Object.entries(locales)) {
    it(`${lang} has every key the code uses`, () => {
      const missing = [...used].filter((k) => !keys.includes(k));
      assert.deepEqual(missing, []);
    });
  }
});
