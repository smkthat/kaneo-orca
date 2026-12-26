---
title: "Contributing to Kaneo for Orca"
description: "Propose a change, test it and prepare a pull request."
status: active
version: "1.0.0"
date: "2026-12-26"
reason: "Document the branch, verification and review workflow for the Orca plugin."
tags: [orca, kaneo, reference]
---

# Contributing to Kaneo for Orca

Use English for issues, commits, pull requests, documentation and release
notes. A small fix can go straight to a PR. Discuss changes to permissions,
storage, architecture, message contents or workflows first. Describe the
affected user, expected result and a way to verify it. Use synthetic examples
and keep private URLs, credentials, real task data and raw logs out of public
reports.

## Branch workflow

Start a focused branch such as `fix/keep-task-selection` from `develop`.
For a dependent change, agree on the parent branch and target it in the PR.
Use English Conventional Commits such as
`fix(panel): restore focus when returning to the board`.

Use `.work/<full-branch-name>/` for optional branch notes safe to share.
Read inherited material and edit only your own folder. Keep private drafts
and local test evidence under the ignored `output/<full-branch-name>/`.
Keep credentials outside both locations. Before opening a PR into `develop`,
check the proposed file list. Leave branch notes and local evidence out of
the result and published links.

## Design the change

- Preserve read-only access to Kaneo. An agent uses its own connection to
  make changes. Keep network access, secrets and CLI calls in the worker.
  Validate external data before passing it to the panel.
- Keep changes focused. Document new or changed hand-written modules and
  functions in English. Explain contracts, side effects, ownership, failure
  and retry behavior where relevant. Leave upstream and generated code intact.
- Use the existing Kaneo components. Follow the
  [upstream update procedure](README.md#update-kaneo-components) for imports
  and preserve licenses and provenance.

## Verify the change

Run focused tests during development. Before refactoring, cover the existing
behavior and run the same tests afterward. Use the
[build and test commands](README.md#source-and-build) for the affected parts.

- **Documentation** — Check Markdown style, metadata, headings, links
  and matching instructions in both READMEs.
- **Panel** — Include the rebuilt `plugin/ui/` and licenses. Check keyboard
  focus, narrow layouts and failures in the browser.
- **Worker or protocol** — Run type checks, portable and worker tests.
  Cover denied access, partial responses and cancellation.
- **Chat or worktrees** — Check previews, recipients, project identity,
  lost receipts and recovery with synthetic data.
- **Distribution** — Inspect the ZIP, verify its SHA-256, validate the
  plugin and record the OS, Orca and Kaneo versions you tested.

Use disposable accounts and repositories for approved desktop checks.
Separate [CI coverage](README.md#test-coverage-and-limits) from results
observed on a real host. Report checks you could not run and explain why.

## Submit for review

Target `develop` for ordinary changes. Use the
[PR template](.github/PULL_REQUEST_TEMPLATE.md) to record the agreed scope,
checks, risks and recovery steps. Update the affected guides and add an
[Unreleased entry](CHANGELOG.md#unreleased) for visible changes. Request
independent review for substantial changes and resolve review comments.

Maintainers need explicit approval to merge. For a squash merge, review
the English Conventional Commit subject and body before merging, supply
both explicitly and check the published commit afterward. Report any
mismatch before changing history. Installation and release each require
separate approval.

## Related documents

- [README](README.md) is the entry point for installation and development.
- [Agent instructions](AGENTS.md) cover maintainer tasks and approval boundaries.
- [Changelog](CHANGELOG.md) lists changes by version.
