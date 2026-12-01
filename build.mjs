// npm run build            → dist/ (load unpacked from here)
// npm run package          → release/card-fill-<version>.zip (upload to the stores)
// node build.mjs --test    → dist-test/ with host access to the test domains only
import { build } from "esbuild";
import { zipSync } from "fflate";
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { MOCK_API_BASE_URLS, TEST_HOST_PERMISSIONS } from "./test/test-config.mjs";

const test = process.argv.includes("--test");
const pack = process.argv.includes("--package");
if (test && pack) throw new Error("--test builds can't be packaged for the stores");

const out = test ? "dist-test" : "dist";
const { version } = JSON.parse(readFileSync("package.json", "utf8"));

rmSync(out, { recursive: true, force: true });
mkdirSync(out);

await build({
  entryPoints: ["src/background.js"],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "chrome121",
  minify: true,
  // The test build talks to a local mock of both APIs instead of the real ones.
  define: test ? { __TEST_API_BASE_URLS__: JSON.stringify(MOCK_API_BASE_URLS) } : {},
  outfile: `${out}/background.js`,
});

for (const file of ["overlay.js", "options.html", "options.js", "constants.js"]) cpSync(`src/${file}`, `${out}/${file}`);
cpSync("src/_locales", `${out}/_locales`, { recursive: true });
cpSync("src/icons", `${out}/icons`, { recursive: true, filter: (path) => !path.endsWith(".svg") });

// Both SDKs are bundled into background.js; ship their licences with them.
writeFileSync(`${out}/THIRD_PARTY_NOTICES.txt`, [
  "This extension bundles the Anthropic TypeScript SDK (@anthropic-ai/sdk).\n\n" +
    readFileSync("node_modules/@anthropic-ai/sdk/LICENSE", "utf8"),
  "This extension bundles the OpenAI Node.js SDK (openai).\n\n" +
    readFileSync("node_modules/openai/LICENSE", "utf8"),
].join("\n\n" + "-".repeat(72) + "\n\n"));

// The version lives in package.json only.
const manifest = { ...JSON.parse(readFileSync("src/manifest.json", "utf8")), version };
if (test) manifest.host_permissions = TEST_HOST_PERMISSIONS;
writeFileSync(`${out}/manifest.json`, JSON.stringify(manifest, null, 2) + "\n");

if (pack) {
  const files = {};
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else files[relative(out, path).split("\\").join("/")] = readFileSync(path);
    }
  };
  walk(out);
  mkdirSync("release", { recursive: true });
  const zip = `release/card-fill-${version}.zip`;
  writeFileSync(zip, zipSync(files, { level: 9 }));
  console.log(`Packaged ${zip}`);
} else {
  console.log(`Built to ${out}/`);
}
