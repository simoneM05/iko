// @vitest-environment node
import { expect, it } from "vitest";
import { readAgentMessage, wakeMessage } from "@thock/chat/features/chat/handoff/agent-message";

it("what Kitsubi writes to start a chat again is read back as Kitsubi's", () => {
  const prompt = wakeMessage("The user has now allowed you to read https://example.com.");
  expect(prompt).toContain("not typed by the user");
  expect(readAgentMessage(prompt)).toEqual({ text: "The user has now allowed you to read https://example.com.", from: { name: "Kitsubi" } });
  expect(readAgentMessage(`${prompt}\nmore`)).toBeNull();
});
