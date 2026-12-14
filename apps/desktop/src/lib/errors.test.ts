import { expect, it } from "vitest";
import i18n from "@thock/i18n";
import { errorText } from "@thock/ipc/errors";

it("localizes provider migration conflicts from native and web errors", async () => {
  const path = "D:\\settings\\config.toml";
  const backup = "D:\\backup\\config.toml";
  const message = "THOCK_PROVIDER_MIGRATION_CONFLICT:" + JSON.stringify({ path, backup });
  await i18n.changeLanguage("en");
  expect(errorText(message)).toContain("Cannot restore the legacy channel configuration");
  expect(errorText(message)).toContain(path);
  await i18n.changeLanguage("en");
  expect(errorText(new Error(message))).toContain("Both files have been preserved");
  expect(errorText(new Error(message))).toContain(backup);
});

it("preserves unknown and malformed errors", () => {
  expect(errorText("THOCK_PROVIDER_MIGRATION_CONFLICT:invalid")).toBe("THOCK_PROVIDER_MIGRATION_CONFLICT:invalid");
  expect(errorText(new Error("disk full"))).toBe("disk full");
});

it("distinguishes git ownership failures from a missing repository", async () => {
  await i18n.changeLanguage("en");
  const unsafe = errorText("GIT_UNSAFE_REPO:repository path 'C:/x' is not owned by current user");
  expect(unsafe).toContain("ownership is not trusted");
  expect(unsafe).toContain("safe.directory");
  expect(unsafe).toContain("C:/x");
  const open = errorText("GIT_OPEN_FAILED:path too long");
  expect(open).toContain("Could not open the git repository");
  expect(open).toContain("path too long");
  await i18n.changeLanguage("en");
  expect(errorText("GIT_UNSAFE_REPO:x")).toContain("safe.directory");
  expect(errorText("GIT_OPEN_FAILED:x")).toContain("Could not open the git repository");
});

it("localizes a rename that did not update any session", async () => {
  await i18n.changeLanguage("en");
  expect(errorText("THOCK_SESSION_NOT_FOUND")).toContain("The name was not saved");
  await i18n.changeLanguage("en");
  expect(errorText(new Error("THOCK_SESSION_NOT_FOUND"))).toContain("The name was not saved");
});

it("explains native session contention and a committed title with a failed index", async () => {
  await i18n.changeLanguage("en");
  expect(errorText("THOCK_SESSION_NATIVE_BUSY: running")).toContain("Stop the running Claude session");
  expect(errorText("THOCK_SESSION_NATIVE_UPDATE_FAILED: permission denied")).toContain("The Claude session could not be updated");
  expect(errorText("THOCK_SESSION_NATIVE_UPDATE_FAILED: permission denied")).toContain("permission denied");
  const partial = errorText("THOCK_SESSION_TITLE_INDEX_FAILED: database locked");
  expect(partial).toContain("The Claude title was saved");
  expect(partial).toContain("database locked");
  await i18n.changeLanguage("en");
  expect(errorText(new Error("THOCK_SESSION_NATIVE_BUSY: running"))).toContain("before renaming or deleting");
});
