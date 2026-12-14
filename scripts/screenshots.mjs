// Regenerates the README screenshots in docs/ with headless Chrome. No npm dependencies.
//   node scripts/screenshots.mjs            (set CHROME=/path/to/chrome if it isn't found)
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = join(root, "docs");
mkdirSync(out, { recursive: true });

const chrome = [
  process.env.CHROME,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].find((p) => p && existsSync(p));
if (!chrome) throw new Error("Chrome not found: set CHROME=/path/to/chrome");

const profile = mkdtempSync(join(tmpdir(), "wf-shots-"));
function shot(url, file, [w, h]) {
  execFileSync(chrome, [
    "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
    "--allow-file-access-from-files", `--user-data-dir=${profile}`, "--force-device-scale-factor=2",
    `--window-size=${w},${h}`, "--virtual-time-budget=4000", `--screenshot=${file}`, url,
  ], { stdio: "ignore" });
  if (file.startsWith(root)) console.log("wrote", file.replace(root, ""));
}

const demo = pathToFileURL(join(root, "test/demo.html")).href;
const size = [1440, 860];
shot(`${demo}?scene=overview`, join(out, "overview.png"), size);
shot(`${demo}?scene=edit`, join(out, "edit.png"), size);
shot(`${demo}?scene=comment`, join(out, "comment.png"), size);
shot(`${demo}?scene=annotated`, join(out, "annotated.png"), size);
const capture = join(profile, "capture.png");
shot(`${demo}?scene=capture`, capture, [1280, 800]);

// The exported HTML report, built from the same sample data.
const ctx = vm.createContext({});
vm.runInContext(readFileSync(join(root, "src/shared/report.js"), "utf8"), ctx);
vm.runInContext(readFileSync(join(root, "test/demo-data.js"), "utf8"), ctx);
const annotations = ctx.WF_DEMO.annotations.map((a) => ({ ...a }));
annotations[0].screenshot = "data:image/png;base64," + readFileSync(capture).toString("base64");
const html = ctx.WFReport.toHTML(
  [{ url: "https://roastwell.example/", title: "Roastwell – Fresh coffee, delivered", annotations }],
  { reviewer: "Sam (QA)" }
);
const report = join(profile, "report.html");
writeFileSync(report, html);
shot(pathToFileURL(report).href, join(out, "report.png"), [1100, 1500]);

rmSync(profile, { recursive: true, force: true });
