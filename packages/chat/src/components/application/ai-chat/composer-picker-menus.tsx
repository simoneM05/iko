import { FileMentionMenu, type ComposerReference } from "./file-mention-menu";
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
  conversationKey,
  engine,
  pickers,
  references,
  onReferenceHover,
}: {
  isCollapsed: boolean;
  workspacePath?: string;
  conversationKey?: string;
  /** Active engine, forwarded to the `/` picker's engine-specific rows. */
  engine?: string;
  pickers: ComposerPickers;
  /** What is attached: the `@` picker offers it first. */
  references: readonly ComposerReference[];
  onReferenceHover?: (ref: ComposerReference | null) => void;
}) {
  if (isCollapsed || !workspacePath) return null;
  const {
    mention,
    setMention,
    mentionMenuRef,
    handleMentionSelect,
    handleReferenceSelect,
    handleChatSelect,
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
          references={references}
          conversationKey={conversationKey}
          onSelectChat={handleChatSelect}
          onSelect={handleMentionSelect}
          onSelectReference={handleReferenceSelect}
          onReferenceHover={onReferenceHover}
          onClose={() => setMention(null)}
          menuRef={mentionMenuRef}
        />
      )}
      {slash && (
        <SlashCommandMenu
          root={workspacePath}
          engine={engine}
          query={slash.query}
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
