/**
 * Boot watchdog — the first of the app's three crash-defence layers.
 *
 * Runs as a classic script from index.html BEFORE the module bundle, so it
 * still executes when the bundle fails to load or throws before React mounts.
 * If the app hasn't marked itself mounted within BOOT_TIMEOUT_MS, it replaces
 * the splash with a failure panel that names the reason (read from the same
 * `thock:last-crash` record src/lib/crash.ts writes) and offers a reload.
 *
 * Kept as a standalone file (not inline) because the packaged CSP is
 * `script-src 'self'` with no 'unsafe-inline'.
 */
(function () {
  var BOOT_TIMEOUT_MS = 8000;
  var LAST_CRASH_KEY = "thock:last-crash";

  // This classic script must work even if the React/i18next bundle fails.
  // Use the same startup cache as src/lib/i18n.ts without loading that bundle.
  // Same rule as @thock/i18n: a saved "it" / "en" wins; anything else follows
  // the system locale (Italian for it-*, English otherwise).
  var language = null;
  try {
    var stored = localStorage.getItem("thock.language");
    if (stored === "it" || stored === "en") language = stored;
  } catch (error) {
    // Storage can be unavailable in restricted webviews; fall back to the system locale.
  }
  if (!language) {
    var locales = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language];
    var first = String(locales[0] || "").toLowerCase();
    language = first === "it" || first.indexOf("it-") === 0 || first.indexOf("it_") === 0 ? "it" : "en";
  }
  var bootMessages = {
    it: ["Avvio di Kitsubi…", "Impossibile avviare Kitsubi", "Ricarica l'app per riprovare.", "Ricarica"],
    en: ["Starting Kitsubi…", "Failed to start Kitsubi", "Reload the app to try again.", "Reload"],
  };
  var messages = bootMessages[language];
  document.documentElement.lang = language;
  var splashLabel = document.querySelector("#boot-splash span");
  if (splashLabel) splashLabel.textContent = messages[0];

  function lastCrashReason() {
    try {
      var raw = localStorage.getItem(LAST_CRASH_KEY);
      if (!raw) return "";
      var report = JSON.parse(raw);
      if (!report || !report.message) return "";
      return (report.source ? "[" + report.source + "] " : "") + report.message;
    } catch (error) {
      return "";
    }
  }

  function showBootFailure(reason) {
    var root = document.getElementById("root");
    if (!root || document.documentElement.dataset.appMounted === "1") return;

    var panel = document.createElement("div");
    panel.className = "boot-failure";

    var title = document.createElement("h1");
    title.textContent = messages[1];
    panel.appendChild(title);

    if (reason) {
      var reasonEl = document.createElement("p");
      reasonEl.className = "boot-failure-reason";
      reasonEl.textContent = reason;
      panel.appendChild(reasonEl);
    }

    var hint = document.createElement("p");
    hint.className = "boot-failure-hint";
    hint.textContent = messages[2];
    panel.appendChild(hint);

    var button = document.createElement("button");
    button.type = "button";
    button.textContent = messages[3];
    button.addEventListener("click", function () {
      location.reload();
    });
    panel.appendChild(button);

    var splash = document.getElementById("boot-splash");
    if (splash) splash.remove();
    introGone = true;
    root.textContent = "";
    root.appendChild(panel);
  }

  window.__thockShowBootFailure = showBootFailure;

  // Startup intro. The native window stays hidden until the page has loaded
  // (window_state::RevealGate in lib.rs), by which time the app is usually
  // mounted: a splash that only played while loading was never seen. So the
  // comets fly in (.boot-play, public/boot.css) on the first frame the
  // window is really shown, and the splash fades over the mounted
  // app once the mark is whole and has been held a moment, however fast the
  // app loaded. A click or a key skips it; under reduced motion the finished
  // mark stands still for STILL_MS. markAppMounted (crash.ts) calls
  // window.__thockBootMounted.
  var INTRO_MS = 1900;
  var STILL_MS = 1000;
  var FADE_MS = 240;
  var NEVER_SHOWN_MS = 2500;
  var splashEl = document.getElementById("boot-splash");
  var reducedMotion = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  var playedAt = null;
  var appUp = false;
  var introGone = !splashEl;

  function fadeIntro() {
    if (introGone) return;
    introGone = true;
    splashEl.classList.add("boot-splash-out");
    window.setTimeout(function () {
      splashEl.remove();
    }, FADE_MS + 40);
  }

  function finishIntro() {
    if (playedAt === null) return;
    var left = (reducedMotion ? STILL_MS : INTRO_MS) - (performance.now() - playedAt);
    window.setTimeout(fadeIntro, left > 0 ? left : 0);
  }

  function playIntro() {
    if (introGone || playedAt !== null) return;
    // WebKitGTK reports the page hidden until the native window is mapped.
    if (document.visibilityState !== "visible") return;
    // Two frames: the first one the compositor really shows, then start.
    window.requestAnimationFrame(function () {
      window.requestAnimationFrame(function () {
        if (introGone || playedAt !== null) return;
        playedAt = performance.now();
        splashEl.classList.add("boot-play");
        if (appUp) finishIntro();
      });
    });
  }

  if (!introGone) {
    playIntro();
    document.addEventListener("visibilitychange", playIntro);
    window.addEventListener("focus", playIntro);
    var skip = function () {
      if (appUp) fadeIntro();
    };
    window.addEventListener("pointerdown", skip, true);
    window.addEventListener("keydown", skip, true);
  }

  window.__thockBootMounted = function () {
    appUp = true;
    if (introGone) return;
    if (playedAt !== null) return finishIntro();
    // Never shown yet (still hidden): do not hold the app back for long.
    window.setTimeout(fadeIntro, NEVER_SHOWN_MS);
  };

  // Catch errors thrown before the module bundle (or the React boundary) is
  // up; defer one tick so a crash handler that reports synchronously wins.
  window.addEventListener("error", function (event) {
    if (!event.error && !event.message) return;
    window.setTimeout(function () {
      if (document.documentElement.dataset.appMounted !== "1") {
        showBootFailure(event.message || lastCrashReason());
      }
    }, 0);
  });

  window.setTimeout(function () {
    if (document.documentElement.dataset.appMounted === "1") return;
    showBootFailure(lastCrashReason());
  }, BOOT_TIMEOUT_MS);
})();
