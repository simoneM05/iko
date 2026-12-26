/**
 * How a server looks and what is said about it. Six services can be connected
 * from here in the browser (each one's address declares OAuth with client
 * registration, checked 2026-12-26); GitHub is only recognised, its address
 * has no such sign-in. Texts: `mcp.services.<id>`.
 */
import { SERVICE_LOGOS } from "./service-logos";
import type { McpConfigEntry } from "./types";

export type ServiceId = keyof typeof SERVICE_LOGOS;
export type GenericIcon = "globe" | "database" | "book" | "folder" | "terminal" | "plug";

export interface ServiceLook {
  /** Colour of the lit tile. */
  color: string;
  /** Colour of the mark on it, dark and light theme. */
  ink: [string, string];
}

interface Service extends ServiceLook {
  name: string;
  /** Address the sign-in is made for; null: cannot be connected from here. */
  url: string | null;
  hosts: string[];
  /** It has tools that change something. */
  writes: boolean;
}

export const SERVICES: Record<ServiceId, Service> = {
  perplexity: { name: "Perplexity", url: "https://api.perplexity.ai/mcp", hosts: ["perplexity.ai"], color: "#22b8cd", ink: ["#4fd3e4", "#0e7c8b"], writes: false },
  linear: { name: "Linear", url: "https://mcp.linear.app/mcp", hosts: ["linear.app"], color: "#5e6ad2", ink: ["#a9b1f5", "#4450b8"], writes: true },
  notion: { name: "Notion", url: "https://mcp.notion.com/mcp", hosts: ["notion.com"], color: "#a8a29a", ink: ["#ffffff", "#111111"], writes: true },
  sentry: { name: "Sentry", url: "https://mcp.sentry.dev/mcp", hosts: ["sentry.dev", "sentry.io"], color: "#8a5a9e", ink: ["#d3a9e3", "#583066"], writes: true },
  supabase: { name: "Supabase", url: "https://mcp.supabase.com/mcp", hosts: ["supabase.com"], color: "#3ecf8e", ink: ["#5fe0a6", "#157a4e"], writes: true },
  stripe: { name: "Stripe", url: "https://mcp.stripe.com", hosts: ["stripe.com"], color: "#635bff", ink: ["#a5a0ff", "#4b43d6"], writes: true },
  github: { name: "GitHub", url: null, hosts: ["githubcopilot.com", "github.com"], color: "#7d8794", ink: ["#ffffff", "#181717"], writes: true },
};

const IDS = Object.keys(SERVICES) as ServiceId[];
export const CONNECTABLE = IDS.filter((id) => SERVICES[id].url !== null);

function hostOf(url: string | null): string {
  try {
    return url ? new URL(url).hostname : "";
  } catch {
    return "";
  }
}

/** The known service behind a server. A name proves nothing in a file that came
 *  with a project, so there only the address counts. */
export function serviceOf(name: string, entry: McpConfigEntry | null): ServiceId | null {
  const host = hostOf(entry?.url ?? null);
  if (host) return IDS.find((id) => SERVICES[id].hosts.some((own) => host === own || host.endsWith(`.${own}`))) ?? null;
  if (entry?.workspaceFile) return null;
  const words = name.toLowerCase().split(/[^a-z0-9]+/);
  return IDS.find((id) => words.includes(id)) ?? null;
}

const KINDS: [GenericIcon, RegExp][] = [
  ["globe", /browser|playwright|puppeteer|chrome|fetch|web/i],
  ["database", /sql|postgres|mongo|redis|database|\bdb\b/i],
  ["book", /doc|context7|wiki|manual/i],
  ["folder", /file|folder|drive/i],
];

export function genericIcon(name: string, entry: McpConfigEntry | null): GenericIcon {
  return KINDS.find(([, words]) => words.test(name))?.[0] ?? (entry?.url ? "globe" : entry ? "terminal" : "plug");
}

const BLUE: ServiceLook = { color: "#4c8dff", ink: ["#8ab6ff", "#1f5fd0"] };
const PINK: ServiceLook = { color: "#e0608a", ink: ["#ff9dbd", "#a82a58"] };
const GREEN: ServiceLook = { color: "#3fb27f", ink: ["#7fdcb0", "#15734a"] };
const AMBER: ServiceLook = { color: "#c98a3c", ink: ["#f0bd7c", "#8a5510"] };
const VIOLET: ServiceLook = { color: "#8f6fd8", ink: ["#c5b0f5", "#5c3cab"] };
const LOOKS = [VIOLET, AMBER, BLUE, GREEN, PINK];
const KIND_LOOKS: Partial<Record<GenericIcon, ServiceLook>> = { globe: BLUE, book: PINK, database: GREEN, folder: AMBER };

/** Its own colour, the one of its kind, or one that stays the same every time. */
export function lookOf(name: string, entry: McpConfigEntry | null): ServiceLook {
  const service = serviceOf(name, entry);
  if (service) return SERVICES[service];
  const kind = KINDS.find(([, words]) => words.test(name))?.[0];
  const known = kind && KIND_LOOKS[kind];
  if (known) return known;
  let sum = 0;
  for (const char of name) sum = (sum * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return LOOKS[sum % LOOKS.length];
}
