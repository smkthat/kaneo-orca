import assert from "node:assert/strict";
import { test } from "node:test";
import {
  linkDraft,
  projectChoices,
  projectMode,
  refreshChatTarget,
  resolveTarget,
  taskBranch,
} from "../panel/src/features/settings/project-links.ts";
import { topLevelRows } from "../panel/src/features/tasks/top-level-rows.ts";
import { readBoard, readRelations } from "../panel/src/integration/orca/board.ts";
import { createBoardPages } from "../plugin/src/board-pages.ts";
import { taskMessage } from "../plugin/src/task-message.ts";

test("единое имя учитывает приоритет, кириллицу, недоступный шаблон и номер", () => {
  const task = { key: "APP-1", number: 1, title: "Только кириллица" };
  const branch = (pattern, manual) => taskBranch(task, "APP", { pattern, manual });
  assert.equal(branch("feat/{slug}-{number}", "fix/{id}"), "fix/app-1");
  assert.equal(branch("feat/{slug}-{number}"), "feat/app-1");
  assert.equal(branch("{slug}-{number}"), "app-1");
  assert.equal(branch(""), "task/app-1");
  assert.equal(branch("../{number}"), "task/app-1");
  assert.equal(branch("feat/{title}"), "task/app-1");
  assert.equal(branch("release/{missing}-{number}"), "task/app-1");
  assert.equal(
    taskBranch({ ...task, title: "Fix UI" }, "APP", { pattern: "{slug}-{number}" }),
    "app-1-fix-ui",
  );
  assert.equal(
    taskBranch({ ...task, number: null, key: "a_92" }, "APP", { pattern: "{slug}-{number}" }),
    "task/a-92",
  );
});

const link = { kaneoId: "p", orcaId: "repo", pattern: "" };
const repo = { id: "repo", label: "Service" };
const other = { id: "other", label: "Service" };

test("prefills only a unique confirmed ID and never substitutes a matching name", () => {
  assert.equal(resolveTarget("p", [], [repo]), "");
  assert.equal(resolveTarget("p", [link], [other]), "");
  assert.equal(resolveTarget("p", [link], [other, { ...repo, label: "Renamed" }]), "repo");
  assert.equal(resolveTarget("q", [link], [repo]), "");
  const ambiguous = [link, { ...link, kaneoId: "q" }];
  assert.equal(resolveTarget("p", ambiguous, [repo]), "");
  assert.equal(resolveTarget("p", ambiguous, [repo], "repo"), "repo");
  assert.equal(resolveTarget("p", [link, { ...link, orcaId: "other" }], [repo, other]), "");
  const unassigned = { id: "workspace:unassigned", label: "Unassigned" };
  assert.equal(resolveTarget("p", [{ ...link, orcaId: unassigned.id }], [unassigned]), "");
});

test("editing requires a new Orca choice and never inserts a default branch override", () => {
  const saved = { ...link, pattern: "review/{id}" };
  assert.deepEqual(linkDraft("p", [saved]), { ...saved, orcaId: "" });
  assert.deepEqual(linkDraft("p", [link]), { ...link, orcaId: "" });
  assert.deepEqual(linkDraft("new", [saved]), { kaneoId: "new", orcaId: "", pattern: "" });
  assert.equal(saved.orcaId, "repo");
});

test("duplicate display names reveal the IDs without changing chat membership", () => {
  const chats = [{ id: "chat", label: "Review" }];
  const unique = { id: "docs", label: "Docs", chats: [] };
  assert.deepEqual(projectChoices([{ ...repo, chats }, { ...other, chats: [] }, unique]), [
    { ...repo, chats, label: "Service · repo" },
    { ...other, chats: [], label: "Service · other" },
    unique,
  ]);
});

test("a missing or cleared manual target never falls back to the linked project", () => {
  assert.equal(resolveTarget("p", [link], [repo, other], "other"), "other");
  assert.equal(resolveTarget("p", [link], [repo], "other"), "");
  assert.equal(resolveTarget("p", [link], [repo], ""), "");
});

