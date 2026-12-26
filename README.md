---
title: "Kaneo for Orca"
description: "Install the panel, browse Kaneo tasks and send instructions to an Orca agent."
status: draft
version: "0.10.1"
date: "2026-12-26"
reason: "Explain project selection when a workspace is unavailable or a saved link changes."
tags: [orca, kaneo, reference]
---

# Kaneo for Orca

[English](README.md) · [Русский](README.ru.md)

Browse your Kaneo board in Orca Desktop, send a task to an open local chat
or create a Git worktree. **The plugin has read-only access to Kaneo.**
To edit a task, open it in Kaneo or ask an agent to make the change.
The agent looks up the task by ID or URL using its own MCP server, CLI,
SDK or another tool it can access.

The panel currently uses Russian labels. This guide includes the labels
you need to find the controls.

## Install or update

The manifest requires Orca Desktop 1.4.282 or later. Chat delivery also
requires `agent send`. The two target platforms are macOS and Linux.
Use `orca` on macOS and replace it with `orca-ide` on Linux throughout
this guide. For a custom installation, set `ORCA_CLI_COMMAND` in Orca's
environment to the executable path without arguments.

Extract the ZIP to a directory you can keep. From the directory containing
`plugin/`, inspect the manifest, content hash and requested permissions.

```bash
orca plugin inspect ./plugin --json
```

The trusted worker runs commands as your OS user. It stores connection
details and manual project links in `secrets:own`, and theme preferences
and worktree links in `storage:own`. Verify the source of the build
before approving installation.

```bash
orca plugin install ./plugin --json
```

If Orca returns `approval_required`, review the permissions and run the
command it provides with the fingerprint of this build. Open the panel
after installation.

```bash
orca plugin open local.kaneo --panel kaneo --json
```

To update a folder installation, keep a separate copy of the old folder
for rollback. Replace the entire `plugin/` directory at its original path
with the new version. Copy the update into Orca and check the installed version.

```bash
orca plugin update local.kaneo --json
orca plugin list --json
```

If `needsReconsent` is `true`, run `orca plugin enable local.kaneo --json`.
Review the permissions and the new fingerprint before following Orca's
approval instructions. Run `orca plugin list --json` again to verify that
the plugin is enabled.

To pause the plugin, run `orca plugin disable local.kaneo --json`.
If the list shows a different plugin key, use it in place of `local.kaneo`.

## Connect to Kaneo

Create a dedicated API key under **Settings → Account → Developer**
(`/dashboard/settings/account/developer`). Where scoped permissions are
available, grant read access to `workspace`, `project`, `task` and `label`.
A successful connection check confirms the account. Project and label
visibility depends on the permissions granted.

In the panel settings, enter the web and API addresses. They often share
the same origin, such as `https://kaneo.example.org`. Separate addresses
are supported. The API URL may end in `/api`. HTTP is limited to loopback.

Orca stores the API key in Secrets. **Отключить аккаунт** disconnects the
account and clears drafts. Project links and theme preferences stay available
for the same account on this server. Revoke the key in Kaneo if needed.

## Browse tasks

Search by task key or title in the current tab. The user icon filters
the list to tasks assigned to you. **Бэклог** includes planned and archived
tasks. Opening a task refreshes its details, relations and activity.
The list also reflects the refreshed status.

Select the task key in the header to switch tasks. Use **…** to copy the
key, title or Markdown. The arrow opens the task in Kaneo. If some requests
fail, the panel still shows the data it can load. On servers without
project-wide task relations, the list stays flat.

## Link projects

Open **Настройки → Привязки проектов** to map a Kaneo project to one
Orca project. The `auto` badge means the name is unique in both lists.
If some Kaneo workspaces fail to load, only saved links apply. Select the
project explicitly if the saved link is missing or unavailable.
Saving or removing a link closes the open action form. Reopen it to check
the new destination and branch. The panel retains the instruction and quote.
In the link editor, the `id` button moves `{id}` to the end of the pattern.

Copying a branch name and creating a worktree use the same order of precedence.

1. The saved manual pattern, such as `feature/{id}`.
2. The Kaneo integration pattern, if available and valid.
3. The fallback `task/{id}`, which gives `task/app-1` for `APP-1`.

## Send instructions to a chat

Orca Desktop 1.4.323 may omit empty chats from the list. If the intended
chat is missing, reopen the form after the chat has its first message.

Select **Отправить в чат**, choose an open local chat, enter the instruction
and review the recipient and preview. To quote the description, select
**Выбрать фрагмент**, highlight the text and choose **Добавить выделенное**.
A message without a quote looks like this.

```text
Kaneo APP-1
https://kaneo.example.org/dashboard/workspace/w/project/p/task/t123

Review the latest comments and suggest a plan.
```

Only **Отправить** sends the message. Before sending, the worker checks the
task, the selected text and the chat's project again. The full description,
comments and API key stay out of the automatic message. Message text passes
through local CLI arguments. Keep secrets out of it.

The panel keeps drafts in memory for each task and form while you switch
between cards. Cancelling, confirmed delivery or a connection change clears
the draft. The limits are 4,000 characters for a chat instruction, 4,000
for the quote and 8,000 for the initial worktree instruction.

## Create a worktree

Select **Создать рабочее дерево**. Check the environment, project, host
and name. Expand **Дополнительно** to edit the branch, choose a parent
worktree, add a note or change setup options. An empty base branch uses
the project default. Clear the new branch field to let Orca choose it.
By default, the agent and setup script stay off.

