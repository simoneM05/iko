// @vitest-environment node
import { describe, expect, it } from "vitest";
import { githubAvatarPixelSize } from "@thock/ipc/github-avatar";

describe("githubAvatarPixelSize", () => {
  it("asks for the avatar at 2× the chip size, capped at GitHub's maximum", () => {
    expect(githubAvatarPixelSize(20)).toBe(40);
    expect(githubAvatarPixelSize(400)).toBe(460);
    expect(githubAvatarPixelSize(0)).toBe(1);
  });
});
