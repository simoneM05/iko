import { afterEach, expect, it, vi } from "vitest";
import source from "../../../src-tauri/src/site_act.js?raw";

// Run the actual isolated-world helper against jsdom with explicit layout.
const act = new Function("globalThis", "return (" + source + ")")({});
afterEach(() => document.body.replaceChildren());

function pane(width: number, height: number, top: number, visibility = "visible") {
  const element = document.createElement("div");
  document.body.append(element);
  element.style.cssText = `overflow-y: auto; visibility: ${visibility}`;
  Object.defineProperties(element, {
    clientWidth: { value: width },
    clientHeight: { value: height },
    scrollHeight: { value: 1000 },
  });
  element.getBoundingClientRect = () => new DOMRect(0, top, width, height);
  element.scrollBy = vi.fn();
  return element;
}

it.each([
  ["hidden", 0],
  ["visible", innerHeight + 1],
  ["visible", innerHeight - 10],
] as const)("scrolls the largest area in view beside a %s pane at y=%i", (visibility, top) => {
  const other = pane(300, 400, top, visibility);
  const target = pane(300, 200, 0);
  const result = JSON.parse(act("scroll", { to: "down" }));
  expect(result.refused).toBeUndefined();
  expect(other.scrollBy).not.toHaveBeenCalled();
  expect(target.scrollBy).toHaveBeenCalledWith({ left: 0, top: 160, behavior: "instant" });
});

it("reports when only a hidden pane can scroll", () => {
  pane(300, 400, 0, "hidden");
  expect(JSON.parse(act("scroll", { to: "down" })).refused).toBe("Nothing here scrolls that way.");
});