**Связанная задача или PR** accepts links supported by Orca and Jira keys.
GitHub issues also accept the short form `#123`. To include the Kaneo
task key and link in the initial agent message, select **Передать номер
и ссылку на задачу**. You can then quote a passage and preview the message.

After creation, the panel shows the actual branch, how the agent started
and whether Orca accepted the message. Local branches appear as short names
such as `feature/app-1` even if Orca returns `refs/heads/feature/app-1`.
Reopening the task checks up to ten
recently created worktrees by ID. Links are scoped to the server, account,
project and task. When Orca returns an incomplete list, a missing entry
shows **Статус неизвестен**.

## Recover an unconfirmed action

For a chat or a worktree without an agent, the plugin can look up the
previous result once using the original request ID and arguments.
It never retries an agent launch automatically. If the worktree exists
but delivery is unconfirmed, the text stays in the task card. Check the
agent first. If needed, copy the instructions into the existing worktree
and choose **Убрать черновик**.

If a receipt is lost, check whether the message or worktree already exists.
Confirm that check in the form before trying again. A receipt means Orca
accepted or queued the message. Check the chat for the agent's result.

## Appearance

The panel uses components, colors and the Geist and Geist Mono fonts from
Kaneo 2.52.0. Use the moon or sun in the footer for dark or light mode,
or the monitor to follow the system. Dark mode is the default. Orca stores
the choice per account and Kaneo API address. Kaneo's web theme lives
in the browser and is unavailable through the server API.

## Source and build

- [vendor/kaneo/](vendor/kaneo/) holds selected components, styles, the logo
  and license. [upstream.json](vendor/kaneo/upstream.json) records the source
  version, commit and file hashes.
- [panel/src/](panel/src/) contains the screens, forms, Orca bridge and theme
  logic. Vite+ and React Compiler build the panel into `plugin/ui/`.
- [plugin/](plugin/) contains the manifest, worker, built panel and licenses.
  The worker handles Kaneo requests, chat delivery and worktree creation.

Orca loads the ready-to-use `plugin/` folder without installing dependencies.
To build from source, use Node.js `^24.15.0 || >=26.0.0` and pnpm 12.18.0.
From the repository root, install locked dependencies, check the imported
files, lint the source, build the panel and run the portable tests.

```bash
pnpm install --frozen-lockfile
node scripts/check-upstream.mjs
pnpm run lint
pnpm run build
pnpm run test:portable
```

The build replaces the generated files in `plugin/ui/` and copies licenses.
Use `pnpm dev` to rebuild on changes. With Google Chrome installed, test the
built panel using local files, synthetic data and a simulated Orca bridge.

```bash
pnpm run test:panel
```

On a machine with Orca, generate host types, check TypeScript for the panel
and worker, run the worker tests and validate the plugin. On Linux, replace
the last two commands with `orca-ide plugin test ./plugin --json` and
`orca-ide plugin check ./plugin --json`, respectively.

```bash
orca plugin types ./plugin --json
pnpm run typecheck
pnpm test
pnpm check
```

To load the source folder in development mode, run
`orca plugin dev load ./plugin --json`. To package a build, run
`python3 scripts/package.py`. The script writes a ZIP containing
`plugin/` and a separate SHA-256 checksum to `dist/`. The archive contains
the worker, manifest, panel and licenses.

### Test coverage and limits

Tests simulate 500 tasks including the archive, large responses, partial
failures and cancellation. The worker transfers the board and relations
in chunks up to 768 KiB. Each data set can use up to 16 chunks. Cursors
expire after 60 seconds. The panel reports an error if a limit is exceeded.

[CI](.github/workflows/check.yml) runs portable Node.js tests on macOS and
Linux. Linux also covers the build, licenses, browser scenarios and packaging.
The 0.3.0 desktop checks ran on macOS with Orca 1.4.323. The Linux
container checks cover the build and tests. Desktop installation, chat
delivery and worktree creation on Linux still need verification.

The 0.3.0 worker was tested against Kaneo 2.50.0, 2.52.0 and 2.53.0 with
read-only keys. Checks covered the board, backlog, task details, relations
and comments. The Kaneo version in `vendor/` identifies the UI source.

### Update Kaneo components

Fetch the release tag in a Kaneo checkout, review changes to imported files
and update `tag` and `commit` in `vendor/kaneo/upstream.json`. From the
plugin repository root, run `node scripts/sync-kaneo.mjs ../kaneo-upstream`.
The script copies only the listed files from the pinned Git commit and
recalculates their hashes. Compare dependencies with the release lockfile,
then rebuild and run the checks. The theme selector in `vite.config.ts`
adapts Kaneo styles to the isolated panel.

## Related documents

- [Contributing](CONTRIBUTING.md) covers branches, checks and review.
- [Agent instructions](AGENTS.md) cover project rules and approval boundaries.
- [Changelog](CHANGELOG.md) lists changes by version.
- [Plugin manifest](plugin/orca-plugin.json) declares permissions and entry points.
- [Panel protocol](plugin/src/protocol.ts) defines requests to the worker.
- [Orca plugin SDK](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-host-api.md)
  describes the host interface.
- [Kaneo 2.52.0](https://github.com/usekaneo/kaneo/tree/v2.52.0)
  supplies the upstream components.
