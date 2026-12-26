import type { TaskRelation, TaskRow } from "../../../../plugin/src/protocol";

// Скрываем верхнюю строку, только когда она достижима через родителя в этой вкладке.
// У подзадачи может быть несколько родителей, в том числе за пределами проекта.
export function topLevelRows(rows: TaskRow[], relations: TaskRelation[]) {
  if (!relations.length) return rows;
  const byId = new Map(rows.map((row) => [row.id, row]));
  const children = new Map<string, string[]>();
  const nested = new Set<string>();
  for (const { relationType, sourceTaskId, targetTaskId } of relations) {
    if (relationType !== "subtask" || !byId.has(sourceTaskId) || !byId.get(targetTaskId)?.isSubtask)
      continue;
    const list = children.get(sourceTaskId) ?? [];
    children.set(sourceTaskId, list);
    list.push(targetTaskId);
    nested.add(targetTaskId);
  }
  const reachable = new Set(rows.filter((row) => !nested.has(row.id)).map((row) => row.id));
  for (const id of reachable) {
    for (const child of children.get(id) ?? []) reachable.add(child);
  }
  // Цикл без корня оставляем видимым.
  return rows.filter((row) => !nested.has(row.id) || !reachable.has(row.id));
}
