---
title: "Kaneo for Orca changelog"
description: "User-visible changes to the Kaneo plugin for Orca."
status: active
version: "1.12.0"
date: "2026-12-27"
reason: "Record automatic recovery of the tree filter after a temporary interruption."
tags: [orca, kaneo, reference]
---

# Kaneo for Orca changelog

This changelog lists user-visible changes, newest first.

<!--
Group Conventional Commits by release. Use one entry per PR or a commit
link for a direct change. Preserve the subject scope where present.
Keep only populated sections in this order.

BREAKING CHANGES, Features (feat), Bug Fixes (fix), Performance Improvements
(perf), Reverts (revert), Code Refactoring (refactor), Documentation (docs),
Credits. Skip test, build, ci, chore and style entries. Credit human PR
authors. Link the release heading to a tag comparison when tags exist.
-->

## Unreleased

The 0.4.0 candidate requires [renewed approval](README.md#upgrade-and-rollback)
when upgrading from 0.3.0. Keep the previous folder for rollback.
[Desktop acceptance](README.md#manual-acceptance) is pending for both
the installed plugin and development mode.

### Features

- **worktrees** — [Open linked tasks](README.md#open-tasks-from-a-worktree)
  from the active tree, choose a primary task or confirm a new link.
  [#7](https://github.com/smkthat/kaneo-orca/pull/7)
- **panel** — [Save views](README.md#filters-and-saved-views) and filter tasks
  by favorites, recent visits or the active worktree.
  [#6](https://github.com/smkthat/kaneo-orca/pull/6)
- **worktrees** — [Link tasks across projects](README.md#manage-worktree-links)
  and import worktree links from 0.3.0 without the ten-tree limit.
  [#5](https://github.com/smkthat/kaneo-orca/pull/5)
- **panel** — [Follow a verified workspace](README.md#switch-projects-with-orca)
  or pin the current project. Confirm suggested links before using them in
  forms. Branch patterns are optional.
  [#4](https://github.com/smkthat/kaneo-orca/pull/4)
- Preview the task key, link, optional quote and instruction before sending.
  Drafts survive switching between task cards.
- See worktrees created from a task and check whether they are still available.

### Bug Fixes

- **plugin** — Reject stale previews and [check pending worktrees](README.md#create-a-worktree)
  before retrying. Keep known links available during imports, refresh task
  keys and retain accepted navigation and open link edits. Restore filters
  after read failures without losing new input. Keep the active tree filter
  on a verified board during incomplete imports elsewhere and restore it
  after temporary interruptions.
  [#9](https://github.com/smkthat/kaneo-orca/pull/9)
- Place search to the left of the My Tasks filter in the task list toolbar.
- Let task labels use available row space when the title is short or the
  task has no due date.
- Require an explicit project choice when the Kaneo project list is
  incomplete and no saved link applies. Refresh destinations after link edits.
- Keep an undelivered prompt available when you return to a task while
  Orca is still creating its worktree.
- Find the lowercase `clsx` license when building on a case-sensitive
  filesystem, including Linux.
- Show short local branch names in worktree confirmations and reopened
  task cards, including links saved by earlier builds.
- Restore worktree creation from Kaneo tasks. Show the actual branch,
  agent launch result and delivery receipt for the first message.
- Use the same branch pattern for copying and creation. If a manual link
  becomes unavailable, require explicit project selection.
- Refresh the status after a task moves. Report partial failures when
  loading labels, discussions or individual workspaces.

### Performance Improvements

- Load the board in pages of 100 tasks, send large responses to the panel
  in chunks and cancel the previous request when switching projects.

## 0.2.0 (2026-12-12)

### Features

- **orca** — Show subtasks, relations, comments and activity in the card.
  Add task switching and a copy menu to the header. [b31637d][b31637d]
- **orca** — Bring the list closer to Kaneo with task and backlog tabs,
  expandable search, an assignee filter and a theme switcher in the footer.
  [dd45620][dd45620]
- **orca** — Add a React panel built with Kaneo components, project links,
  branch patterns, chat delivery and worktree creation. [b3eeeac][b3eeeac]

### Bug Fixes

- **orca** — Fix clipped badges, compact the task menu, restore focus on
  return to the list and allow retrying failed loads in forms. [9e90075][9e90075]

## Related documents

- [README](README.md) covers installation, features and builds.
- [Contributing](CONTRIBUTING.md) explains when to add an entry.

[b31637d]: https://github.com/smkthat/kaneo-orca/commit/b31637dc7427800b16baab837a16fe84a13fcb61
[dd45620]: https://github.com/smkthat/kaneo-orca/commit/dd45620eafc5d5360018e56d158e0eed54a1fd46
[b3eeeac]: https://github.com/smkthat/kaneo-orca/commit/b3eeeace8d7c984ad2ded20d96bd03d39552fe5c
[9e90075]: https://github.com/smkthat/kaneo-orca/commit/9e90075773d4c8fe9a8526ec61690ef92793df65
