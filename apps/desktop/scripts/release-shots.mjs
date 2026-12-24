// Takes the pictures of the release notes from tests/browser/release-shots.html,
// the real window with invented data (docs/release-notes.md). Needs Chromium
// and the frontend dev server (`pnpm --filter @thock/desktop exec vite --port 1420`):
//
//   node scripts/release-shots.mjs <out dir> [name=query[@x,y,width,height]] ...
//   node scripts/release-shots.mjs public/release-notes/0.2.0-rc.8 "hero=dark" "limits=limits@520,430,760,370"
//
// SHOT_URL, SHOT_SIZE (1280x800), SHOT_SCALE (1.25) and CHROMIUM override the defaults.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [outDir, ...jobs] = process.argv.slice(2);
if (!outDir || jobs.length === 0) {
  console.error('usage: node scripts/release-shots.mjs <out dir> "name=query[@x,y,width,height]" ...');
  process.exit(2);
}
const base = process.env.SHOT_URL ?? "http://localhost:1420";
const [width, height] = (process.env.SHOT_SIZE ?? "1280x800").split("x").map(Number);
const scale = Number(process.env.SHOT_SCALE ?? 1.25);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const profile = mkdtempSync(join(tmpdir(), "release-shots-"));
const browser = spawn(
  process.env.CHROMIUM ?? "chromium",
  ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "about:blank"],
  { stdio: ["ignore", "ignore", "pipe"] },
);

/** Address of the browser's own debugger, which it prints once it is up. */
function debuggerUrl() {
  return new Promise((resolve, reject) => {
    let text = "";
    const timer = setTimeout(() => reject(new Error("Chromium did not start in 20s")), 20_000);
    browser.on("error", reject);
    browser.on("exit", (code) => reject(new Error(`Chromium ended early (${code})`)));
    browser.stderr.on("data", (chunk) => {
      text += chunk;
      const url = /DevTools listening on (ws:\S+)/.exec(text)?.[1];
      if (!url) return;
      clearTimeout(timer);
      resolve(url);
    });
  });
}

let failed = false;
try {
  const { host } = new URL(await debuggerUrl());
  const page = (await (await fetch(`http://${host}/json`)).json()).find((target) => target.type === "page");
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve) => (socket.onopen = resolve));
  let id = 0;
  const pending = new Map();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    } else if (message.method === "Runtime.exceptionThrown") {
      // A page that threw may be a half-drawn window: never a release picture.
      failed = true;
      console.error("page error:", message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      pending.set(++id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });

  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: false });
  mkdirSync(outDir, { recursive: true });
  let first = true;
  for (const job of jobs) {
    const [, name, query, clip] = /^([\w-]+)=([^@]*)(?:@([\d.,]+))?$/.exec(job) ?? [];
    if (!name) throw new Error(`cannot read "${job}"`);
    await send("Page.navigate", { url: `${base}/tests/browser/release-shots.html?${query}` });
    // The first load waits for Vite to transform the whole app.
    await wait(first ? 9000 : 4000);
    first = false;
    const [x, y, w, h] = clip ? clip.split(",").map(Number) : [0, 0, width, height];
    const { data } = await send("Page.captureScreenshot", { format: "webp", quality: 90, clip: { x, y, width: w, height: h, scale: 1 } });
    const file = join(outDir, `${name}.webp`);
    writeFileSync(file, Buffer.from(data, "base64"));
    console.log(`${file}  ${Math.round(w * scale)}x${Math.round(h * scale)}  ${Math.round(statSync(file).size / 1024)} KB`);
  }
} finally {
  browser.removeAllListeners("exit");
  const ended = new Promise((resolve) => browser.once("exit", resolve));
  if (browser.exitCode === null) {
    browser.kill();
    await ended;
  }
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
if (failed) process.exitCode = 1;
