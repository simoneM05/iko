// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  NESTED_DOLLAR,
  prepareMathText,
  restoreNestedMathDollars,
} from "@thock/chat/features/chat/components/math-delimiters";

describe("prepareMathText", () => {
  it("preserves literal delimiters inside a tilde fence, including a partial stream", () => {
    const code = "  ~~~~ts\nconst c = '\\(literal\\)';\n~~~\n\\[x\\]";
    expect(prepareMathText(code)).toBe(code);
    expect(prepareMathText(code + "\n ~~~~\n\\(y\\)")).toBe(code + "\n ~~~~\n$y$");
  });

  it("turns LaTeX display delimiters into the `$$` remark-math knows", () => {
    // The shape gpt/codex actually emits for a display formula.
    const src = "Formula:\n\\[\n\\sigma_{\\mathrm{tot}}(t,S_t,X_t)\n\\]\nExplanation follows.";
    const out = prepareMathText(src);
    expect(out).toContain("$$\n\\sigma_{\\mathrm{tot}}(t,S_t,X_t)\n$$");
    expect(out).not.toContain("\\[");
    expect(out).not.toContain("\\]");
  });

  it("turns LaTeX inline delimiters into `$`", () => {
    const src = "Converges when \\(x > 0\\) holds";
    expect(prepareMathText(src)).toBe("Converges when $x > 0$ holds");
  });

  it("leaves an escaped backslash before a bracket alone", () => {
    const src = "The literal \\\\[1\\\\] means square brackets";
    expect(prepareMathText(src)).toBe(src);
  });

  it("leaves LaTeX delimiters in code alone", () => {
    const fenced = "```tex\n\\[x^2\\]\n```";
    expect(prepareMathText(fenced)).toBe(fenced);
    const span = "Match with `\\[x\\]`";
    expect(prepareMathText(span)).toBe(span);
  });

  it("hides boxed math-mode dollars from remark-math and restores them", () => {
    const src =
      "Color test: $\\nabla_\\theta \\mathcal{L} and \\colorbox{yellow}{$\\displaystyle \\int_{-\\infty}^{\\infty} e^{-x^2} dx = \\sqrt{\\pi}$}$";
    const out = prepareMathText(src);
    // Only the outer delimiter pair survives as `$`; the inner pair is hidden.
    expect(out.split("$").length).toBe(3);
    expect(out).toContain(NESTED_DOLLAR);
    expect(restoreNestedMathDollars(out)).toBe(src);
  });

  it("hides nested dollars in display math too", () => {
    const src = "$$\\hat{p} = \\mathrm{softmax}(Wh + b) \\quad \\colorbox{green}{$x^2$}$$";
    const out = prepareMathText(src);
    expect(out.split("$$").length).toBe(3);
    expect(out).toContain(NESTED_DOLLAR);
    expect(restoreNestedMathDollars(out)).toBe(src);
  });

  it("leaves plain math without nesting untouched", () => {
    const src = "Energy conservation $E = mc^2$ the end";
    expect(prepareMathText(src)).toBe(src);
  });

  it("leaves dollars in fenced code blocks alone", () => {
    const src = "```sh\necho $HOME\n```";
    expect(prepareMathText(src)).toBe(src);
  });

  it("leaves dollars in inline code spans alone", () => {
    const src = "run `echo $HOME` now";
    expect(prepareMathText(src)).toBe(src);
  });

  it("keeps an escaped dollar inside math", () => {
    const src = "$\\$5 + x = 6$";
    expect(prepareMathText(src)).toBe(src);
  });

  it("pairs unboxed dollars simply like remark-math", () => {
    const src = "Price $5 and $10 total";
    expect(prepareMathText(src)).toBe(src);
  });

  it("returns fast for text without dollars or backslashes", () => {
    expect(prepareMathText("no dollar signs here")).toBe("no dollar signs here");
  });
});
