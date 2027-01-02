// @vitest-environment node
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { cloneSource } from "./clone-source";

describe("what says where a repository is", () => {
  it.each([
    ["acme/shop", "https://github.com/acme/shop", "shop", "github.com/acme"],
    ["  https://github.com/acme/shop.git ", "https://github.com/acme/shop.git", "shop", "github.com/acme"],
    ["https://github.com/acme/shop/tree/main/src", "https://github.com/acme/shop", "shop", "github.com/acme"],
    ["https://gitlab.com/acme/web/shop", "https://gitlab.com/acme/web/shop", "shop", "gitlab.com/acme/web"],
    ["gitlab.com/acme/shop", "https://gitlab.com/acme/shop", "shop", "gitlab.com/acme"],
    ["git@bitbucket.org:acme/shop.git", "git@bitbucket.org:acme/shop.git", "shop", "bitbucket.org/acme"],
    ["ssh://git@git.acme.dev:2222/acme/shop", "ssh://git@git.acme.dev:2222/acme/shop", "shop", "git.acme.dev/acme"],
  ])("%s", (text, url, name, from) => expect(cloneSource(text)).toEqual({ url, name, from }));

  it.each(["", "shop", "a shop", "https://github.com", "https://github.com/acme", "file:///etc/passwd", "ext::sh -c x", "--upload-pack=x/y", "https://a.dev/acme/..", "git@a.dev:acme/.git"])(
    "%j is not one", (text) => expect(cloneSource(text)).toBeNull());

  it("never names a folder outside the one of the projects, nor leaves a password in the address", () => {
    fc.assert(fc.property(fc.webUrl(), fc.string(), (url, tail) => {
      const source = cloneSource(url + tail);
      if (source) expect(source.name).toMatch(/^[\w-][\w.-]*$/);
    }));
    expect(cloneSource("https://me:secret@gitlab.com/acme/shop")?.url).toBe("https://me@gitlab.com/acme/shop");
  });
});
