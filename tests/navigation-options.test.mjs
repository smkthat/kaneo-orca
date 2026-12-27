import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chooseTask,
  currentChoice,
  navigationOptions,
} from "../panel/src/features/tasks/navigation-options.ts";

function task(number, changes = {}) {
  return Object.freeze({
    id: "t" + number, key: "APP-" + number, title: "Check build " + number, number,
    status: "open", statusName: "Open", bucket: "tasks", priority: "low",
    mine: false, assignee: "", labels: [], ...changes,
  });
}

function results(rows, options = {}) {
  return navigationOptions(rows, { branch: "", text: "", pinned: [], recent: [], ...options })
    .map(({ row, source }) => [row.id, source]);
}

test("promotes a complete branch key without confusing APP-1 with APP-10 or another project", () => {
  const rows = [task(1), task(10)];
  const options = { branch: "refs/heads/feat/app-10-fix" };
  assert.deepEqual(results(rows, options), [["t10", "branch"], ["t1", "other"]]);
  for (const branch of ["APP-100", "test/XAPP-1", "feat/APP-1a", "fix/MY-APP-10"]) {
    assert.deepEqual(results(rows, { branch }), [["t1", "other"], ["t10", "other"]], branch);
  }
  assert.deepEqual(results(rows, { branch: "APP-1" }), [["t1", "branch"], ["t10", "other"]]);
});

test("keeps punctuation inside the full project key when proposing a branch match", () => {
  const rows = [task(1), task(2, { key: "WEB_APP-1" }), task(3, { key: "WEB.APP-1" })];
  assert.deepEqual(results(rows, { branch: "fix/web_app-1-build" }), [
    ["t2", "branch"], ["t1", "other"], ["t3", "other"],
  ]);
  assert.deepEqual(results(rows, { branch: "WEB.APP-1" }), [
    ["t3", "branch"], ["t1", "other"], ["t2", "other"],
  ]);
});

test("deduplicates by task ID and ranks branch, visits, favorites, then board order", () => {
  const rows = Object.freeze([task(5), task(1), task(2), task(3), task(4), task(6), task(7), task(2)]);
  const options = {
    branch: "feature/APP-4",
    recent: Object.freeze(["missing", "t6", "t4", "t3", "t6"]),
    pinned: Object.freeze(["t3", "t7", "t2", "t7", "missing"]),
  };
  assert.deepEqual(results(rows, options), [
    ["t4", "branch"], ["t6", "recent"], ["t3", "recent"], ["t7", "pinned"],
    ["t2", "pinned"], ["t5", "other"], ["t1", "other"],
  ]);
});

test("searches the full board by literal key or title before ranking candidates", () => {
  const rows = Array.from({ length: 499 }, (_, i) => task(i + 1));
  rows.push(task(500, { status: "archived", bucket: "backlog", title: "Audit [parser]" }));
  const hints = { branch: "fix/APP-7", recent: ["t1"], pinned: ["t2"] };
  assert.deepEqual(results(rows, { ...hints, text: "  aPp-500 " }), [["t500", "other"]]);
  assert.deepEqual(results(rows, { ...hints, text: "[PARSER]" }), [["t500", "other"]]);
  assert.deepEqual(results(rows, { ...hints, text: "missing" }), []);
  assert.equal(results(rows, { ...hints, text: " " }).length, 500);
});

test("retains distinct tasks with identical titles and accepts a fallback ID as a key", () => {
  const rows = [task(1), task(2, { key: "t2", title: "Check build 1", number: null })];
  assert.deepEqual(results(rows, { text: "check" }), [["t1", "other"], ["t2", "other"]]);
  assert.deepEqual(results(rows, { text: "T2" }), [["t2", "other"]]);
});

test("keeps a confirmed candidate identifiable across reordering and unrelated refreshes", () => {
  const original = task(1);
  const choice = chooseTask(original, "project", "main");
  const refreshed = structuredClone(original);
  assert.equal(currentChoice(choice, [task(2), refreshed], "project", "main"), refreshed);
});

test("rejects a stale choice when the project, branch, identity or task data changes", () => {
  const original = task(1);
  const choice = chooseTask(original, "project", "main");
  assert.equal(currentChoice(choice, [original], "other", "main"), undefined);
  assert.equal(currentChoice(choice, [original], "project", "other"), undefined);
  assert.equal(currentChoice(choice, [], "project", "main"), undefined);
  for (const changes of [
    { id: "replacement" }, { key: "APP-2" }, { title: "Changed" }, { status: "closed" },
    { labels: ["changed"] },
  ]) {
    assert.equal(currentChoice(choice, [task(1, changes)], "project", "main"), undefined);
  }
});
