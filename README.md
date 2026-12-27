---
title: "Kaneo for Orca"
description: "Install the panel, browse Kaneo tasks and send instructions to an Orca agent."
status: draft
version: "0.20.0"
date: "2026-12-27"
reason: "Describe temporary filter suspension and warnings that persist after a successful link save."
tags: [orca, kaneo, reference]
---

# Kaneo for Orca

[English](README.md) · [Русский](README.ru.md)

Browse your Kaneo board in Orca Desktop, send a task to an open local chat
or create a Git worktree. **The plugin has read-only access to Kaneo.**
To edit a task, open it in Kaneo or ask an agent to make the change.
The agent looks up the task by ID or URL using its own MCP server, CLI,
SDK or another tool it can access.

This guide covers the [unreleased 0.4.0 candidate](CHANGELOG.md#unreleased).
The panel uses Russian labels. See the [verification limits](#test-coverage-and-limits)
and [manual checklist](#manual-acceptance) before testing an upgrade.

## Install or update

The manifest requires Orca Desktop 1.4.282 or later. Chat delivery also
requires `agent send`. The two target platforms are macOS and Linux.
Use `orca` on macOS and replace it with `orca-ide` on Linux throughout
this guide. For a custom installation, set `ORCA_CLI_COMMAND` in Orca's
environment to the executable path without arguments.

Compare the ZIP's SHA-256 with the checksum supplied for this candidate.
Extract it to a directory you can keep. From the directory containing
`plugin/`, inspect the manifest, content hash and requested permissions.

```bash
orca plugin inspect ./plugin --json
```

The trusted worker runs commands as your OS user. It stores connection
details and confirmed project links in `secrets:own`. It uses `storage:own`
for the theme, worktree links, switching preferences, pinned project,
hidden suggestions, saved views, favorites and recent tasks. Verify the
source before approving installation.

```bash
orca plugin install ./plugin --json
```

If Orca returns `approval_required`, review the permissions and run the
command it provides with the fingerprint of this build. Open the panel
after installation.

```bash
orca plugin open local.kaneo --panel kaneo --json
```

### Upgrade and rollback

For a folder installation, first unload any [development folder](#development-mode)
that overrides the installed copy. Back up the previous `plugin/` folder
before replacing it at its original path. Use the plugin key
from `orca plugin list --json` in the CLI examples if it differs from
`local.kaneo`. Copy the update into Orca and check its version and status.

```bash
orca plugin update local.kaneo --json
orca plugin list --json
```

Upgrading from 0.3.0 requires renewed approval. Review `workspace:read`
and the `workspace.changed` subscription for [project switching](#switch-projects-with-orca),
the status item and the two
[worktree commands](#open-tasks-from-a-worktree). Kaneo remains read-only.

- If update returns `approval_required`, the previous version remains
  installed. Check the requested access and fingerprint, then use the
  **update** command Orca provides. Request a fresh fingerprint if the
  build changes.
- If `needsReconsent` is true or the plugin is disabled, use
  `orca plugin enable local.kaneo --json` and review any approval prompt.
  Run `orca plugin list --json` again to verify the version and enabled state.

**Before rolling back to 0.3.0**, stop creating worktrees and launching
agents in every panel. Close the other panels, let in-flight requests
finish and keep creation paused throughout the rollback. Version 0.3.0
cannot read the recovery record or block a duplicate attempt.

1. [Check each pending creation](#create-a-worktree) in the remaining
   panel. Verify the worktree and any agent launch directly in Orca before
   clearing a warning. If a task is unavailable, restore access to its
   project and reopen the task. If that is impossible or the candidate
   cannot start, inspect worktrees and agent sessions in Orca and record
   the outcomes privately outside the plugin.
2. Disable the candidate with `orca plugin disable local.kaneo --json`.
   Check for any late results in Orca before restoring the old version.
   If an outcome is still unknown, keep creation and agent launches paused
   for that task. Do not retry until you can verify the outcome.
3. Restore the saved folder at the same path, repeat the update and enable
   steps, and verify the old version. Keep plugin storage intact.

Version 0.3.0 reads the original worktree records. Links removed in 0.4.0
can reappear, and new views and links saved only by the candidate are
unavailable. Check the tree and destination before using an old link.
Upgrading again with storage intact restores the candidate's changes.
Refresh each source board to [import older links](#manage-worktree-links).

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

### Filters and saved views

Choose **Задачи**, **Бэклог** or **Все**. Open **Фильтры** to filter by
status, assignee, priority, label and due date. A task can match any
selected value within a field and must match all selected fields.
Deadlines use local dates. Completed and archived tasks never count as
overdue. The default order uses priority within each column. Sort the
whole list by due date or task number instead if needed.

Use one quick filter at a time. Star a card to add it to **Избранное**.
**Недавние** lists the last 12 distinct cards you successfully opened
yourself, newest first. **С этим деревом** shows confirmed links to the
active local worktree. A failed import in another project does not clear
this filter on a verified board. While links are being checked or another
panel is creating a tree, the filter may pause. It resumes when the links
are available again. Losing the active tree or switching to a different
project clears the quick filter. The cross next to the icons clears only
the quick filter. You can still open a hidden task from another card.

Choose **Сохранить выборку** and enter a name. In **Управление выборками**,
rename or delete a view, set a default or remove it. On startup the panel
applies the default view or your last filters and clears search text.
If the initial read fails, your new search and filter edits survive
recovery. A changed query clears the saved view selection.
Selecting an inactive view restores all conditions, including search text
and the quick filter. Clicking the active view or its cross resets all
conditions.

The plugin stores views, favorites and history locally for each server,
account and project. Check the filter panel for unavailable values.
If another panel changed the settings first, check the latest values
before saving again.

## Link projects

**Настройки → Привязки проектов** lists saved pairs only. To add one,
select **Добавить привязку** (+), choose **Проект Kaneo** and **Проект Orca**
and select **Сохранить**. To edit a pair, select **Изменить** and choose
the Orca project again. To remove it, select **Удалить ручную привязку**.
The Orca picker lists Git projects from the local Orca environment.
The worker checks the project again before saving. For paired servers,
choose the project in the action form instead.

If another panel changes the list while you edit, review the refreshed
list before saving again. Your edits stay in the form.

When both project lists are complete, a unique exact name match can
prompt you to link the projects. A name alone never selects a destination
or replaces a saved ID. Choose one of the following actions in the panel.

- **Связать** saves the two IDs and keeps the current switching policy.
- **Не сейчас** hides this suggestion until Orca restarts.
- **Больше не предлагать** hides this pair across restarts. To restore it,
  select **Показать снова** under **Скрытые предложения привязки** in
  **Настройки → Привязки проектов**.

Chat and worktree forms can preselect a project only when a saved link
identifies one available destination. Choose manually for remote worktrees,
missing or stale links, or when several Kaneo projects share one Orca
project. If your chosen destination disappears, select another one
explicitly. A manual choice in a form leaves the saved pair intact.

Saving or removing a link closes the open action form. Reopen it to check
the new destination and branch. The panel retains the instruction and quote.

### Branch names

Leave **Шаблон ветки** empty to use the Kaneo integration. **Связать**
also leaves it empty. For a custom pattern, include exactly one `{id}`.
The `id` button moves it to the end of the pattern.

Copying a branch name and creating a worktree use the same order of precedence.

1. The saved manual pattern, such as `feature/{id}`.
2. The Kaneo integration pattern, if available and valid.
3. The fallback `task/{id}`, which gives `task/app-1` for `APP-1`.

## Switch projects with Orca

When you switch to a local Git worktree, the panel verifies the worktree,
repository and Orca project IDs before using a [saved link](#link-projects).
For folders, remote worktrees or an unverified match, select the Kaneo
project manually. Switching terminals in the same worktree has no effect.

In **Настройки → Привязки проектов**, set **Общий режим** for this Kaneo
server and account.

- **Спрашивать** (default) offers **Переключиться** to open the linked
  project or **Остаться** to keep the current one. The choice applies once.
  With **Запомнить для этого проекта** checked, **Переключиться** enables
  automatic switching and **Остаться** disables it without further prompts.
  The choice applies only to the proposed Kaneo project.
- **Переключать автоматически** opens the linked project without asking.
- **Оставаться в текущем проекте** keeps the current board open.

For an exception, choose **Проект для переключения** and set **Режим проекта**.
Choose **Наследовать общий режим** to remove the override. Changes save
immediately. A manual project selection lasts until the workspace changes.

Use **Закрепить проект** to keep a board open across workspace changes
and restarts. Select **Открепить проект** to resume the switching policy,
including when the pinned project becomes unavailable. Unpin the board
before following a relation to another project from the board. The
[worktree commands](#open-tasks-from-a-worktree) can open a card over the
pinned board without switching it. Workspace changes
leave open settings and action forms in place. Switching projects never
sends a message, starts an agent or creates a worktree.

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
task, the selected text and the chat's project again. If the connection or
task key changes, reopen the card before sending or creating a worktree.
When local worktree IDs have conflicting owners, the chat appears under
**Без проекта**. Verify the recipient manually. The full description,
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
Before creation the plugin reserves a local recovery record. If it cannot
save that record, creation does not start. If Orca confirms creation but
the link fails to save, check the existing worktree in Orca and link it
manually when storage is available. An unresolved worktree link blocks further
creation for this task across panels and restarts. If the tree is remote,
gone or missing an ID, check the outcome in Orca. Link the existing tree
when possible. Use **Я проверил связь** under **Рабочие деревья** to dismiss
the remaining warning. This action neither creates a tree nor adds a link.

This check requires access to the original task. If you lose that access,
the warning can persist and block search on affected trees. Restore access
and reopen the card to confirm the outcome. A private note outside the
plugin cannot clear its recovery record.

If saving the link succeeds but clearing the recovery record fails, the
warning and creation block remain. Verify the link in Orca. Once storage
is available, use **Я проверил связь** to clear the record.

Agent launch and message delivery can still be uncertain after linking.
Check the existing tree, agent and chat in Orca before trying again, even
if another panel allows creation.

## Manage worktree links

In **Рабочие деревья**, choose **Привязать дерево**, select an existing
local Git worktree and click **Привязать**. A task key in the branch is
only a hint. The plugin checks the host, project and worktree IDs again
when you save. Use the project and short ID to distinguish identical
branch names. Changing a project mapping leaves these links in place.

A task can have more than ten links. **Показать все** expands the first
three. In **Настройки → Привязки проектов**, set **Отображение рабочих
деревьев** to **Строки** or **Чипы**. **Статус неизвестен** means Orca
could not verify the tree. Unavailable entries stay in the list.

One worktree can serve several tasks, even across projects. Use the star
beside the worktree to make the current task primary. The star in the
card header controls favorites. To remove a link, click the cross and
choose **Подтвердить отвязку**. If one task remains, it becomes primary.
If several would remain after removing the primary, choose **Новая
основная задача** first. Cancelling leaves all links intact. Unlinking
only changes local data and works even when the tree is gone.

Links belong to the Kaneo server and account. Opening a full project board
imports available 0.3.0 records before filtering. The originals stay in
place for rollback. Refresh the board to retry an incomplete import. Choose
a primary for conflicting links after verifying the tree. Previously evicted
records cannot be restored. If local storage fills up during an update, the
last complete revision stays readable and creation is never repeated.

## Open tasks from a worktree

The Kaneo status item follows the active local Git worktree even when the
board is pinned to another project. It checks the primary task on startup
without loading the board. In `APP-7 +2`, the number counts additional
saved links. The list can show locally saved secondary keys or IDs until
you open a task, even if access to that task has changed. Each task is
checked again when opened.

- **Открыть основную задачу** opens the primary card.
- **Связанные задачи** or a click on the status item opens the list. Use
  the star to change the primary. With one link, both commands open the card.
- A plus means the worktree has no confirmed links. Search the full project
  by key or title. A matching branch key comes first, followed by recent
  tasks and favorites. Choose a task and click **Подтвердить привязку**.
  Escape cancels the choice. If prompted, [link the project](#link-projects)
  first.
- A warning means the plugin cannot verify the links or needs a primary.
  If the primary task is unavailable, use **Связанные задачи** to check
  the remaining links and choose a new primary. Links to inaccessible
  projects stay hidden. During a partial import you can still open known
  links. Refresh the source board to import older links. If no link is known
  for this tree, a successful import of the linked project allows manual
  search even with unidentified records or an incomplete import elsewhere.
  The warning remains because other links may exist. Check any pending
  creation for this tree first.

Use **Вернуться к доске** to return to the same selection, filters and open
form. When the same task already has an open form, **Вернуться к открытой
форме** takes you back to it. Navigation alone never sends a message or
creates a worktree. Neither command sets a default shortcut.

### If navigation fails

If the status item cannot update, use **Связанные задачи**. The worker
opens `local.kaneo` in an Orca Desktop workspace and waits for one panel
to confirm the request. If the key differs, the CLI is unavailable or
the panel does not respond, open Kaneo manually in Orca. Verify the active
tree and project, then find the task by key on its board. The plugin does
not replay the request after a restart.

If Kaneo is offline or access changes, a warning can replace the verified
key. A warning does not mean there are no links. Restore access and invoke
**Связанные задачи** again. If the tree or links changed during selection,
check the new list before confirming anything.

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

To package a build, run `python3 scripts/package.py`. The script writes
a ZIP containing `plugin/` and a separate SHA-256 checksum to `dist/`.
The archive contains the worker, manifest, panel and licenses.

### Development mode

In a disposable profile, `orca plugin dev load ./plugin --json` loads
the source folder and watches for edits. Review the approval request.
An approved development folder can run subsequent edits and overrides
an installed copy with the same key. Check the `isDev` flag in
`orca plugin list --json`. Use `orca plugin dev unload ./plugin --json`
from the same directory to remove the override. Recheck the installed
version and its approval before testing it separately.

### Test coverage and limits

Tests simulate 500 tasks including the archive, large responses, partial
failures and cancellation. The worker transfers the board and relations
in chunks up to 768 KiB. The same limit applies to worktree links and
primary task choices, including the list for the active worktree.
Each data set can use up to 16 chunks. Cursors
expire after 60 seconds. The panel reports an error if a limit is exceeded.

[CI](.github/workflows/check.yml) runs portable Node.js tests on macOS and
Linux. Linux also covers the build, licenses, browser scenarios and packaging.
The navigation changes were checked with the Orca 1.4.282 and 1.4.323
CLIs and automated tests. Worker-initiated panel opening is simulated.
Desktop acceptance of the 0.4.0 candidate is pending in both installed
and development modes. Upgrade, restart and rollback also await testing.

The 0.3.0 desktop checks ran on macOS with Orca 1.4.323. The Linux
container checks cover the build and tests. Desktop installation, chat
delivery and worktree creation on Linux still need verification.

The 0.3.0 worker was tested against Kaneo 2.50.0, 2.52.0 and 2.53.0 with
read-only keys. Checks covered the board, backlog, task details, relations
and comments. The Kaneo version in `vendor/` identifies the UI source.

### Manual acceptance

For a separately approved walkthrough, use a disposable Orca profile on
macOS. Link test projects A and B to separate local Git repositories.
Prepare a B worktree with one saved 0.3.0 link, two more B tasks and two
existing B worktrees without links.
Record the commit, ZIP SHA-256, OS, Orca and Kaneo versions, plugin key,
mode and result per step. Do not send messages or create worktrees.

1. [Upgrade](#upgrade-and-rollback) the installed 0.3.0 copy. Check
   approval and version, restart Orca and load B. Refresh the board and
   verify the imported link appears exactly once.
2. Open A manually. With **Спрашивать** enabled for B, switch to B's tree
   and choose **Остаться**. Switch away and back, then choose **Переключиться**.
   Leave **Запомнить для этого проекта** unchecked both times. The board
   should change to B only on the second attempt.
3. In B, save a default view with a status, a quick filter and search text.
   Restart Orca. A one-time switch does not replace the last manual choice.
   If A opens, confirm the switch to B again or select B manually. Check
   that B's filters return with empty search. Reselect the active view to
   reset it, then select it again to restore the text.
4. Reset the view and link the two other tasks to B's tree. Verify the
   primary key and `+2`. Start unlinking the primary and cancel. Check
   that all links remain. Repeat, choose a replacement and confirm.
   Expect the new key and `+1`.
5. Pin A and leave an unsent instruction in a form. With B's tree active,
   open **Связанные задачи** and a B card. **Вернуться к доске** should
   restore A, its filters, selection, scroll position, focus and form.
6. With the panel closed, invoke **Открыть основную задачу**. Expect one
   matching card. On an unlinked tree, click the plus, select a task and
   press Escape. Select it again and confirm. Verify one link. Repeat this
   step in [development mode](#development-mode) with the other unlinked
   tree. Record any [manual fallback](#if-navigation-fails) separately.
   Unload the development folder and verify that the installed copy is active.
7. With Kaneo offline, invoke the command and check that the old key is
   no longer shown as verified. Restore access and retry. Finally test
   [rollback](#upgrade-and-rollback) and verify the previous version and
   its original link after restart.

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
