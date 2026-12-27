import assert from "node:assert/strict";
import { test } from "node:test";
import { filterTasks } from "../panel/src/features/tasks/task-filters.ts";
import { defaultQuery } from "../plugin/src/board-query.ts";

const now = new Date(2026, 2, 7, 15, 30);
const context = {
  columns: [
    { id: "open", name: "Open", isFinal: false, position: 0, icon: null },
    { id: "shipped", name: "Released", isFinal: true, position: 1, icon: null },
  ],
  pinned: [],
  recent: [],
  activeTree: null,
  now,
};
const label = { id: "api", name: "Service", color: "#123456" };

function row(number, changes = {}) {
  return {
    id: String(number), number, key: "APP-" + number, title: "Check request",
    bucket: "tasks", status: "open", statusName: "Open", priority: "medium",
    assigneeId: null, assignee: "", mine: false, labels: [], labelDetails: [],
    ...changes,
  };
}

function ids(rows, query = {}, extra = {}) {
  return filterTasks(rows, { ...defaultQuery(), ...query }, { ...context, ...extra }).map((task) => task.id);
}

test("intersects filters across a full board and accepts alternatives within a facet", () => {
  const rows = Array.from({ length: 500 }, (_, i) => row(i + 1, {
    bucket: i % 2 ? "backlog" : "tasks",
    status: i % 2 ? "planned" : "open",
    assigneeId: i % 3 ? "other" : "owner",
    mine: i % 5 === 0,
    labelDetails: i % 7 ? [] : [label],
    priority: i % 4 ? "low" : "high",
  }));
  const query = {
    scope: "all", text: "  cHEck ", mine: true, statuses: ["open", "planned"],
    priorities: ["high", "low"], assigneeIds: ["owner"], labelIds: ["missing", "api"],
    sort: "number",
  };
  assert.deepEqual(ids(rows, query), ["1", "106", "211", "316", "421"]);
  assert.deepEqual(ids(rows, { ...query, scope: "backlog" }), ["106", "316"]);
  assert.deepEqual(ids(rows, { ...query, statuses: ["open"] }), ["1", "211", "421"]);
  assert.deepEqual(ids(rows, { ...query, priorities: ["high"] }), ["1", "421"]);
  assert.deepEqual(ids(rows, { ...query, text: "app-316" }), ["316"]);
  assert.deepEqual(ids(rows, { ...query, text: "app-500" }), []);
  assert.deepEqual(ids([], query), []);
});

test("uses assignee IDs after same-name changes and keeps unassigned distinct from mine", () => {
  const owner = row(1, { assigneeId: "a", assignee: "Sam", mine: true });
  const rows = [owner, row(2), row(3, { assigneeId: "b", assignee: "Sam" })];
  assert.deepEqual(ids(rows, { assigneeIds: ["a"] }), ["1"]);
  assert.deepEqual(ids(rows, { assigneeIds: [""] }), ["2"]);
  const unknown = row(4, { assigned: true, assigneeId: undefined, assignee: "Sam" });
  assert.deepEqual(ids([unknown], { assigneeIds: ["", "a"] }), []);
  assert.deepEqual(ids(rows, { mine: true, assigneeIds: ["", "b"] }), []);
  rows[0] = { ...owner, assigneeId: "b", mine: false };
  assert.deepEqual(ids(rows, { assigneeIds: ["a"] }), []);
  assert.deepEqual(ids(rows, { assigneeIds: ["b"] }), ["1", "3"]);
});

test("matches label IDs after label-only changes and never infers denied labels by name", () => {
  const task = row(1, { labels: [label.name], labelDetails: [label] });
  const query = { labelIds: [label.id] };
  assert.deepEqual(ids([task], query), ["1"]);
  const changed = { ...task, labelDetails: [{ ...label, id: "other" }] };
  const denied = { ...task, labelsUnavailable: true, labelDetails: undefined };
  assert.deepEqual(ids([changed, denied], query), []);
  assert.deepEqual(ids([{ ...task, labelsUnavailable: true }], query), ["1"]);
  assert.deepEqual(ids([denied]), ["1"]);
});