test("refresh keeps a chat only within its original project and never retargets a draft", () => {
  const chats = [{ id: "chat", label: "Review" }];
  const groups = [{ ...repo, chats }, { ...other, chats }];
  const saved = refreshChatTarget("p", [link], groups);
  assert.deepEqual(saved, { project: "repo", chatId: "", manual: false });
  const manual = { project: "other", chatId: "chat", manual: true };
  assert.deepEqual(refreshChatTarget("p", [link], groups, manual), manual);
  const missing = refreshChatTarget("p", [link], [groups[0]], manual);
  assert.equal(missing.project, "");
  assert.equal(missing.chatId, "");
  assert.deepEqual(refreshChatTarget("p", [link], groups, missing), missing);
  const renamed = { ...other, chats: [{ id: "new", label: "Review" }] };
  const moved = refreshChatTarget("p", [link], [groups[0], renamed], manual);
  assert.deepEqual(moved, { ...manual, chatId: "" });
  const remapped = refreshChatTarget("p", [{ ...link, orcaId: "other" }], groups, {
    ...saved, chatId: "chat",
  });
  assert.equal(remapped.project, "");
  assert.equal(remapped.chatId, "");
});

test("project mode distinguishes inheritance from an explicit choice equal to the default", () => {
  const overrides = { p: "ask", q: "follow", r: "stay" };
  assert.equal(projectMode(overrides, "p"), "ask");
  assert.equal(projectMode(overrides, "q"), "follow");
  assert.equal(projectMode(overrides, "r"), "stay");
  assert.equal(projectMode(overrides, "missing"), "inherit");
  assert.equal(projectMode(overrides, "constructor"), "inherit");
});

test("an ID-only link preserves integration patterns and the default fallback", () => {
  const task = { key: "APP-7", number: 7, title: "" };
  const branch = (pattern) => taskBranch(task, "APP", { pattern, manual: link.pattern });
  assert.equal(branch("feature/{number}"), "feature/7");
  assert.equal(branch(""), "task/app-7");
});

test("связанная, потерянная и циклическая подзадачи остаются доступны", () => {
  const rows = ["a", "b", "c", "d", "e", "f"].map((id) => ({ id, isSubtask: id !== "a" }));
  const edges = [
    ["a", "b"],
    ["b", "c"],
    ["x", "d"],
    ["e", "f"],
    ["f", "e"],
  ].map(([sourceTaskId, targetTaskId]) => ({
    sourceTaskId,
    targetTaskId,
    relationType: "subtask",
  }));
  assert.deepEqual(
    topLevelRows(rows, edges).map((row) => row.id),
    ["a", "d", "e", "f"],
  );
  assert.deepEqual(topLevelRows(rows, []), rows);
});

test("предпросмотр оставляет только ключ, URL, выделенный фрагмент и поручение", () => {
  const task = {
    key: "APP-3",
    url: "https://demo.invalid/t",
    title: "Скрыто",
    description: "Длинное описание".repeat(9000),
  };
  assert.equal(taskMessage(task, "  Сделай  "), "Kaneo APP-3\nhttps://demo.invalid/t\n\nСделай");
  assert.equal(
    taskMessage(task, "Проверь", "a\r\nb"),
    "Kaneo APP-3\nhttps://demo.invalid/t\n\nФрагмент описания\n> a\n> b\n\nПроверь",
  );
});

test("передача через мост сохраняет все 500 задач и 10000 связей и прерывается по сигналу", async (t) => {
  const board = {
    columns: [{ id: "todo" }],
    includeSubtasks: false,
    tasks: Array.from({ length: 500 }, (_, i) => ({ id: i, title: "Заголовок".repeat(280) })),
  };
  const links = {
    relations: Array.from({ length: 10000 }, (_, i) => ({
      sourceTaskId: "p-" + i,
      targetTaskId: "child-" + i,
      relationType: "subtask",
    })),
  };
  const pages = createBoardPages();
  const calls = { tasks: 0, taskRelations: 0 };
  const signal = new AbortController().signal;
  t.after(() => {
    delete globalThis.window;
    pages.clear();
  });
  globalThis.window = {
    orca: {
      plugin: {
        request: async (method, { projectId, cursor }, options) => {
          assert.equal(options.signal, signal);
          const page = pages[method](projectId, cursor ?? (method === "tasks" ? board : links));
          calls[method]++;
          const json = JSON.stringify(page);
          assert.ok(Buffer.byteLength(json) <= 768 * 1024);
          return JSON.parse(json);
        },
      },
    },
  };
  assert.deepEqual(await readBoard("p", signal), board);
  assert.deepEqual(await readRelations("p", signal), links);
  assert.ok(calls.tasks > 1 && calls.taskRelations > 1);
  await assert.rejects(readBoard("p", AbortSignal.abort()), { name: "AbortError" });
  globalThis.window.orca.plugin.request = async () => ({ relations: [], cursor: "repeat" });
  await assert.rejects(readRelations("p", signal), /повторную/);
});
