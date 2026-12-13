// `tauri dev` beforeDevCommand: start vite from the app folder, whatever cwd
// tauri uses, and forward stop signals to it.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

// Paths below are relative to the app folder (apps/desktop), whatever cwd tauri uses.
process.chdir(fileURLToPath(new URL("..", import.meta.url)));

const isWindows = process.platform === "win32";

// npx is a .cmd shim on Windows, which spawn only resolves through a shell.
const vite = spawn("npx", ["vite"], { stdio: "inherit", shell: isWindows });

function stopAll(signal) {
  if (vite.exitCode === null) vite.kill(signal);
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => stopAll(signal));
}
vite.on("exit", (code) => {
  process.exit(code ?? 0);
});
vite.on("error", (error) => {
  console.error(`[dev] vite did not start: ${error.message}`);
  process.exit(1);
});
