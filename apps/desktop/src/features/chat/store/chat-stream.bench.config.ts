import codspeedPlugin from "@codspeed/vitest-plugin";
import { defineConfig } from "vitest/config";
import base from "../../../../vitest.config";

// `vitest bench` only, so `pnpm test` never runs the large synthetic histories.
// The CodSpeed plugin does nothing outside the CodSpeed action (#108): locally
// this prints the usual tinybench table.
export default defineConfig({
  ...base,
  plugins: [codspeedPlugin()],
  test: { ...base.test, benchmark: { include: ["src/features/chat/store/chat-stream.bench.ts"] } },
});
