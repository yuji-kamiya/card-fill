// Renders src/icons/icon.svg to the PNG sizes the manifest and stores need.
// 128px follows the store guideline: 96px artwork centred with 16px transparent padding.
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
const dir = new URL("../src/icons/", import.meta.url).pathname;
const svg = Buffer.from(readFileSync(`${dir}icon.svg`, "utf8")).toString("base64");
const b = await chromium.launch(); const p = await b.newPage();
for (const [size, art] of [[16, 16], [32, 32], [48, 48], [128, 96]]) {
  await p.setViewportSize({ width: size, height: size });
  const pad = (size - art) / 2;
  await p.setContent(`<style>html,body{margin:0;background:transparent}</style>` +
    `<img src="data:image/svg+xml;base64,${svg}" width="${art}" height="${art}" style="display:block;margin:${pad}px">`);
  await p.screenshot({ path: `${dir}icon${size}.png`, omitBackground: true });
}
await b.close();
