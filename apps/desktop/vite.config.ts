import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import { readFileSync } from "node:fs";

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

// https://vitejs.dev/config/
export default defineConfig(() => ({
  plugins: [noStoreInDev(), bootVersion(), react(), tailwindcss()],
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
