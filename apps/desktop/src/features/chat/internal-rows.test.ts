import { describe, expect, it } from "vitest";
import { en } from "@thock/i18n/messages/en";
import { it as itMessages } from "@thock/i18n/messages/it";
import {
  COMPACT_COMMAND_TEXT,
  COMPACT_SUMMARY_ROLE,
  compactCommand,
  compactSummaryText,
  isCompactCommandRow,
  isCompactSummaryRow,
  isResumeNudgeRow,
} from "@thock/chat/features/chat/internal-rows";

const SUMMARY_TEXT =
  "This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.";

describe("host compaction rows", () => {
  it("recognises the compaction command, whatever the session replay spelled", () => {
    expect(isCompactCommandRow({ role: "user", text: COMPACT_COMMAND_TEXT })).toBe(true);
    expect(isCompactCommandRow({ role: "user", text: " /compact " })).toBe(true);
    expect(isCompactCommandRow({ role: "user", text: compactCommand(" keep the\n checkout ") })).toBe(true);
    expect(compactCommand("  ")).toBe(COMPACT_COMMAND_TEXT);
    expect(isCompactCommandRow({ role: "user", text: "/compactor" })).toBe(false);
    expect(isCompactCommandRow({ role: "user", text: "run /compact later" })).toBe(false);
    expect(isCompactCommandRow({ role: "assistant", text: COMPACT_COMMAND_TEXT })).toBe(false);
    expect(isCompactCommandRow({ role: "tool", text: COMPACT_COMMAND_TEXT })).toBe(false);
  });

  it("recognises the resume nudge in every shipped locale", () => {
    expect(isResumeNudgeRow({ role: "user", text: itMessages.chat.autoCompactResume })).toBe(true);
    expect(isResumeNudgeRow({ role: "user", text: en.chat.autoCompactResume })).toBe(true);
  });

  it("still recognises nudges written while Chinese and Korean shipped", () => {
    expect(isResumeNudgeRow({
      role: "user",
      text: "自动压缩已完成，请继续之前的任务；若已无待办，简要说明即可。",
    })).toBe(true);
    expect(isResumeNudgeRow({
      role: "user",
      text: "자동 압축이 완료되었습니다. 이전 작업을 계속하세요. 남은 작업이 없으면 짧게 알려주세요.",
    })).toBe(true);
  });

  // The nudge goes through the ordinary send path, which appends extra text
  // (a frozen agent block) when one is selected — the row text carries it too.
  it("still recognises a nudge that carries appended text", () => {
    expect(
      isResumeNudgeRow({
        role: "user",
        text: `${itMessages.chat.autoCompactResume}\n\nYou are a review engineer.`,
      }),
    ).toBe(true);
  });

  it("keeps ordinary user text and non-user rows", () => {
    expect(isResumeNudgeRow({ role: "user", text: "please compress the context for me" })).toBe(false);
    expect(isResumeNudgeRow({ role: "assistant", text: itMessages.chat.autoCompactResume })).toBe(false);
  });
});

describe("reloaded compaction summary rows", () => {
  // The CLI stamps the transcript line; the backend forwards that as a role.
  // Identity is the tag, never the body (issue #1603).
  it("recognises the row by the role the transcript parser tagged", () => {
    expect(isCompactSummaryRow({ role: COMPACT_SUMMARY_ROLE })).toBe(true);
  });

  it("does not sniff the summary text", () => {
    // A user message that quotes the header is still user text.
    expect(isCompactSummaryRow({ role: "user" })).toBe(false);
    // The marker is what decides, whatever the body looks like.
    expect(isCompactSummaryRow({ role: COMPACT_SUMMARY_ROLE })).toBe(true);
  });

  it("shows the summary without the lines the CLI puts before it for the model", () => {
    const wrapped = `${SUMMARY_TEXT}\n\n<system-reminder>\n<tools/>\n</system-reminder>\nSummary:\n## 1. Request\nA page.\n\nSummary: said twice.`;
    expect(compactSummaryText(wrapped)).toBe("## 1. Request\nA page.\n\nSummary: said twice.");
    // Another shape is shown as it is: nothing may be lost.
    expect(compactSummaryText(`${SUMMARY_TEXT}\nA page.`)).toBe(`${SUMMARY_TEXT}\nA page.`);
  });

  it("leaves the compaction command and the resume nudge to their own predicates", () => {
    expect(isCompactSummaryRow({ role: "tool" })).toBe(false);
    expect(isCompactCommandRow({ role: COMPACT_SUMMARY_ROLE, text: SUMMARY_TEXT })).toBe(false);
    expect(isResumeNudgeRow({ role: COMPACT_SUMMARY_ROLE, text: itMessages.chat.autoCompactResume })).toBe(false);
  });
});
