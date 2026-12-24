// @vitest-environment node
import { describe, expect, it } from "vitest";
import { formatted, toggleTask, type Format } from "./markdown-edit";

/** "a [b] c": the brackets «» mark the selection, before and after. */
const press = (marked: string, format: Format) => {
  const start = marked.indexOf("«");
  const end = marked.indexOf("»") - 1;
  const value = marked.replace(/[«»]/g, "");
  const c = formatted(value, start, end, format);
  const next = value.slice(0, c.from) + c.text + value.slice(c.to);
  return `${next.slice(0, c.start)}«${next.slice(c.start, c.end)}»${next.slice(c.end)}`;
};

describe("markdown toolbar", () => {
  it("wraps the selection, and unwraps it when pressed again", () => {
    expect(press("a «b» c", "bold")).toBe("a **«b»** c");
    expect(press("a **«b»** c", "bold")).toBe("a «b» c");
    expect(press("«»", "code")).toBe("`«»`");
  });
  it("works on whole lines, skipping empty ones", () => {
    expect(press("one\nt«wo\n\nthr»ee", "tasks")).toBe("one\n«- [ ] two\n\n- [ ] three»");
    expect(press("«- [ ] two\n- [x] three»", "list")).toBe("«- two\n- three»");
    expect(press("«- two\n- three»", "list")).toBe("«two\nthree»");
    expect(press("pl«»an", "heading")).toBe("## plan«»");
  });
  it("leaves the address of a link selected", () => {
    expect(press("see «docs»", "link")).toBe("see [docs](«https://»)");
  });
});

describe("tick boxes", () => {
  const text = "Do:\n- [ ] one\n  1. [x] two\n- three [ ]";
  it("flips the box of the item and nothing else", () => {
    expect(toggleTask(text, text.indexOf("- [ ] one"))).toBe(text.replace("[ ] one", "[x] one"));
    expect(toggleTask(text, text.indexOf("1. [x]"))).toBe(text.replace("[x] two", "[ ] two"));
  });
  it("finds none where the item has no box", () => {
    expect(toggleTask(text, text.indexOf("- three"))).toBeNull();
    expect(toggleTask(text, 0)).toBeNull();
  });
});
