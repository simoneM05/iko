/**
 * Display mappings for the MCP page: localized engine names and read-only reasons. Kept in a separate module,
 * shared by the pieces of the page, so they don't import each other circularly.
 */
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import type { McpConfigEntry } from "./types";

export function engineLabel(id: string): string {
  return CLI_DISPLAY_NAMES[id] ?? id;
}

export type Translate = (
  key: string,
  options?: Record<string, unknown>,
) => string;

/** Read-only note: prefer a localizable reason code, then the literal text from the backend, then a fallback. */
export function readonlyReasonText(t: Translate, entry: McpConfigEntry): string {
  const code = entry.readonlyReasonCode;
  if (code) {
    return t(`mcp.readonlyReason.${code}`, {
      defaultValue: entry.readonlyReason ?? t(`mcp.crudReason.${code}`, { defaultValue: t("mcp.readonly") }),
    });
  }
  return entry.readonlyReason ?? t("mcp.readonly");
}

/** Add/edit/delete errors are reason codes (`reason` or `reason:detail`); other messages are shown as-is. */
const CRUD_ERROR = /^([a-z_]+)(?::(.+))?$/;

export function configErrorText(t: Translate, error: unknown): string {
  const failure = error as { code?: unknown; message?: unknown } | null | undefined;
  const message = error instanceof Error ? error.message
    : typeof failure?.message === "string" ? failure.message
    : String(error);
  if (failure?.code === "readonly") {
    return t(`mcp.crudReason.${message}`, { defaultValue: message });
  }
  const reason = CRUD_ERROR.exec(message);
  if (!reason) return message;
  return t(`mcp.crudError.${reason[1]}`, { detail: reason[2] ?? "", defaultValue: message });
}
