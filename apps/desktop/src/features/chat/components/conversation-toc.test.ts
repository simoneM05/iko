// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildBotBlock } from "./agent-block";
import { conversationTurnSummary } from "@thock/chat/features/chat/components/conversation-toc";

describe("conversationTurnSummary", () => {
  it("strips known leading context, the query envelope and the appended bot block", () => {
    const text = [
      "# AGENTS.md instructions for /work/thock",
      "",
      "<INSTRUCTIONS>Private instructions</INSTRUCTIONS>",
      "<environment_context><cwd>/work/thock</cwd></environment_context>",
      "<skill>Tool instructions</skill>",
      "<image_files>private-image.png</image_files>",
      "<user_query>  look at this 🙂\r\n\tcontinue  check </user_query>",
    ].join("\n") + buildBotBlock({ name: "Build bot", body: "Internal persona", botId: "builder" });
    expect(conversationTurnSummary(text)).toBe("look at this 🙂 continue check");
  });

  it("removes runtime reminders and host prompt tails", () => {
    const text = "<system-reminder>Hidden</system-reminder>Question?\r\n\r\n[THOCK internal request-tail]\r\nMore hidden instructions";
    expect(conversationTurnSummary(text)).toBe("Question?");
  });

  it("keeps tag references and Markdown the user typed in the body", () => {
    expect(conversationTurnSummary("Check `<user_query>` and <skill>this text</skill>\nplease"))
      .toBe("Check `<user_query>` and <skill>this text</skill> please");
  });

  it("returns an empty preview for attachment-only and bot-only prompts", () => {
    expect(conversationTurnSummary(" \r\n\t")).toBe("");
    expect(conversationTurnSummary(buildBotBlock({ name: "Bot", body: "Private instructions" }).trimStart())).toBe("");
  });
});
