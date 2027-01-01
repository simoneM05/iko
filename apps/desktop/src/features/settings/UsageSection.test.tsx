import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UsageQuery, UsageRow } from "@thock/ipc/usage";

const { usageSummary, settings, updateAppSettings } = vi.hoisted(() => ({
  usageSummary: vi.fn<(query: UsageQuery) => Promise<UsageRow[]>>(),
  settings: { current: {} as Record<string, unknown> },
  updateAppSettings: vi.fn(async (next: Record<string, unknown>) => {
    settings.current = next;
  }),
}));
vi.mock("@thock/ipc/usage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@thock/ipc/usage")>()),
  usageSummary,
  usageSessionTotal: vi.fn(async () => []),
}));
vi.mock("@thock/ipc", () => ({
  ipc: new Proxy(
    {},
    {
      get: (_, name) =>
        name === "getAppSettings"
          ? async () => ({ ...settings.current })
          : name === "updateAppSettings"
            ? updateAppSettings
            : async () => null,
    },
  ),
}));

import i18n from "@thock/i18n";
import type { SessionMeta } from "@thock/ipc";
import { useChatStore } from "@thock/chat/features/chat/store";
import { applyRateLimitsEvent, useUsageLimitsStore } from "@thock/chat/features/chat/usage-limits";
import { SettingsAnchorFlashProvider } from "@thock/ui/components/application/settings/settings-rows";
import { UsageSection } from "@thock/settings/features/settings/UsageSection";
import { periodRange, previousRange } from "@thock/settings/features/settings/usage/usage-data";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function row(key: string, extra: Partial<UsageRow> = {}): UsageRow {
  return {
    key,
    billing: "spend",
    turns: 2,
    inputTokens: 1000,
    outputTokens: 500,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reportedCostUsd: 1.2,
    estimatedCostUsd: 0,
    unpricedTurns: 0,
    ...extra,
  };
}

/** A row of a `perDay` query. */
const daily = (key: string, engine: string, extra: Partial<UsageRow> = {}) => row(key, { day: todayKey(), engine, ...extra });

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  await i18n.changeLanguage("it");
  usageSummary.mockReset();
  updateAppSettings.mockClear();
  settings.current = { theme: "dark", billingOverrides: { codex: "subscription" } };
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  useChatStore.setState({ sessions: [], engines: [] });
  useUsageLimitsStore.setState({ byEngine: {} });
  localStorage.clear();
  await i18n.changeLanguage("en");
});

async function render(flash: string | null = null) {
  await act(async () => {
    root.render(<SettingsAnchorFlashProvider anchor={flash}><UsageSection /></SettingsAnchorFlashProvider>);
  });
}

const $ = (selector: string) => container.querySelector<HTMLElement>(selector);
const $$ = (selector: string) => [...container.querySelectorAll<HTMLElement>(selector)];
const text = (selector: string) => $(selector)?.textContent?.replace(/\s/g, " ") ?? null;
const radio = (label: string, group = "") =>
  $$(group ? `[role="radiogroup"][aria-label$="${group}"] [role="radio"]` : '[role="radio"]').find((el) => el.textContent === label || el.getAttribute("aria-label")?.startsWith(label))!;
