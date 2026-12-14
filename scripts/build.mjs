// Builds dist/chrome and dist/firefox from src/, each with its own manifest, and zips them.
//   node scripts/build.mjs           build both
//   node scripts/build.mjs firefox   build one
import { cpSync, rmSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const pkg = JSON.parse(readFileSync(root + "package.json", "utf8"));

const base = {
  manifest_version: 3,
  name: "Web Feedback",
  version: pkg.version,
  description: "Comment on, highlight and edit any web page, then send the feedback to its developer.",
  icons: { 16: "icons/icon-16.png", 32: "icons/icon-32.png", 48: "icons/icon-48.png", 128: "icons/icon-128.png" },
  action: {
    default_title: "Web Feedback",
    default_popup: "popup/popup.html",
    default_icon: { 16: "icons/icon-16.png", 32: "icons/icon-32.png" },
  },
  options_ui: { page: "options/options.html", open_in_tab: true },
  permissions: ["activeTab", "scripting", "storage", "unlimitedStorage", "downloads"],
  optional_host_permissions: ["https://*/*", "http://*/*"],
  commands: {
    "toggle-annotator": {
      suggested_key: { default: "Alt+Shift+F" },
      description: "Turn annotation on or off for the current page",
    },
  },
};

const targets = {
  chrome: { ...base, minimum_chrome_version: "116", background: { service_worker: "background.js" } },
  firefox: {
    ...base,
    background: { scripts: ["background.js"] },
    browser_specific_settings: {
      gecko: {
        // Permanent once signed by Mozilla: never change it.
        id: "web-feedback@xorgol.github.io",
        // 140 is the first Firefox with the built-in data-consent prompt this declaration feeds.
        strict_min_version: "140.0",
        // Nothing goes to the extension's authors. The optional webhook sends reports only to an
        // address the user enters, and only when the user clicks Send.
        data_collection_permissions: { required: ["none"] },
      },
    },
  },
};

const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(targets);
for (const name of wanted) {
  const manifest = targets[name];
  if (!manifest) throw new Error(`Unknown target ${name}`);
  const dir = `${root}dist/${name}`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync(`${root}src`, dir, { recursive: true });
  writeFileSync(`${dir}/manifest.json`, JSON.stringify(manifest, null, 2) + "\n");
  const zip = `${root}dist/web-feedback-${name}-${pkg.version}.zip`;
  rmSync(zip, { force: true });
  try {
    execFileSync("zip", ["-qr", "-X", zip, "."], { cwd: dir });
    console.log(`built dist/${name}  →  ${zip.replace(root, "")}`);
  } catch {
    console.log(`built dist/${name}  (zip not available, skipped archive)`);
  }
}
