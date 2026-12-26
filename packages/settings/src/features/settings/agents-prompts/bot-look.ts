import type { BotAvatar, BotConfig } from "@thock/ipc";
import { avatarConfig, defaultGeneratedAvatar, normalizeAvatar } from "@thock/agents/features/bots/bot-avatar-model";
import { toneStyle } from "@thock/ui/components/application/settings/page-kit";

/** The tile takes the colour of the character. An emoji or an image has none:
 *  it gets the one its drawn face would have. */
export function botTone(avatar: BotAvatar, seed: string) {
  const value = normalizeAvatar(avatar, seed);
  const { hue, saturation } = avatarConfig(value.type === "generated" ? value : defaultGeneratedAvatar(seed), seed);
  return toneStyle(`hsl(${hue} ${saturation}% 58%)`);
}

/** The one line under the name. */
export const botLine = (bot: Pick<BotConfig, "title" | "description">) => bot.title?.trim() || bot.description?.trim() || "";

/** The engine an agent asks for; most take the one of the chat. */
export const botEngine = (bot: BotConfig) =>
  bot.runtime.kind === "claude-code" ? "claude" : bot.runtime.kind === "codex" ? "codex" : null;
