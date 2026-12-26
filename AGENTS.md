---
title: "Working on Kaneo for Orca"
description: "Instructions for agents and maintainers working on the Orca plugin."
status: active
version: "1.1.0"
date: "2026-12-26"
reason: "Separate English repository work from Russian tracker updates and align review practices with Wiki."
tags: [orca, kaneo, reference]
---

# Working on Kaneo for Orca

Read the nearest instructions, [contribution guide](CONTRIBUTING.md) and
[plugin guide](README.md) before editing. The maintainer remains responsible
for the change, including generated work.

## Language and tracking

Use English for repository documentation, new or updated code comments and
test descriptions, GitHub issues, Conventional Commits, PRs, CI labels and
release notes. Keep the [Russian README](README.ru.md) synchronized with the
[English README](README.md). Preserve localized product text and test fixtures.
Write private task titles, descriptions, acceptance criteria, comments and
handoffs in Russian.

For maintainer assignments, use the private `kaneo-orca` project (`KOR`)
in local Kaneo. Confirm the server, account, workspace and project first.
These commands show the active context, available columns and current tasks.

```bash
kaneo context
kaneo column list -p KOR
kaneo task list -p KOR --all --jq '.[] | [.ticketId, .status, .title]'
```

- Check the backlog, relations, acceptance criteria and latest comments before
  creating a task. The read-only product decisions are recorded in KOR-2.
  Use a parent task for a large change and subtasks for independently
  verifiable outcomes.
- Set active work to `in-progress`. Record progress, decisions, checks,
  blockers and remaining work in private comments. Move work awaiting review
  to `in-review`. Use `done` once the criteria and required reviews are met.
  Verify changes in the tracker and keep parent and child states consistent.
- The owner adopted the shared vocabulary for new KOR tasks on 2026-12-26.
  Use the Wiki
  [task label guide](https://github.com/smkthat/kaneo-wiki/blob/develop/docs/development/task-labels.md).
  The same guide is in `docs/development/task-labels.md` in a local Wiki
  checkout. Apply existing English types, areas and flags by scope. Keep
  research separate from implementation. Preserve unrelated labels, status,
  priority and links. Recheck labels when scope changes and at handoff.
  Leave older assignments, other projects and shared definitions unchanged
  unless the owner explicitly requests a separate change.
- Use the agent's own connection for tracker writes. Keep tracker details
  and private links out of public reports. Outside contributors can follow
  the contribution guide without access to the private tracker.

## Change boundaries

1. Inspect the branch and worktree. Preserve unrelated changes. Agree on
   acceptance checks, architecture, storage and changes to what goes to an
   agent before implementation. Follow the [branch workflow](CONTRIBUTING.md#branch-workflow).
2. Keep the Kaneo client read-only. The worker owns secrets, network access,
   CLI calls and validation. The panel uses the [typed protocol](plugin/src/protocol.ts).
   Keep the preview and outgoing content consistent. Check task and recipient
   identity again at delivery. An unknown outcome must never trigger a blind retry.
3. Reuse Kaneo components and design tokens. Follow the
   [upstream procedure](README.md#update-kaneo-components) for imported files.
   Rebuild and include `plugin/ui/` after panel changes. Preserve licenses.
4. Use synthetic data. Keep API keys, private addresses, task contents, chat
   messages and raw logs out of the repository, PRs and test evidence.
5. Follow the [verification guide](CONTRIBUTING.md#verify-the-change).
   Record passed, failed, skipped and unavailable checks separately. Distinguish
   simulated requests, desktop verification, installation and publication.
   Seek independent review for significant changes.
6. Confirm explicit authorization before installing into a working profile,
   sending a message, creating a real worktree, pushing, merging or releasing.
   Treat each operation separately. Never rewrite history or discard user work
   without explicit approval.

## Related documents

- [README](README.md) covers setup, build commands and compatibility.
- [Contributing](CONTRIBUTING.md) covers development and review.
- [Changelog](CHANGELOG.md#unreleased) records pending user-visible changes.
