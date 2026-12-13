import { FileMentionMenu } from "./file-mention-menu";
import { SlashCommandMenu } from "./slash-command-menu";
import { BotMenu } from "./bot-menu";
import { PromptMenu } from "./prompt-menu";
import type { ComposerPickers } from "./use-composer-pickers";

/**
 * The composer's floating pickers (`@` files, `/` commands, `#` bots,
 * `!` prompts). All four anchor above the field; only one is active at a
 * time (see useComposerPickers). Hidden while the composer is collapsed.
 */
export function ComposerPickerMenus({
  isCollapsed,
  workspacePath,
  engine,
  pickers,
}: {
  isCollapsed: boolean;
  workspacePath?: string;
  /** Active engine, forwarded to the `/` picker's engine-specific rows. */
  engine?: string;
  pickers: ComposerPickers;
}) {
  if (isCollapsed || !workspacePath) return null;
  const {
    mention,
    setMention,
    mentionMenuRef,
    handleMentionSelect,
    slash,
    setSlash,
    slashMenuRef,
    handleSlashSelect,
    bot,
    setBot,
    botMenuRef,
    handleBotSelect,
    prompt,
    setPrompt,
    promptMenuRef,
    handlePromptSelect,
  } = pickers;
  return (
    <>
      {mention && (
        <FileMentionMenu
          root={workspacePath}
          query={mention.query}
          left={mention.left}
          onSelect={handleMentionSelect}
          onClose={() => setMention(null)}
          menuRef={mentionMenuRef}
        />
      )}
      {slash && (
        <SlashCommandMenu
          root={workspacePath}
          engine={engine}
          query={slash.query}
          left={slash.left}
          onSelect={handleSlashSelect}
          onClose={() => setSlash(null)}
          menuRef={slashMenuRef}
        />
      )}
      {bot && (
        <BotMenu
          query={bot.query}
          left={bot.left}
          onSelect={handleBotSelect}
          onClose={() => setBot(null)}
          menuRef={botMenuRef}
        />
      )}
      {prompt && (
        <PromptMenu
          root={workspacePath}
          query={prompt.query}
          left={prompt.left}
          onSelect={handlePromptSelect}
          onClose={() => setPrompt(null)}
          menuRef={promptMenuRef}
        />
      )}
    </>
  );
}
