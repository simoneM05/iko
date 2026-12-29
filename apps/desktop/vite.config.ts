import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";

/** The boot splash in index.html shows the version before any script runs:
 *  `__APP_VERSION__` there becomes this package's version (kept equal to
 *  tauri.conf.json's by the release bump). */
function bootVersion(): Plugin {
  const { version } = JSON.parse(readFileSync(path.resolve(__dirname, "package.json"), "utf8")) as { version: string };
  return {
    name: "thock-boot-version",
    transformIndexHtml: (html) => html.replaceAll("__APP_VERSION__", version),
  };
}

/**
 * In development every response is `no-store` (#90). The port is always 1420,
 * so after `pnpm dev` from another folder (a worktree) WebKit served modules
 * it had cached as immutable (`/@fs/...?v=`) from the previous folder, outside
 * what Vite serves now: the window stayed blank. The build is not affected.
 */
function noStoreInDev(): Plugin {
  return {
    name: "thock-no-store-in-dev",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((_req, res, next) => {
        const setHeader = res.setHeader.bind(res);
        res.setHeader = (name, value) =>
          setHeader(name, name.toLowerCase() === "cache-control" ? "no-store" : value);
        res.setHeader("Cache-Control", "no-store");
        next();
      });
    },
  };
}

/**
 * What pdf.js fetches by name while it reads a file: the standard fonts a PDF
 * may leave out, the character maps of CJK text, and the JPEG 2000 / JBIG2
 * decoders in plain JavaScript (the CSP allows no WebAssembly). Served under
 * `/pdfjs/`, see packages/files/src/features/files/pdf/pdf-session.ts. The
 * Liberation fonts stay out (GPL with exceptions): the system's own sans-serif
 * is used where a file asks for Helvetica or Arial without holding it.
 */
function pdfAssets(): Plugin {
  const fromFiles = createRequire(path.resolve(__dirname, "../../packages/files/package.json"));
  const root = path.dirname(fromFiles.resolve("pdfjs-dist/package.json"));
  const files = new Map(
    ["standard_fonts", "cmaps", "wasm"].flatMap((folder) =>
      readdirSync(path.join(root, folder))
        .filter((name) => (folder === "wasm" ? name.endsWith("_nowasm_fallback.js") : !/LIBERATION/i.test(name)))
        .map((name) => [`pdfjs/${folder}/${name}`, path.join(root, folder, name)] as const),
    ),
  );
  return {
    name: "thock-pdf-assets",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = files.get(decodeURIComponent((req.url ?? "").split("?")[0]).slice(1));
        if (!file) return next();
        res.setHeader("Content-Type", file.endsWith(".js") ? "text/javascript" : "application/octet-stream");
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const [fileName, file] of files) this.emitFile({ type: "asset", fileName, source: readFileSync(file) });
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(() => ({
  plugins: [noStoreInDev(), bootVersion(), pdfAssets(), react(), tailwindcss()],
  // Tauri serves the files from disk: gzip sizes in the build log are only
  // extra work.
  build: { reportCompressedSize: false },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
}));
