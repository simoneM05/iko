import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    // jsdom costs about a third of a second per file. A test file whose whole
    // import graph is plain logic (no window, document, storage or
    // `typeof window` branches, nothing reaching @thock/ipc/transport) starts
    // with `// @vitest-environment node` instead (#88). When unsure, keep jsdom.
    environment: "jsdom",
    setupFiles: ["src/test-setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
  },
});
