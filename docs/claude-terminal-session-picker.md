# Finding Thock-created Claude sessions in a terminal

Run the command below in the workspace where the session was created and in the same Claude Code environment. The picker will include SDK sessions; search by title or by the original prompt, then press Enter to open one.

## macOS, Linux, or WSL

```sh
CLAUDE_CODE_ENTRYPOINT=sdk-cli claude --resume
```

## Windows PowerShell

```powershell
$previousEntrypoint = $env:CLAUDE_CODE_ENTRYPOINT
try {
    $env:CLAUDE_CODE_ENTRYPOINT = 'sdk-cli'
    claude --resume
} finally {
    $env:CLAUDE_CODE_ENTRYPOINT = $previousEntrypoint
}
```

This command relies on an internal Claude Code entrypoint setting and has been verified with Claude Code 2.1.333 on macOS. It widens the picker's scope for this run, so other SDK or automation sessions may be listed too. The entrypoint setting also persists for the lifetime of that Claude process, so adding it to your global environment is not recommended. The PowerShell version restores the calling terminal's original value after Claude exits; it has not yet been verified on a real Windows machine.

If your version does not support this approach, right-click the session in the sidebar, choose "Copy Claude resume command", then go back to that session's workspace directory and paste to run `claude --resume <UUID>`. Running it from another directory also opens the conversation, but Claude will then read and write files in the current directory (tested with Claude Code 2.1.334 on macOS). **The default visibility of a bare `claude --resume` is still not fixed**; a supported long-term solution needs Claude Code to provide a filter option. [Claude Code sessions documentation](https://code.claude.com/docs/en/sessions#where-the-session-picker-looks) · [Claude Code upstream request #84421](https://github.com/anthropics/claude-code/issues/84421)
