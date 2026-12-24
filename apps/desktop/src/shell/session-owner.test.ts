// @vitest-environment node
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ownerOf, ownerWorkspacePath } from "@thock/chat/features/chat/session-owner";

describe("ownerWorkspacePath", () => {
  const registered = ["/home/u/eco/wa", "/home/u/eco/wa/WaDash", "/home/u/site"];

  it("keeps an exact match", () => {
    expect(ownerWorkspacePath("/home/u/eco/wa", registered)).toBe("/home/u/eco/wa");
  });

  it("puts a subfolder under its parent project", () => {
    expect(ownerWorkspacePath("/home/u/eco/wa/waQ", registered)).toBe("/home/u/eco/wa");
    expect(ownerWorkspacePath("/home/u/eco/wa/waQ/deep/er", registered)).toBe("/home/u/eco/wa");
  });

  it("prefers the nearest registered ancestor", () => {
    expect(ownerWorkspacePath("/home/u/eco/wa/WaDash", registered)).toBe("/home/u/eco/wa/WaDash");
    expect(ownerWorkspacePath("/home/u/eco/wa/WaDash/src", registered)).toBe("/home/u/eco/wa/WaDash");
  });

  it("does not match a sibling that only shares a prefix", () => {
    expect(ownerWorkspacePath("/home/u/eco/wa-old", registered)).toBeNull();
    expect(ownerWorkspacePath("/home/u/sites", registered)).toBeNull();
  });

  it("ignores trailing separators and Windows separators", () => {
    expect(ownerWorkspacePath("/home/u/site/", ["/home/u/site"])).toBe("/home/u/site");
    expect(ownerWorkspacePath("/home/u/site/a", ["/home/u/site/"])).toBe("/home/u/site/");
    expect(ownerWorkspacePath("C:\\code\\app\\pkg", ["C:\\code\\app"])).toBe("C:\\code\\app");
    expect(ownerWorkspacePath("C:\\code\\apple", ["C:\\code\\app"])).toBeNull();
  });

  it("returns null outside every project", () => {
    expect(ownerWorkspacePath("/home/u/p/wapiu", registered)).toBeNull();
  });

  it("property: the owner is an ancestor-or-self, and no registered path between them", () => {
    const segment = fc.constantFrom("a", "b", "ab", "a-b", "b.c");
    const path = fc.array(segment, { minLength: 1, maxLength: 4 }).map((s) => `/${s.join("/")}`);
    fc.assert(
      fc.property(path, fc.array(path, { maxLength: 6 }), (session, workspaces) => {
        const owner = ownerWorkspacePath(session, workspaces);
        const within = (child: string, parent: string) => child === parent || child.startsWith(`${parent}/`);
        const candidates = workspaces.filter((w) => within(session, w));
        if (candidates.length === 0) return owner === null;
        if (owner === null || !within(session, owner)) return false;
        return !candidates.some((w) => w.length > owner.length);
      }),
    );
  });
});

describe("ownerOf", () => {
  const projects = [{ path: "/home/u/repo", label: "Repo" }, { path: "/home/u/repo/api/v2", label: "V2" }, { label: "no path" }];

  it("names the project, with the subfolder as a detail (#72)", () => {
    expect(ownerOf("/home/u/repo/api", projects)).toEqual({ project: projects[0], folder: "api" });
    expect(ownerOf("/home/u/repo", projects)).toEqual({ project: projects[0], folder: "" });
    expect(ownerOf("/home/u/repo/api/v2/src", projects)).toEqual({ project: projects[1], folder: "src" });
    expect(ownerOf("/home/u/repo-old", projects)).toBeNull();
  });
});
