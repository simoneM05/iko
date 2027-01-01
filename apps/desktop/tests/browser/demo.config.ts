import path from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

/** `vite build -c tests/browser/demo.config.ts --outDir <folder>`: the app of
 *  ?demo as a page that stands alone, with relative addresses. Fonts and pictures go inside
 *  the style sheet: an artifact takes at most 256 files at a time. */
export default defineConfig({
  root: __dirname,
  base: "./",
  publicDir: false,
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(__dirname, "../../src") } },
  build: { target: "esnext", assetsInlineLimit: (file) => /\.(woff2?|ttf|png|svg)$/.test(file), emptyOutDir: true, reportCompressedSize: false, chunkSizeWarningLimit: 9000, rollupOptions: { input: path.resolve(__dirname, "index.html"), output: { inlineDynamicImports: true } } },
});
