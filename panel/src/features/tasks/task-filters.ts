import type { TaskColumn, TaskRow, WorkflowQuery } from "../../../../plugin/src/protocol";

type FilterContext = {
  columns: TaskColumn[];
  pinned: string[];
  recent: string[];
  activeTree: string[] | null;
  now?: Date;
};

export const priorities = ["urgent", "high", "medium", "low", "no-priority"];

/** Parse calendar dates in local time for both the display and the filter. */
export function localDeadline(value: TaskRow["dueDate"]) {
  if (!value) return null;
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + "T00:00:00" : value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function dueTime(value: TaskRow["dueDate"]) {
  return localDeadline(value)?.getTime() ?? Infinity;
}

function deadlineFilter(due: WorkflowQuery["due"], columns: TaskColumn[], now: Date) {
  const day = (offset: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset).getTime();
  const final = new Set(columns.filter((column) => column.isFinal).map((column) => column.id));
  final.add("archived");
  const start = day(due === "tomorrow" ? 1 : 0);
  const end = day(due === "next7days" ? 7 : due === "tomorrow" ? 2 : 1);
  return (task: TaskRow) => {
    if (due === "any") return true;
    if (due === "none") return !task.dueDate;
    const time = dueTime(task.dueDate);
    if (due === "overdue") return time < start && !final.has(task.status);
    return time >= start && time < end;
  };
}

export function filterTasks(rows: TaskRow[], query: WorkflowQuery, context: FilterContext): TaskRow[] {
  const search = query.text.trim().toLocaleLowerCase();
  const statuses = new Set(query.statuses);
  const assignees = new Set(query.assigneeIds);
  const selectedPriorities = new Set(query.priorities);
  const labels = new Set(query.labelIds);
  const matchesDue = deadlineFilter(query.due, context.columns, context.now ?? new Date());
  const recent = [...new Set(context.recent)].slice(0, 12);
  const quickIds = {
    all: null,
    pinned: context.pinned,
    recent,
    activeTree: context.activeTree,
  }[query.quick];
  const quick = quickIds && new Set(quickIds);

  const matches = rows.filter((task) => {
    if (quick && !quick.has(task.id)) return false;
    if (query.scope !== "all" && query.scope !== (task.bucket ?? "tasks")) return false;
    if (query.mine && !task.mine) return false;
    if (statuses.size && !statuses.has(task.status)) return false;
    if (assignees.size) {
      if (!task.assigneeId && (task.assigned || task.mine)) return false;
      if (!assignees.has(task.assigneeId ?? "")) return false;
    }
    if (selectedPriorities.size && !selectedPriorities.has(task.priority)) return false;
    if (labels.size && !task.labelDetails?.some((label) => labels.has(label.id))) return false;
    if (search && !(task.key + " " + task.title).toLocaleLowerCase().includes(search)) return false;
    return matchesDue(task);
  });

  function rank(task: TaskRow) {
    if (query.quick === "recent") return recent.indexOf(task.id);
    if (query.sort === "number") return task.number ?? Infinity;
    if (query.sort === "dueDate") return dueTime(task.dueDate);
    const priority = priorities.indexOf(task.priority);
    return priority < 0 ? priorities.length : priority;
  }
  return matches.sort((a, b) => rank(a) - rank(b));
}