test("compares local calendar days across midnight and daylight saving changes", () => {
  const date = (day, hour = 0, minute = 0) => new Date(2026, 2, day, hour, minute).toISOString();
  const rows = [
    date(6, 23, 59), date(7), date(7, 23, 59), date(8), date(8, 23, 59),
    date(9), date(13, 23, 59), date(14), null, "2026-03-07",
  ].map((dueDate, index) => row(index, { dueDate }));
  assert.deepEqual(ids(rows, { due: "overdue" }), ["0"]);
  assert.deepEqual(ids(rows, { due: "today" }), ["1", "2", "9"]);
  assert.deepEqual(ids(rows, { due: "tomorrow" }), ["3", "4"]);
  assert.deepEqual(ids(rows, { due: "next7days" }), ["1", "2", "3", "4", "5", "6", "9"]);
  assert.deepEqual(ids(rows, { due: "none" }), ["8"]);
  assert.equal(now.getHours(), 15);
});

test("excludes final and archived tasks from overdue only and keeps planned tasks eligible", () => {
  const dueDate = "2026-03-01";
  const rows = [
    row(1, { dueDate, status: "shipped" }),
    row(2, { dueDate, status: "archived", bucket: "backlog" }),
    row(3, { dueDate, status: "planned", bucket: "backlog" }),
  ];
  assert.deepEqual(ids(rows, { scope: "all", due: "overdue" }), ["3"]);
  assert.deepEqual(ids(rows, { scope: "backlog", statuses: ["archived"] }), ["2"]);
  assert.deepEqual(ids(rows), ["1"]);
});

test("sorts numeric task numbers and dates stably with missing values last without mutating rows", () => {
  const rows = Object.freeze([
    row(9, { number: null, priority: "no-priority" }),
    row(10, { priority: "urgent", dueDate: "2026-03-04" }),
    row(3, { number: undefined, priority: "low", dueDate: "2026-03-02" }),
    row(2, { priority: "high", dueDate: "2026-03-04" }),
    row(4, { dueDate: null }),
  ].map(Object.freeze));
  assert.deepEqual(ids(rows, { sort: "number" }), ["2", "4", "10", "9", "3"]);
  assert.deepEqual(ids(rows, { sort: "dueDate" }), ["3", "10", "2", "9", "4"]);
  assert.deepEqual(ids(rows), ["10", "2", "4", "3", "9"]);
});

test("quick filters intersect ordinary conditions and recent visit order takes precedence", () => {
  const rows = [row(1), row(2, { mine: true }), row(3, { mine: true })];
  const extra = { pinned: ["1", "2"], recent: ["3", "gone", "1", "2"], activeTree: ["1", "3"] };
  const query = { mine: true, sort: "number" };
  assert.deepEqual(ids(rows, { ...query, quick: "pinned" }, extra), ["2"]);
  assert.deepEqual(ids(rows, { ...query, quick: "recent" }, extra), ["3", "2"]);
  assert.deepEqual(ids(rows, { ...query, quick: "activeTree" }, extra), ["3"]);
  assert.deepEqual(ids(rows, { ...query, quick: "activeTree" }, { activeTree: [] }), []);
  assert.deepEqual(ids(rows, { ...query, quick: "activeTree" }, { activeTree: null }), ["2", "3"]);
  assert.deepEqual(ids(rows, query, extra), ["2", "3"]);
});

test("limits history to the twelve most recent distinct task IDs before applying other filters", () => {
  const rows = Array.from({ length: 14 }, (_, i) => row(i + 1));
  const recent = ["14", ...rows.map((task) => task.id).reverse()];
  assert.deepEqual(ids(rows, { quick: "recent" }, { recent }), recent.slice(1, 13));
  assert.deepEqual(ids(rows, { quick: "recent", text: "APP-2" }, { recent }), []);
});
