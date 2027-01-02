import i18n from "i18next";

/** Category prefix of a Git failure → i18n key. The backend splits
 *  errors by type (`map_open_repo_error`), so ownership problems are no longer
 *  reported the same way as "not a repository". */
const GIT_ERROR_PREFIXES: [prefix: string, key: string][] = [
  ["GIT_UNSAFE_REPO:", "git.unsafeRepo"],
  ["GIT_OPEN_FAILED:", "git.openFailed"],
  ["STASH_GONE", "git.stashGone"],
  ["STASH_BLOCKED", "git.stashBlocked"],
  ["STASH_CONFLICTS", "git.stashConflicts"],
  ["CLONE_EXISTS:", "git.cloneExists"],
  ["CLONE_BAD_ADDRESS", "git.cloneBadAddress"],
];

function gitErrorText(text: string): string | null {
  for (const [prefix, key] of GIT_ERROR_PREFIXES) {
    if (!text.startsWith(prefix)) continue;
    const detail = text.slice(prefix.length).trim();
    const localized = i18n.t(key, { message: detail });
    return localized && localized !== key ? localized : null;
  }
  return null;
}

/**
 * Normalize an unknown thrown value to displayable text. Tauri command
 * errors arrive as plain strings or serialized objects, so Error.message
 * alone is not enough; unstringifiable values degrade to String().
 */
export function errorText(err: unknown): string {
  const text = typeof err === "string" ? err : err instanceof Error ? err.message : null;
  if (text !== null) {
    if (text === "THOCK_SESSION_NOT_FOUND") {
      return i18n.t("chat.renameSessionMissing") || text;
    }
    if (text === "THOCK_SESSION_WORKING") {
      return i18n.t("chat.select.working") || text;
    }
    if (text.startsWith("THOCK_SESSION_NATIVE_BUSY:")) {
      return i18n.t("chat.nativeSessionBusy") || text;
    }
    if (text.startsWith("THOCK_SESSION_NATIVE_UPDATE_FAILED:")) {
      return `${i18n.t("chat.nativeSessionUpdateFailed")} (${text.slice("THOCK_SESSION_NATIVE_UPDATE_FAILED:".length).trim()})`;
    }
    if (text.startsWith("THOCK_SESSION_TITLE_INDEX_FAILED:")) {
      return `${i18n.t("chat.nativeTitleIndexFailed")} (${text.slice("THOCK_SESSION_TITLE_INDEX_FAILED:".length).trim()})`;
    }
    const git = gitErrorText(text);
    if (git !== null) return git;
    const prefix = "THOCK_PROVIDER_MIGRATION_CONFLICT:";
    if (text.startsWith(prefix)) {
      try {
        const detail = JSON.parse(text.slice(prefix.length));
        if (typeof detail.path === "string" && typeof detail.backup === "string") {
          return i18n.t("settings.cliMigrationConflict", { path: detail.path, backup: detail.backup }) || text;
        }
      } catch { /* Preserve malformed/unknown backend errors verbatim. */ }
    }
    if (text === "Invalid Codex channel config.toml") {
      return i18n.t("settings.cliCodexConfigInvalid") || text;
    }
    return text;
  }
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}
