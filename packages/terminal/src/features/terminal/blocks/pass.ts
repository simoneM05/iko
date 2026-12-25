import type { HandoffItem } from "@thock/workbench/handoff";
import type { CommandBlock } from "./session";

/** What an agent gets of an output; its end is where the errors are. */
export const MAX_PASSED_CHARS = 20_000;

/** A command as text for an agent: where it ran, how it went, what it printed. */
export function commandItem(block: CommandBlock): HandoffItem {
  let output = block.lines.map((line) => line.text).join("\n");
  let cut = block.truncated;
  if (output.length > MAX_PASSED_CHARS) {
    output = output.slice(-MAX_PASSED_CHARS);
    // From the first whole line, if there is one.
    output = output.slice(output.indexOf("\n") + 1);
    cut = true;
  }
  const result = block.status === "running"
    ? "still running"
    : block.exit === null ? "stopped before it finished" : `exit code ${block.exit}`;
  return {
    kind: "text",
    name: `$ ${firstLine(block.command)}`,
    text: [
      `Directory: ${block.cwd}`,
      `Command: ${block.command}`,
      `Result: ${result}`,
      "",
      output ? `${cut ? "Output (only its end):" : "Output:"}\n${output}` : "No output.",
    ].join("\n"),
  };
}

export function firstLine(command: string): string {
  const end = command.indexOf("\n");
  return end < 0 ? command : `${command.slice(0, end)} …`;
}
