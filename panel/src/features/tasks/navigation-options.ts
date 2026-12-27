import { displayBranch } from "../../../../plugin/src/git-ref.ts";
import type { TaskRow, TaskSelection } from "../../../../plugin/src/protocol";

type Search = { branch: string; text: string; recent: string[]; pinned: string[] };
type Option = { row: TaskRow; source: "branch" | "recent" | "pinned" | "other" };
export type PendingLink = TaskSelection & { branch: string; snapshot: string };

/** Rank matching board rows once per ID. Hints never select a task. */
export function navigationOptions(rows: TaskRow[], search: Search): Option[] {
  const text = search.text.trim().toLocaleLowerCase();
  const remaining = new Map<string, TaskRow>();
  for (const row of rows) {
    if (remaining.has(row.id)) continue;
    if (text && !(row.key + " " + row.title).toLocaleLowerCase().includes(text)) continue;
    remaining.set(row.id, row);
  }

  const results: Option[] = [];
  function add(id: string, source: Option["source"]) {
    const row = remaining.get(id);
    if (!row) return;
    results.push({ row, source });
    remaining.delete(id);
  }

  // Keep the entire project prefix, including punctuation, before an optional slug.
  const parts = displayBranch(search.branch).toLowerCase().split("/");
  for (const row of remaining.values()) {
    const key = row.key.toLowerCase();
    if (key && parts.some((part) => part === key ||
      (part.startsWith(key) && "-_.".includes(part[key.length])))) {
      add(row.id, "branch");
    }
  }
  for (const id of search.recent) add(id, "recent");
  for (const id of search.pinned) add(id, "pinned");
  for (const row of remaining.values()) results.push({ row, source: "other" });
  return results;
}

/** Snapshot just the chosen row, independent of list order and visit history. */
export function chooseTask(row: TaskRow, projectId: string, branch: string): PendingLink {
  return { projectId, taskId: row.id, branch, snapshot: JSON.stringify(row) };
}

/** A changed or missing target requires a new explicit choice. */
export function currentChoice(choice: PendingLink, rows: TaskRow[], projectId: string, branch: string) {
  if (!projectId || projectId !== choice.projectId || branch !== choice.branch) return;
  const row = rows.find((item) => item.id === choice.taskId);
  if (row && JSON.stringify(row) === choice.snapshot) return row;
}