const press = (el: HTMLElement) => act(async () => el.click());
/** Radix menus open on pointerdown and live in a portal. */
async function choose(trigger: string, item: string) {
  await act(async () => {
    $(trigger)!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
  });
  const option = [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((el) => el.textContent?.replace(/\s/g, " ").startsWith(item))!;
  await act(async () => {
    option.click();
    await new Promise((done) => setTimeout(done, 5));
  });
}
const BUDGET = '[data-usage-card] [aria-haspopup="menu"]';
/** What `usageSummary` answers, by the kind of question. */
function answer(rows: { engine?: UsageRow[]; model?: UsageRow[]; session?: UsageRow[]; before?: UsageRow[] }) {
  usageSummary.mockImplementation(async ({ groupBy, perDay }) => (perDay ? (rows[groupBy as "engine"] ?? []) : (rows.before ?? [])));
}

const HOUR = 3_600_000;
/** A five-hour window with `left` hours to go. */
const five = (percent: number | null, left: number, extra = {}) => ({ id: "five_hour", usedPercent: percent, resetsAt: Math.round((Date.now() + left * HOUR) / 1000), ...extra });
const limits = (windows: object[], engine = "claude") => act(async () => void applyRateLimitsEvent({ windows }, engine));

describe("Usage page: how much was used", () => {
  const SPLIT = {
    engine: [
      daily("claude", "claude", { billing: "equivalent" }),
      daily("claude", "claude", { turns: 1, reportedCostUsd: 0.5 }),
      daily("codex", "codex", { turns: 1, reportedCostUsd: 0, estimatedCostUsd: 0.3, unpricedTurns: 1 }),
      daily("ollama", "ollama", { billing: "local", reportedCostUsd: 0, inputTokens: 20_000, outputTokens: 4000 }),
    ],
    model: [daily("claude-opus-4", "claude", { billing: "equivalent" }), daily("gpt-5", "codex", { reportedCostUsd: 0, estimatedCostUsd: 0.3 })],
    session: [daily("claude/abc", "claude", { billing: "equivalent" }), daily("codex/zzz-123", "codex")],
  };

  it("never sums real spend, subscription equivalent and tokens", async () => {
    answer(SPLIT);
    await render();
    const range = periodRange("30d", Date.now());
    const asked = usageSummary.mock.calls.map(([query]) => query);
    expect(asked.filter((query) => query.perDay && query.fromMs === range.fromMs && query.toMs === range.toMs).map((query) => query.groupBy).sort()).toEqual(["engine", "model", "session"]);

    // Tokens: every answer counts, local ones say so.
    expect(text("[data-usage-figure]")).toBe("28,5k");
    expect($$("[data-usage-row]").map((el) => el.dataset.usageRow)).toEqual(["ollama|ollama", "claude|claude", "codex|codex"]);
    expect($$("[data-usage-row]")[0]!.textContent).toContain("su questo computer");

    // Spend: 0.50 reported + 0.30 estimated, so "~"; the subscription is out.
    await press(radio("Spesa vera"));
    expect(text("[data-usage-figure]")).toBe("~0,80 $");
    expect($$("[data-usage-row]").map((el) => el.dataset.usageRow)).toEqual(["claude|claude", "codex|codex"]);
    expect($$("[data-usage-row]")[1]!.textContent).toContain("senza prezzo");
    expect(text("[data-usage-fine]")).toBe("~ è una stima nostra dal listino. 1 risposta non ha un prezzo noto.");

    await press(radio("Abbonamenti"));
    expect(text("[data-usage-figure]")).toBe("1,20 $");
    expect(text("[data-usage-caption]")).toBe("Ultimi 30 giorni, se lo pagassi a consumo");
  });

  it("splits by model and by chat, with the chat's title when it is known", async () => {
    useChatStore.setState({ sessions: [{ engine: "claude", sessionId: "abc", title: "Rifare il footer", customTitle: null } as SessionMeta] });
    answer(SPLIT);
    await render();
    await choose('[aria-label^="Dividi"]', "Per modello");
    expect($$("[data-usage-row]").map((el) => el.querySelector("[title]")!.textContent)).toEqual(["claude-opus-4", "gpt-5"]);
    await choose('[aria-label^="Dividi"]', "Per chat");
    expect($$("[data-usage-row]").map((el) => el.querySelector("[title]")!.textContent)).toEqual(["Rifare il footer", "zzz-123"]);
  });

  it("folds what has no colour of its own, and shows it on request", async () => {
    answer({ model: Array.from({ length: 11 }, (_, i) => daily(`m${i}`, "claude", { inputTokens: 1000 * (20 - i) })) });
    await render();
    await choose('[aria-label^="Dividi"]', "Per modello");
    expect($$("[data-usage-row]")).toHaveLength(8);
    expect($$("[data-usage-row]")[7]!.textContent).toContain("Altri");
    expect($$("[data-usage-part]")).toHaveLength(8);
    await press($$("button").find((el) => el.textContent === "Mostra tutti e 11")!);
    expect($$("[data-usage-row]")).toHaveLength(11);
  });

  it("a day under the pointer takes over the figure, a press keeps it, another lets go", async () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const key = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, "0")}-${String(yesterday.getDate()).padStart(2, "0")}`;
    answer({ engine: [daily("claude", "claude"), daily("codex", "codex", { day: key, inputTokens: 3000 })] });
    await render();
    expect($$("[data-usage-day]")).toHaveLength(30);
    const total = text("[data-usage-figure]");
    const day = $(`[data-usage-day="${key}"]`)!;
    const point = (type: string, el: HTMLElement) => act(async () => void el.dispatchEvent(new MouseEvent(type, { bubbles: true })));
    await point("pointerover", day);
    expect(text("[data-usage-figure]")).toBe("3,5k");
    await point("pointerout", day);
    expect(text("[data-usage-figure]")).toBe(total);
    await press(day);
    expect(text("[data-usage-figure]")).toBe("3,5k");
    expect(text("[data-usage-caption]")).toContain("tocca di nuovo per tornare al totale");
    await press(day);
    expect(text("[data-usage-figure]")).toBe(total);
    // A row keeps only its own part of the bars.
    await point("pointerover", $('[data-usage-row="claude|claude"]')!);
    expect($('[data-usage-part="codex|codex"]')!.className).toContain("opacity-18");
    expect($('[data-usage-part="claude|claude"]')!.className).not.toContain("opacity-18");
  });

  it("asks again when the period changes, compares with the same stretch before, and says when there is nothing", async () => {
    answer({});
    await render();
    expect(text("[data-usage-empty]")).toBe("Ultimi 30 giorni. Niente in questo periodo.");
    answer({ engine: [daily("claude", "claude")], before: [row("claude", { inputTokens: 500 })] });
    usageSummary.mockClear();
    await press(radio("Oggi", "Periodo"));
    expect(usageSummary).toHaveBeenCalledTimes(4);
    const [today, before] = [periodRange("today", Date.now()), previousRange("today", Date.now())];
    expect(usageSummary.mock.calls[0]![0]).toMatchObject(today);
    // Not the whole of yesterday: up to this time.
    const asked = usageSummary.mock.calls[3]![0];
    expect(asked.fromMs).toBe(before.fromMs);
    expect(Math.abs(asked.toMs - before.toMs)).toBeLessThan(5000);
    expect(text("[data-usage-caption]")).toBe("Oggi, token usati. Il 50% in più di ieri a quest'ora");
    expect($$("[data-usage-day]")).toHaveLength(0);
  });

  it("a failed read says so instead of leaving the old figures", async () => {
    answer(SPLIT);
    await render();
    usageSummary.mockRejectedValue("locked");
    await press(radio("7 giorni", "Periodo"));
    expect(text('[role="alert"]')).toBe("Impossibile leggere l'uso: locked");
    expect($("[data-usage-figure]")).toBeNull();
  });
});

describe("Usage page: the month and its budget", () => {
  const spent = { engine: [daily("claude", "claude", { reportedCostUsd: 7 }), daily("codex", "codex", { billing: "equivalent", reportedCostUsd: 90 })] };

  it("without limits it opens on real spend; the budget is saved on top of the other settings", async () => {
    answer(spent);
    await render();
    expect($("[data-usage-card]")!.dataset.usageCard).toBe("month");
    expect(text("[data-usage-lead]")).toBe("Hai speso 7,00 $ da inizio mese. Con un budget, Kitsubi ti avvisa in tempo.");
    await choose(BUDGET, "5 $");
    expect(updateAppSettings).toHaveBeenLastCalledWith(expect.objectContaining({ theme: "dark", monthlyBudgetUsd: 5, billingOverrides: { codex: "subscription" } }));
    expect(text("[data-usage-lead]")).toContain("Hai superato i 5 $ di questo mese.");
    await choose(BUDGET, "nessun budget");
    expect(updateAppSettings).toHaveBeenLastCalledWith(expect.objectContaining({ monthlyBudgetUsd: null }));
  });

  it("takes any other amount; Esc and nonsense change nothing", async () => {
    answer(spent);
    await render();
    const type = async (value: string, key: string) => {
      await choose(BUDGET, "Un'altra cifra");
      const input = $('input[aria-label="Budget del mese in dollari"]') as HTMLInputElement;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        input.focus();
        input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      });
    };
    await type("17,5", "Enter");
    expect(updateAppSettings).toHaveBeenLastCalledWith(expect.objectContaining({ monthlyBudgetUsd: 17.5 }));
    expect(text(BUDGET)).toBe("su 17,50 $");
    await type("90", "Escape");
    await type("-3", "Enter");
    expect(updateAppSettings).toHaveBeenCalledTimes(1);
    expect(text(BUDGET)).toBe("su 17,50 $");
    await type("", "Enter");
    expect(updateAppSettings).toHaveBeenLastCalledWith(expect.objectContaining({ monthlyBudgetUsd: null }));
  });

  it("a failed save puts the old budget back and says it", async () => {
    answer(spent);
    settings.current.monthlyBudgetUsd = 50;
    await render();
    updateAppSettings.mockRejectedValueOnce(new Error("disk full"));
    await choose(BUDGET, "20 $");
    expect(text(BUDGET)).toBe("su 50 $");
    expect(text('[role="alert"]')).toContain("disk full");
  });

  it("the settings search opens the card that holds the budget", async () => {
    answer(spent);
    await limits([five(10, 2)]);
    await render();
    expect($("[data-usage-card]")!.dataset.usageCard).toBe("claude/five_hour");
    await render("usageBudget");
    expect($("[data-usage-card]")!.dataset.usageCard).toBe("month");
    expect($(BUDGET)).not.toBeNull();
  });
});

describe("Usage page: the plan limits", () => {
  beforeEach(() => answer({}));

  it("a tile per limit the engines sent; the first one tells how it ends", async () => {
    // 3 of 5 hours gone, 90% used: 20 minutes left at this pace.
    await limits([five(90, 2), { id: "seven_day", usedPercent: 20, resetsAt: Math.round(Date.now() / 1000) + 3 * 86_400 }]);
    await render();
    expect(text("[data-usage-lead]")).toMatch(/^Le 5 ore di Claude finiscono verso le \d\d:\d\d\. Poi aspetti 2 ore\.$/);
    expect($("[data-forecast-wait]")).not.toBeNull();
    expect($("[data-forecast-ahead]")).not.toBeNull();
    await press(radio("Claude Code, Settimana"));
    expect(text("[data-usage-lead]")).toBe("La settimana di Claude ti basta. A questo ritmo ti avanza il 65%.");
    expect($("[data-forecast-wait]")).toBeNull();
  });

  it("reads any moment under the pointer and goes back to the reset", async () => {
    await limits([five(60, 2)]);
    await render();
    const chart = $("[data-forecast]")!;
    chart.getBoundingClientRect = () => ({ left: 0, width: 100 }) as DOMRect;
    const rest = text("[data-usage-note]");
    const move = (clientX: number) => act(async () => void chart.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX })));
    await move(30);
    expect(text("[data-usage-note]")).toMatch(/^Alle \d\d:\d\d eri al 30%$/);
    await move(90);
    expect(text("[data-usage-note]")).toMatch(/^Alle \d\d:\d\d sarai al 90%$/);
    await act(async () => void chart.dispatchEvent(new MouseEvent("pointerout", { bubbles: true })));
    expect(text("[data-usage-note]")).toBe(rest);
  });

  it("used up, just started, never used, unknown reset: each says only what is known", async () => {
    const lead = async (window: object) => {
      await limits([window]);
      await render();
      return text("[data-usage-lead]");
    };
    expect(await lead(five(100, 2, { status: "rejected" }))).toBe("Le 5 ore di Claude sono finite. Riparti fra 2 ore.");
    expect(await lead(five(3, 4.95))).toBe("Le 5 ore di Claude sono appena ripartite. È presto per dire se basta.");
    expect($("[data-forecast-ahead]")).toBeNull();
    expect(await lead(five(0, 2))).toBe("Le 5 ore di Claude sono ancora tutte lì. Non hai ancora iniziato.");
    expect(await lead({ id: "five_hour", usedPercent: 40, resetsAt: null })).toBe("Le 5 ore di Claude: usato il 40%. ");
    expect($("[data-forecast]")).toBeNull();
    expect(text("[data-usage-note]")).toBe("Non dice quando si azzera");
  });

  it("shows the last reading after a restart, and a window that ended meanwhile as started again", async () => {
    await limits([five(70, 2)]);
    await limits([five(80, -1)], "codex");
    useUsageLimitsStore.setState({ byEngine: {} });
    await render();
    expect($$('[aria-label="Quale limite guardare"] [role="radio"]').map((el) => el.getAttribute("aria-label")!.replace(/\s/g, " "))).toEqual([
      "Claude Code, 5 ore: 70%",
      "Codex CLI, 5 ore: 0%",
      "Spesa, Questo mese: 0,00 $",
    ]);
    await press(radio("Codex CLI, 5 ore"));
    expect(text("[data-usage-lead]")).toBe("Le 5 ore di Codex sono ripartite. Il prossimo messaggio porta il dato nuovo.");
    expect($("[data-forecast]")).toBeNull();
  });

  it("an engine that is switched off keeps its limits to itself", async () => {
    await limits([five(70, 2)]);
    useChatStore.setState({ engines: [{ id: "claude", available: true, enabled: false }] as never });
    await render();
    expect($("[data-usage-card]")!.dataset.usageCard).toBe("month");
    expect(container.textContent).toContain("I limiti compaiono qui dopo il primo messaggio");
  });
});

describe("Usage page: how each AI is paid", () => {
  it("lists Claude and Codex with their saved choice and saves a new one", async () => {
    answer({ engine: [daily("claude", "claude", { billing: "equivalent" })] });
    await render();
    const checked = (name: string) => $(`[aria-label$="${name}"] [role="radio"][aria-checked="true"]`)?.textContent;
    expect(checked("Claude Code")).toBe("Automatico");
    expect(checked("Codex CLI")).toBe("Abbonamento");
    // "Automatic" says what the recorded answers were.
    expect(text('[data-usage-pays="claude"]')).toContain("È compreso nell'abbonamento");
    await press(radio("Chiave API", "Claude Code"));
    expect(checked("Claude Code")).toBe("Chiave API");
    expect(text('[data-usage-pays="claude"]')).toContain("Ogni messaggio si paga");
    expect(updateAppSettings).toHaveBeenLastCalledWith(expect.objectContaining({ billingOverrides: { codex: "subscription", claude: "api" } }));
    await press(radio("Automatico", "Codex CLI"));
    expect(updateAppSettings).toHaveBeenLastCalledWith(expect.objectContaining({ billingOverrides: { claude: "api" } }));
    expect(text('[data-usage-pays="codex"]')).toContain("Kitsubi lo capisce");
  });
});
