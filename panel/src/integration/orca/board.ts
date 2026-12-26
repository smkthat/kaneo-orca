import type { TaskColumn, TaskRelation, TaskRow } from "../../../../plugin/src/protocol";
import { request } from "./bridge.ts";

async function* pages<T extends { cursor?: string }>(
  projectId: string,
  signal: AbortSignal,
  load: (
    input: { projectId: string; cursor?: string },
    options: { signal: AbortSignal; timeoutMs: number },
  ) => Promise<T>,
) {
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    signal.throwIfAborted();
    const page = await load(cursor ? { projectId, cursor } : { projectId }, {
      signal,
      timeoutMs: 110_000,
    });
    signal.throwIfAborted();
    cursor = page.cursor;
    if (cursor && seen.has(cursor)) throw new Error("Orca вернула повторную страницу доски.");
    if (cursor) seen.add(cursor);
    yield page;
  } while (cursor);
}

export async function readBoard(projectId: string, signal: AbortSignal) {
  const tasks: TaskRow[] = [];
  const columns: TaskColumn[] = [];
  let includeSubtasks = true;
  for await (const page of pages(projectId, signal, (input, options) =>
    request("tasks", input, options),
  )) {
    tasks.push(...page.tasks);
    columns.push(...page.columns);
    includeSubtasks = page.includeSubtasks;
  }
  return { tasks, columns, includeSubtasks };
}

export async function readRelations(projectId: string, signal: AbortSignal) {
  const relations: TaskRelation[] = [];
  for await (const page of pages(projectId, signal, (input, options) =>
    request("taskRelations", input, options),
  )) {
    relations.push(...page.relations);
  }
  return { relations };
}
