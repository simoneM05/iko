/**
 * KaTeX typesetting for chat Markdown, kept out of the startup bundle: KaTeX
 * and its stylesheet are a large share of the first-frame JavaScript, yet most
 * replies carry no math. Only `lazy-katex.ts` imports this module, and only
 * through a dynamic `import()`.
 */
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";

export default rehypeKatex;
