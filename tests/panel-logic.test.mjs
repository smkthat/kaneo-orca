import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveLink, taskBranch } from "../panel/src/features/settings/project-links.ts";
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

test("require a complete catalog and a unique match on both sides for automatic links", () => {
  const project = { id: "p", name: "Панель" };
  const repo = { id: "repo", label: project.name };
  const link = { kaneoId: "p", orcaId: "removed", pattern: "task/{id}" };
  const catalog = { projects: [project] };
  const partial = { ...catalog, warning: "Workspace unavailable" };
  const duplicate = { projects: [project, { ...project, id: "p2" }] };
  assert.equal(resolveLink("p", catalog, [repo], []).orcaId, "repo");
  assert.equal(resolveLink("p", catalog, [repo], [link]), link);
  assert.equal(resolveLink("p", catalog, [{ ...repo, label: "Другой" }], []), null);
  assert.equal(resolveLink("p", duplicate, [repo], []), null);
  assert.equal(resolveLink("p", catalog, [repo, { ...repo, id: "repo2" }], []), null);
  assert.equal(resolveLink("p", partial, [repo], []), null);
  assert.equal(resolveLink("p", partial, [repo], [link]), link);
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
