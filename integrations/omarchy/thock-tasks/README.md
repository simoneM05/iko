# Thock tasks for the Omarchy bar

A button in the [Omarchy](https://omarchy.org) bar (its Quickshell shell, not Waybar) that adds tasks and reminders to Thock and lists the open ones.

## Install

```sh
cp -r integrations/omarchy/thock-tasks ~/.config/omarchy/plugins/thock.tasks
omarchy plugin enable thock.tasks --section centerEnd
```

Then set `command` in the widget's settings to the full path of Thock. It must be a version that has tasks: an older one does not know `--tasks` and opens its window instead.

`omarchy-shell thock.tasks toggle` opens the panel, for a key binding.

## How it works

- Every read and write is one run of `thock --tasks …` (`apps/desktop/src-tauri/src/tasks.rs`), which prints JSON. The plugin never opens the database.
- Once a minute it reads the list. When a reminder is due and an open Thock has not shown it, the plugin claims it and sends the notification, so reminders arrive with Thock closed too.

Tests: `node --test integrations/omarchy/thock-tasks/Model.test.mjs`.
