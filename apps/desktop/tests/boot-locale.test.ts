import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { JSDOM } from "jsdom";

const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
const watchdog = fs.readFileSync(new URL("../public/boot-watchdog.js", import.meta.url), "utf8");

for (const [locale, lang, splash, failure, reload] of [
  ["it", "it", "Avvio di Kitsubi…", "Impossibile avviare Kitsubi", "Ricarica"],
  ["en", "en", "Starting Kitsubi…", "Failed to start Kitsubi", "Reload"],
  ["zh", "en", "Starting Kitsubi…", "Failed to start Kitsubi", "Reload"],
  ["unknown", "en", "Starting Kitsubi…", "Failed to start Kitsubi", "Reload"],
]) {
  test(`boot and recovery use saved ${locale} before the module loads`, () => {
    const dom = new JSDOM(html, { url: "https://thock.test", runScripts: "outside-only" });
    try {
      dom.window.localStorage.setItem("thock.language", locale);
      dom.window.eval(watchdog);
      assert.equal(dom.window.document.documentElement.lang, lang);
      assert.equal(dom.window.document.querySelector("#boot-splash span")?.textContent, splash);
      dom.window.__thockShowBootFailure("diagnostic reason");
      assert.equal(dom.window.document.querySelector("h1")?.textContent, failure);
      assert.equal(dom.window.document.querySelector("button")?.textContent, reload);
      assert.equal(dom.window.document.querySelector(".boot-failure-reason")?.textContent, "diagnostic reason");
    } finally {
      dom.window.close();
    }
  });
}

test("blocked startup storage still renders a safe default", () => {
  const dom = new JSDOM(html, { runScripts: "outside-only" });
  try {
    assert.doesNotThrow(() => dom.window.eval(watchdog));
    assert.equal(dom.window.document.documentElement.lang, "en");
    assert.equal(dom.window.document.querySelector("#boot-splash span")?.textContent, "Starting Kitsubi…");
  } finally {
    dom.window.close();
  }
});
